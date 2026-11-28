import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import { AnalysisSchema, type Analysis, type LabSession, type Stone } from './lab-schema';
import { hash, readSessionFile, writeSessionFile } from './store';
import { JewelryBlueprintSchema } from '../../../../packages/blueprint-schema/src/index';
import { HttpError } from './http';
import { requestVision, isVisionTimeout } from './vision-request';
import { buildCropRefinementPrompt, buildWholeRingPrompt } from './vision/prompts';
import {
  CropRefinementResponseSchema,
  extractCropPng,
  mergeAndDeduplicateStones,
  projectStoneToFullImage,
  selectRefinementRegions,
} from './vision/crop-detection';
import { replicatePatternStones } from './vision/patterns';

function compatibleSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compatibleSchema);
  if (value && typeof value === 'object') {
    const data = { ...(value as Record<string, unknown>) };
    delete data.$schema;
    // Provider grammar limits are much smaller than runtime validation limits.
    // Keep the wire grammar simple; enforce all bounds with Zod after generation.
    for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems', 'minLength', 'maxLength']) {
      delete data[key];
    }
    if (Array.isArray(data.prefixItems)) {
      data.items = compatibleSchema(data.prefixItems[0]);
      delete data.prefixItems;
    }
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, compatibleSchema(v)]));
  }
  return value;
}

type UsageRecord = {
  stage: string;
  model: string;
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  totalTokenCount: number | null;
  durationMs: number;
};

function extractUsage(
  stage: string,
  model: string,
  response: { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } },
  durationMs: number,
): UsageRecord {
  const u = response.usageMetadata;
  return {
    stage,
    model,
    promptTokenCount: u?.promptTokenCount ?? null,
    candidatesTokenCount: u?.candidatesTokenCount ?? null,
    totalTokenCount: u?.totalTokenCount ?? null,
    durationMs,
  };
}

export async function analyze(session: LabSession) {
  if (!process.env.GEMINI_API_KEY) throw new Error('Add GEMINI_API_KEY to the server environment first.');
  const primaryModel = process.env.GEMINI_MODEL;
  if (!primaryModel) throw new Error('Choose GEMINI_MODEL in the server environment.');
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const hasFallbackModel = Boolean(fallbackModel && fallbackModel !== primaryModel);

  const image = await readSessionFile(session.id, 'reference.png');
  // Send a compact high-clarity JPEG to Gemini (5-10x smaller than raw PNG, much lower 503/latency)
  // while keeping original.jpg and reference.png completely untouched on disk.
  const pass1Jpeg = await sharp(image)
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 75000, retryOptions: { attempts: 1 } } });
  const usageLog: UsageRecord[] = [];
  let activeModel = primaryModel;
  let model = primaryModel;

  // --- Pass 1: Whole-ring structural understanding + hero stones + dense stoneZones ---
  let text: string | undefined;
  try {
    const started = Date.now();
    const response = await requestVision(attempt => {
      model = attempt > 0 && hasFallbackModel ? fallbackModel : activeModel;
      return ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: buildWholeRingPrompt(session.referenceDiameter) }, { inlineData: { mimeType: 'image/jpeg', data: pass1Jpeg.toString('base64') } }] }],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(AnalysisSchema)),
          temperature: 0.1,
          maxOutputTokens: 16000,
        },
      });
    }, undefined, { hasFallbackModel });
    activeModel = model; // If Pass 1 fell back on 429, keep Pass 2 on the working fallback model.
    text = response.text;
    usageLog.push(extractUsage('pass1_whole_ring', model, response, Date.now() - started));
  } catch (e) {
    const code = (e as { status?: number }).status;
    const diagnostic = {
      status: code ?? null,
      name: (e as Error).name,
      model,
      timeout: isVisionTimeout(e),
      message: String((e as Error).message).replaceAll(process.env.GEMINI_API_KEY, '[redacted]').slice(0, 8000),
    };
    await writeSessionFile(session.id, 'vision-error.json', JSON.stringify(diagnostic, null, 2), 'application/json');
    if (isVisionTimeout(e)) throw new HttpError('Image analysis timed out after trying the available models. Your photograph is saved. Please retry the study; you do not need to upload it again.', 504);
    if (code && [500, 502, 503, 504].includes(code)) throw new HttpError('The image analysis service is temporarily busy. Your photograph is saved. Please retry the image study shortly.', 503);
    throw new HttpError(
      code === 429 ? 'Gemini quota or rate limit reached. Try later or use a model with available quota.'
        : code === 401 || code === 403 ? 'Gemini rejected the server key or model access.'
          : `Gemini analysis failed${code ? ` (HTTP ${code})` : ''}. Check the configured model and network.`,
      code === 429 ? 429 : 502,
    );
  }

  if (!text) throw new Error('Gemini returned no structured analysis.');
  await writeSessionFile(session.id, 'vision-response.json', text, 'application/json');

  let analysis: Analysis;
  try {
    analysis = AnalysisSchema.parse(JSON.parse(text));
  } catch {
    throw new Error('Vision output failed schema validation. The raw response was preserved for inspection.');
  }

  // --- Pass 2: Zoomed high-res crops for dense stoneZones or uncertain hero stones ---
  const regions = selectRefinementRegions(analysis);
  if (regions.length > 0) {
    const cropSchema = compatibleSchema(z.toJSONSchema(CropRefinementResponseSchema));
    const collected: Stone[] = [];
    for (const region of regions) {
      try {
        const { buffer, actualCropBox } = await extractCropPng(image, session.width, session.height, region.cropBox);
        const cropJpeg = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
        const started = Date.now();
        let cropModel = activeModel;
        const canCropFallback = hasFallbackModel && activeModel !== fallbackModel;
        const response = await requestVision(attempt => {
          cropModel = attempt > 0 && canCropFallback ? fallbackModel : activeModel;
          return ai.models.generateContent({
            model: cropModel,
            contents: [{ role: 'user', parts: [{ text: buildCropRefinementPrompt(region.label, region.zoneType) }, { inlineData: { mimeType: 'image/jpeg', data: cropJpeg.toString('base64') } }] }],
            config: {
              responseMimeType: 'application/json',
              responseJsonSchema: cropSchema,
              temperature: 0.1,
              maxOutputTokens: 12000,
            },
          });
        }, undefined, { hasFallbackModel: canCropFallback });
        activeModel = cropModel;
        usageLog.push(extractUsage(`pass2_crop_${region.id}`, cropModel, response, Date.now() - started));
        if (!response.text) continue;
        const parsed = CropRefinementResponseSchema.parse(JSON.parse(response.text));
        for (const cropStone of parsed.stones) {
          collected.push(projectStoneToFullImage(cropStone, actualCropBox));
        }
      } catch {
        // Non-fatal: keep Pass 1 detections and note that a zoomed pass could not complete.
        analysis.warnings.push(`Zoomed high-resolution pass for ${region.label} did not complete; review small stones manually.`);
      }
    }

    if (collected.length > 0) {
      const merged = mergeAndDeduplicateStones(analysis.stones, collected);
      analysis = AnalysisSchema.parse({ ...analysis, stones: merged.stones });
    }
  }

  // --- Pass 3: Replicate detected symmetry/pattern motifs across repeated petals or shoulders ---
  if (analysis.patterns && analysis.patterns.length > 0 && analysis.stones.length > 0) {
    const replicated = replicatePatternStones(analysis.patterns, analysis.stones, session.width, session.height);
    if (replicated.replicatedCount > 0) {
      analysis = AnalysisSchema.parse({
        ...analysis,
        stones: replicated.stones,
        warnings: [
          ...analysis.warnings,
          `Replicated ${replicated.replicatedCount} small stones across detected symmetry pattern(s); review outlines if perspective distorts far motifs.`,
        ],
      });
    }
  }

  // Enforce physical-scale honesty and surface clear design warnings.
  if (!session.referenceDiameter) {
    analysis.ring.bandWidthMm = null;
    analysis.ring.bandThicknessMm = null;
    for (const stone of analysis.stones) {
      stone.dimensionsMm = { length: null, width: null, depth: null };
    }
    analysis.warnings.unshift('Physical size is unknown. Enter a known inner ring diameter for approximate scaled estimates.');
  }
  if (analysis.photoContext?.onHand) {
    analysis.warnings.push('Ring appears photographed on a hand/finger; verify background removal before 3D reconstruction.');
  }
  if (analysis.category === 'ring') {
    analysis.warnings.push('Proxy views use an approximate ring template. Hidden geometry and stone depth are inferred; this is not calibrated multi-view reconstruction.');
  }
  if (analysis.category === 'ring' && analysis.stones.length > 1) {
    analysis.warnings.push('The current proxy supports a center and up to two shoulder mountings. Dense accent settings and complex decorative metal are not recovered; use the metal-only photograph as the first reconstruction test.');
  }
  if (analysis.stones.some(s => s.contour.length < 3 || s.confidence < 0.65)) {
    analysis.warnings.push('Some gemstone masks are uncertain. Review them before reconstruction; supporting metal can overlap gemstone regions.');
  }

  const revision = hash(JSON.stringify(analysis));
  await writeSessionFile(session.id, 'analysis.json', JSON.stringify(analysis, null, 2), 'application/json');
  await writeSessionFile(session.id, 'vision-usage.json', JSON.stringify({ recordedAt: new Date().toISOString(), calls: usageLog }, null, 2), 'application/json');

  if (analysis.category === 'ring') {
    const evidence = { score: null, source: 'estimated' as const, sourceImageIds: ['reference'], needsReview: true };
    const dim = (value: number | null, basis: 'estimated' | 'manual' | 'unknown' = 'estimated') => ({
      value,
      basis: value === null ? 'unknown' : basis,
      evidence: { ...evidence, source: basis === 'manual' && value !== null ? 'manual' as const : 'estimated' as const, needsReview: basis !== 'manual' || value === null },
    });
    const blueprint = JewelryBlueprintSchema.parse({
      schemaVersion: '0.1.0',
      sessionId: session.id,
      revision: 1,
      category: 'ring',
      units: 'mm',
      coordinateSystem: { origin: 'ring_hole_center', axes: 'X=left_right;Y=through_hole;Z=toward_center_stone', handedness: 'right' },
      sourceImageIds: ['reference'],
      ring: {
        innerDiameterMm: dim(session.referenceDiameter, 'manual'),
        bandWidthMm: dim(analysis.ring.bandWidthMm),
        bandThicknessMm: dim(analysis.ring.bandThicknessMm),
        profile: analysis.ring.profile,
        metalType: null,
      },
      metalComponents: analysis.parts
        .filter(p => !['curve', 'other'].includes(p.type))
        .map(p => ({ id: p.id, type: p.type, geometrySource: 'cad', confidence: { ...evidence, score: p.confidence, source: 'observed' } })),
      gemstones: analysis.stones.map(s => ({
        id: s.id,
        role: s.role,
        cut: s.cut,
        dimensionsMm: { length: dim(s.dimensionsMm.length), width: dim(s.dimensionsMm.width), depth: dim(s.dimensionsMm.depth) },
        positionMm: null,
        rotationDeg: null,
        settingType: analysis.ring.settingType,
        seatRequired: true,
        confidence: { ...evidence, score: s.confidence, source: 'observed' },
      })),
      reconstruction: { inputImageCount: 1, proxyGenerated: false, multiviewReady: false },
      validation: { errors: [], warnings: analysis.warnings },
    });
    await writeSessionFile(session.id, 'blueprint.json', JSON.stringify(blueprint, null, 2), 'application/json');
  }

  return { analysis, analysisRevision: revision, analysisModel: model };
}
