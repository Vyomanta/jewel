import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import { AnalysisSchema, type Analysis, type LabSession, type Stone } from './lab-schema';
import { hash, readSessionFile, writeSessionFile } from './store';
import { JewelryBlueprintSchema } from '../../../../packages/blueprint-schema/src/index';
import { HttpError } from './http';
import { requestVision, isVisionTimeout, visionModelCandidates } from './vision-request';
import { buildCropRefinementPrompt, buildUniversalJewelryPrompt } from './vision/prompts';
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

export async function analyze(session: LabSession, auditAttempt = 1, auditFeedback = ''): Promise<{ analysis: Analysis; analysisRevision: string; analysisModel: string; analysisGate: import('./pipeline').GateRecord }> {
  if (!process.env.GEMINI_API_KEY) throw new Error('Add GEMINI_API_KEY to the server environment first.');
  const primaryModel = process.env.GEMINI_MODEL;
  if (!primaryModel) throw new Error('Choose GEMINI_MODEL in the server environment.');
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const candidates=visionModelCandidates(primaryModel,fallbackModel);
  const hasFallbackModel=candidates.length>1;
  const providerAttempts:Array<{model:string;status:number|null;timeout:boolean}>=[];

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

  // --- Pass 1: Universal whole-jewelry structural understanding + hero stones + dense stoneZones ---
  let text: string | undefined;
  try {
    const started = Date.now();
    const response = await requestVision(attempt => {
      model = candidates[attempt]??activeModel;
      return ai.models.generateContent({
        model,
            contents: [{ role: 'user', parts: [{ text: buildUniversalJewelryPrompt(session.targetDimensionMm ?? session.referenceDiameter) + (auditFeedback ? `\nINDEPENDENT AUDIT CORRECTIONS: ${auditFeedback}\nReinspect the original and repair supported errors.` : '') }, { inlineData: { mimeType: 'image/jpeg', data: pass1Jpeg.toString('base64') } }] }],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(AnalysisSchema)),
          temperature: 0.1,
          maxOutputTokens: 16000,
        },
      });
    }, undefined, { hasFallbackModel,maxAttempts:candidates.length,onFailure:(error)=>{providerAttempts.push({model,status:(error as {status?:number}).status??null,timeout:isVisionTimeout(error)});} });
    activeModel = model; // If Pass 1 fell back on 429, keep Pass 2 on the working fallback model.
    text = response.text;
    usageLog.push(extractUsage('pass1_whole_jewelry', model, response, Date.now() - started));
  } catch (e) {
    const code = (e as { status?: number }).status;
    const diagnostic = {
      attempts: providerAttempts,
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

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampDim(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(300, n);
}

function clampBox(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  let y0 = clampNum(raw[0], 0, 1000, 0);
  let x0 = clampNum(raw[1], 0, 1000, 0);
  let y1 = clampNum(raw[2], 0, 1000, 1000);
  let x1 = clampNum(raw[3], 0, 1000, 1000);
  if (y0 > y1) [y0, y1] = [y1, y0];
  if (x0 > x1) [x0, x1] = [x1, x0];
  if (y1 - y0 < 1) y1 = Math.min(1000, y0 + 2);
  if (x1 - x0 < 1) x1 = Math.min(1000, x0 + 2);
  if (y0 >= y1 || x0 >= x1) return null;
  return [y0, x0, y1, x1];
}

function clampPoints(raw: unknown, maxLen = 40): Array<[number, number]> {
  if (!Array.isArray(raw)) return [];
  const out: Array<[number, number]> = [];
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    out.push([clampNum(pt[0], 0, 1000, 0), clampNum(pt[1], 0, 1000, 0)]);
    if (out.length >= maxLen) break;
  }
  return out;
}

function clampStr(v: unknown, maxLen: number, fallback = ''): string {
  const s = typeof v === 'string' ? v.trim() : fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

/**
 * Normalize minor Gemini structured-output boundary quirks (e.g. 0mm dimensions,
 * out-of-range coordinates, slightly over-long text, >40 contour points, or
 * duplicate component IDs) before strict Zod validation.
 */
function sanitizeRawAnalysis(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const obj = { ...(raw as Record<string, unknown>) };
  const seenIds = new Set<string>();
  const uniqueId = (rawId: unknown, prefix: string, idx: number): string => {
    let base = clampStr(rawId, 32, `${prefix}${String(idx + 1).padStart(3, '0')}`) || `${prefix}${idx + 1}`;
    let candidate = base;
    let suffix = 2;
    while (seenIds.has(candidate)) {
      candidate = `${base.slice(0, 32)}_${suffix++}`;
    }
    seenIds.add(candidate);
    return candidate;
  };

  const validCategories = new Set(['ring', 'earring', 'pendant', 'necklace', 'bracelet', 'bangle', 'brooch', 'cufflink', 'other']);
  const validSubTypes = new Set([
    'solitaire', 'halo', 'three_stone', 'eternity', 'band', 'signet', 'cocktail', 'bridal',
    'stud', 'hoop', 'huggie', 'drop', 'chandelier', 'ear_cuff',
    'solitaire_pendant', 'halo_pendant', 'locket', 'cross_or_motif',
    'tennis', 'station', 'collar_or_choker', 'chain_necklace', 'bib',
    'cuff', 'hinged_bangle', 'link_bracelet', 'charm_bracelet',
    'floral_brooch', 'bar_pin', 'cufflink_pair', 'other', 'unknown',
  ]);
  const validViewPlanes = new Set(['ring_hoop', 'frontal', 'wrist_hoop', 'linear_chain']);
  const validPartTypes = new Set([
    'shank', 'shoulder', 'head', 'gallery', 'prong', 'rail', 'seat', 'decorative', 'curve',
    'bail', 'clasp', 'link', 'post', 'hook', 'hinge', 'chain', 'frame', 'pin', 'other',
  ]);
  const validZoneTypes = new Set([
    'halo', 'pave_row', 'channel', 'cluster', 'eternity', 'hidden_halo',
    'bail', 'drop', 'link_row', 'hoop_arc', 'tennis_line', 'other',
  ]);
  const validStoneRoles = new Set(['center', 'halo', 'shoulder', 'pave', 'accent']);

  if (!validCategories.has(String(obj.category))) {
    obj.category = 'other';
  }
  if (obj.jewelry && typeof obj.jewelry === 'object') {
    const j = obj.jewelry as Record<string, unknown>;
    obj.jewelry = {
      subType: validSubTypes.has(String(j.subType)) ? j.subType : 'unknown',
      primaryViewPlane: validViewPlanes.has(String(j.primaryViewPlane)) ? j.primaryViewPlane : undefined,
      hasPairedItem: typeof j.hasPairedItem === 'boolean' ? j.hasPairedItem : undefined,
      chainPresent: typeof j.chainPresent === 'boolean' ? j.chainPresent : undefined,
      bailType: typeof j.bailType === 'string' ? clampStr(j.bailType, 80) : null,
      earringBacking: typeof j.earringBacking === 'string' ? clampStr(j.earringBacking, 80) : null,
      claspType: typeof j.claspType === 'string' ? clampStr(j.claspType, 80) : null,
    };
  }
  obj.title = clampStr(obj.title, 160, 'Jewelry item');
  obj.summary = clampStr(obj.summary, 1000, '');
  if (obj.quality && typeof obj.quality === 'object') {
    const q = obj.quality as Record<string, unknown>;
    obj.quality = {
      suitable: Boolean(q.suitable ?? true),
      reasons: Array.isArray(q.reasons) ? q.reasons.slice(0, 12).map(r => clampStr(r, 300)) : [],
    };
  }
  if (obj.photoContext && typeof obj.photoContext === 'object') {
    const pc = obj.photoContext as Record<string, unknown>;
    const rawItemBoxes = Array.isArray(pc.itemBoxes)
      ? pc.itemBoxes.slice(0, 4).map(b => clampBox(b)).filter((b): b is [number, number, number, number] => Boolean(b))
      : undefined;
    obj.photoContext = {
      ringBox: pc.ringBox ? clampBox(pc.ringBox) : null,
      ...(rawItemBoxes && rawItemBoxes.length > 0 ? { itemBoxes: rawItemBoxes } : {}),
      onHand: Boolean(pc.onHand),
      hasWatermark: Boolean(pc.hasWatermark),
      clutteredBackground: Boolean(pc.clutteredBackground),
    };
  }
  if (obj.symmetry && typeof obj.symmetry === 'object') {
    const sym = obj.symmetry as Record<string, unknown>;
    obj.symmetry = {
      isBilaterallySymmetric: Boolean(sym.isBilaterallySymmetric),
      confidence: clampNum(sym.confidence, 0, 1, 0.5),
      occludedSide: ['left', 'right', 'back', 'none'].includes(String(sym.occludedSide)) ? sym.occludedSide : 'none',
      reason: clampStr(sym.reason, 240, ''),
    };
  }
  if (obj.ring && typeof obj.ring === 'object') {
    const r = obj.ring as Record<string, unknown>;
    obj.ring = {
      ...r,
      bandWidthMm: clampDim(r.bandWidthMm),
      bandThicknessMm: clampDim(r.bandThicknessMm),
      profile: clampStr(r.profile, 120, 'unknown'),
      prongCount: Math.round(clampNum(r.prongCount, 0, 24, 0)),
    };
  }
  if (Array.isArray(obj.stones)) {
    obj.stones = obj.stones
      .slice(0, 300)
      .map((s, idx) => {
        if (!s || typeof s !== 'object') return null;
        const st = s as Record<string, unknown>;
        const box = clampBox(st.box);
        if (!box) return null;
        const dims = (st.dimensionsMm && typeof st.dimensionsMm === 'object' ? st.dimensionsMm : {}) as Record<string, unknown>;
        return {
          ...st,
          id: uniqueId(st.id, 'G', idx),
          label: clampStr(st.label, 120, `Stone ${idx + 1}`),
          role: validStoneRoles.has(String(st.role)) ? st.role : 'accent',
          box,
          contour: clampPoints(st.contour, 40),
          dimensionsMm: {
            length: clampDim(dims.length),
            width: clampDim(dims.width),
            depth: clampDim(dims.depth),
          },
          confidence: clampNum(st.confidence, 0, 1, 0.7),
        };
      })
      .filter(Boolean);
  }
  if (Array.isArray(obj.parts)) {
    obj.parts = obj.parts
      .slice(0, 80)
      .map((p, idx) => {
        if (!p || typeof p !== 'object') return null;
        const pt = p as Record<string, unknown>;
        const box = clampBox(pt.box);
        if (!box) return null;
        return {
          ...pt,
          id: uniqueId(pt.id, 'M', idx),
          label: clampStr(pt.label, 120, `Part ${idx + 1}`),
          type: validPartTypes.has(String(pt.type)) ? pt.type : 'other',
          box,
          curve: clampPoints(pt.curve, 40),
          confidence: clampNum(pt.confidence, 0, 1, 0.7),
          note: clampStr(pt.note, 300, ''),
        };
      })
      .filter(Boolean);
  }
  if (Array.isArray(obj.stoneZones)) {
    obj.stoneZones = obj.stoneZones
      .slice(0, 20)
      .map((zItem, idx) => {
        if (!zItem || typeof zItem !== 'object') return null;
        const zn = zItem as Record<string, unknown>;
        const box = clampBox(zn.box);
        if (!box) return null;
        return {
          ...zn,
          id: uniqueId(zn.id, 'Z', idx),
          label: clampStr(zn.label, 120, `Zone ${idx + 1}`),
          zoneType: validZoneTypes.has(String(zn.zoneType)) ? zn.zoneType : 'other',
          box,
          estimatedCount: Math.round(clampNum(zn.estimatedCount, 0, 300, 0)),
          confidence: clampNum(zn.confidence, 0, 1, 0.7),
        };
      })
      .filter(Boolean);
  }
  if (Array.isArray(obj.patterns)) {
    obj.patterns = obj.patterns
      .slice(0, 10)
      .map((pat, idx) => {
        if (!pat || typeof pat !== 'object') return null;
        const p = pat as Record<string, unknown>;
        const motifBox = clampBox(p.motifBox);
        if (!motifBox) return null;
        const c = Array.isArray(p.center) && p.center.length >= 2
          ? [clampNum(p.center[0], 0, 1000, 500), clampNum(p.center[1], 0, 1000, 500)]
          : null;
        return {
          ...p,
          id: clampStr(p.id, 40, `P${String(idx + 1).padStart(3, '0')}`),
          label: clampStr(p.label, 120, `Pattern ${idx + 1}`),
          motifBox,
          repeatCount: Math.round(clampNum(p.repeatCount, 2, 64, 2)),
          stonesPerMotif: Math.round(clampNum(p.stonesPerMotif, 1, 60, 1)),
          center: c,
          confidence: clampNum(p.confidence, 0, 1, 0.7),
        };
      })
      .filter(Boolean);
  }
  if (Array.isArray(obj.warnings)) {
    obj.warnings = obj.warnings.slice(0, 25).map(w => clampStr(w, 400));
  }
  return obj;
}

  let analysis: Analysis;
  try {
    analysis = AnalysisSchema.parse(sanitizeRawAnalysis(JSON.parse(text)));
  } catch (err) {
    const detail = err instanceof z.ZodError
      ? err.issues.slice(0, 3).map(i => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ')
      : err instanceof Error ? err.message : 'invalid JSON';
    throw new Error(`Vision output failed schema validation (${detail}). The raw response was preserved for inspection.`);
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
        const cropCandidates=visionModelCandidates(activeModel,fallbackModel);
        const canCropFallback = cropCandidates.length>1;
        const response = await requestVision(attempt => {
          cropModel = cropCandidates[attempt]??activeModel;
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
        }, undefined, { hasFallbackModel: canCropFallback,maxAttempts:cropCandidates.length });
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
  if (!session.referenceDiameter && !session.targetDimensionMm) {
    analysis.ring.bandWidthMm = null;
    analysis.ring.bandThicknessMm = null;
    for (const stone of analysis.stones) {
      stone.dimensionsMm = { length: null, width: null, depth: null };
    }
    const scaleHint = analysis.category === 'ring'
      ? 'Enter a known inner ring diameter or US size for calibrated mm export.'
      : `Enter a target ${analysis.category} size in mm for calibrated CAD export.`;
    analysis.warnings.unshift(`Physical size is unknown. ${scaleHint}`);
  }
  if (analysis.photoContext?.onHand) {
    analysis.warnings.push(`This ${analysis.category} appears photographed worn/on skin; verify background removal before 3D reconstruction.`);
  }
  if (analysis.jewelry?.hasPairedItem) {
    analysis.warnings.push('Photograph shows a matched pair; 3D reconstruction isolates the primary piece so you can preview single or mirrored pair.');
  }
  if (analysis.stones.some(s => s.contour.length < 3 || s.confidence < 0.65)) {
    analysis.warnings.push('Some gemstone masks are uncertain. Review them before reconstruction; supporting metal can overlap gemstone regions.');
  }

  const revision = hash(JSON.stringify(analysis));
  const { analysisOverlay, verifyAnalysis } = await import('./vision/stage-verify');
  const overlay = await analysisOverlay(image, analysis);
  const proofName = `analysis-overlay-${auditAttempt}.png`;
  await writeSessionFile(session.id, proofName, overlay, 'image/png');
  await writeSessionFile(session.id, `analysis-attempt-${auditAttempt}.json`, JSON.stringify({ analysis, usage: usageLog }, null, 2), 'application/json');
  const progressStore=await import('./store');
  await progressStore.saveSession({...await progressStore.getSession(session.id),analysisGate:{stage:'analysis',status:'checking',attempt:auditAttempt,maxAttempts:3,score:null,defects:[],inputHash:revision,checkedAt:new Date().toISOString(),proofUrl:`/api/assets/${session.id}/${proofName}`}});
  let verdict:Awaited<ReturnType<typeof verifyAnalysis>>;
  try{verdict=await verifyAnalysis(image, overlay, analysis);}catch(error){
    const pending=await progressStore.getSession(session.id);
    if(pending.analysisGate){pending.analysisGate.status='inconclusive';pending.analysisGate.defects=[(error as Error).message];await progressStore.saveSession(pending);}throw error;
  }
  const analysisGate: import('./pipeline').GateRecord = {
    stage: 'analysis', status: verdict.pass ? 'passed' : verdict.inconclusive ? 'inconclusive' : 'failed',
    attempt: auditAttempt, maxAttempts: 3, score: verdict.totalScore, defects: verdict.defects,
    inputHash: revision, checkedAt: new Date().toISOString(), proofUrl: `/api/assets/${session.id}/${proofName}`,
    actionTaken: verdict.correction,
  };
  await writeSessionFile(session.id, `analysis-verify-${auditAttempt}.json`, JSON.stringify({ ...verdict, gate: analysisGate }, null, 2), 'application/json');
  const storage = await import('./store');
  await storage.saveSession({ ...await storage.getSession(session.id), analysisGate });
  if (!verdict.pass) {
    if (auditAttempt < 3 && !verdict.inconclusive) return analyze(session, auditAttempt + 1, `${verdict.defects.join('; ')} ${verdict.correction}`);
    throw new Error(`Analysis verification ${verdict.inconclusive ? 'needs more image evidence' : 'failed after three attempts'}: ${verdict.defects.join('; ') || verdict.correction}`);
  }
  await writeSessionFile(session.id, 'analysis.json', JSON.stringify(analysis, null, 2), 'application/json');
  await writeSessionFile(session.id, 'vision-usage.json', JSON.stringify({ recordedAt: new Date().toISOString(), calls: usageLog }, null, 2), 'application/json');

  const blueprintRingParts = new Set(['shank', 'shoulder', 'head', 'gallery', 'prong', 'rail', 'seat', 'decorative']);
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
        .filter(p => blueprintRingParts.has(p.type))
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

  return { analysis, analysisRevision: revision, analysisModel: model, analysisGate };
}
