/**
 * Universal All-Category Jewelry Benchmark Runner (Target: >= 9/10 across all 8 categories).
 *
 * Usage:
 *   npx tsx scripts/utilities/benchmark_all_categories.ts \
 *     [--samples-dir samples] \
 *     [--out-dir artifacts/all-category-benchmark] \
 *     [--per-category 1] \
 *     [--category ring,pendant,earring,...]
 *
 * Stage A (runs locally, 0 GPU units):
 *   - 3-Pass Universal Gemini Vision detection + category accuracy check
 *   - Gate 1 Vision-to-FLUX.2 prompt & model routing audit
 *   - Color extraction + SVG-rendered detection overlay PNG for visual inspection
 *
 * Stage B (auto-runs whenever 03_metal.glb is present in an item's output dir):
 *   - Universal Gate 3 (estimateJewelryFrame + placeStonesOnJewelryMesh)
 *   - Headless 8-angle Black Velvet render (--category aware)
 *   - Closed-loop Gate 4 Self-Healing Auto-Repair (target >= 9/10)
 *   - Millimeter Vendor CAD export (.3dm + .stl + .zip)
 */

import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import * as THREE from 'three';
import { z } from 'zod';
import { AnalysisSchema, type Analysis, type Stone } from '../../apps/web/src/lib/lab-schema';
import { buildCropRefinementPrompt, buildUniversalJewelryPrompt } from '../../apps/web/src/lib/vision/prompts';
import {
  CropRefinementResponseSchema,
  extractCropPng,
  mergeAndDeduplicateStones,
  projectStoneToFullImage,
  selectRefinementRegions,
} from '../../apps/web/src/lib/vision/crop-detection';
import { replicatePatternStones } from '../../apps/web/src/lib/vision/patterns';
import { requestVision } from '../../apps/web/src/lib/vision-request';
import { generateFluxSemimountPrompt } from '../../apps/web/src/lib/vision/flux-prompt';
import { extractRingColorsFromImage } from '../../apps/web/src/lib/vision/color-extractor';
import { estimateJewelryFrame } from '../../apps/web/src/lib/reconstruction/ring-frame';
import { placeStonesOnJewelryMesh, type PlacedStone3D } from '../../apps/web/src/lib/reconstruction/stone-placement';
import { DEFAULT_CATEGORY_DIMENSIONS_MM } from '../../apps/web/src/lib/reconstruction/ring-calibration';
import { exportVendorCadPackage, parseGlbToThreeGroup } from '../../apps/web/src/lib/reconstruction/cad-exporter';
import { gemstoneTriangles } from '../../apps/web/src/lib/assembly';
import { auditAssembledRender } from '../../apps/web/src/lib/vision/assembly-audit';
import { runGate4AutoRepairLoop } from '../../apps/web/src/lib/reconstruction/assembly-repair';

const execFileAsync = promisify(execFile);

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--') && i + 1 < argv.length) {
      out[a.slice(2)] = argv[++i]!;
    }
  }
  return out;
}

async function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), 'apps/web/.env.local');
  try {
    const raw = await readFile(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  } catch {}
}

function compatibleSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compatibleSchema);
  if (value && typeof value === 'object') {
    const data = { ...(value as Record<string, unknown>) };
    delete data.$schema;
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

function sanitizeQuick(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const obj = { ...(raw as Record<string, unknown>) };
  const seen = new Set<string>();
  const uniq = (id: unknown, pre: string, i: number) => {
    let base = typeof id === 'string' && id.trim() ? id.trim().slice(0, 32) : `${pre}${String(i + 1).padStart(3, '0')}`;
    let c = base;
    let k = 2;
    while (seen.has(c)) c = `${base.slice(0, 30)}_${k++}`;
    seen.add(c);
    return c;
  };
  const clamp = (v: unknown, lo: number, hi: number, fb: number) => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
  };
  const fixBox = (b: unknown): [number, number, number, number] | null => {
    if (!Array.isArray(b) || b.length < 4) return null;
    let y0 = clamp(b[0], 0, 1000, 0), x0 = clamp(b[1], 0, 1000, 0);
    let y1 = clamp(b[2], 0, 1000, 1000), x1 = clamp(b[3], 0, 1000, 1000);
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y1 <= y0) y1 = Math.min(1000, y0 + 2);
    if (x1 <= x0) x1 = Math.min(1000, x0 + 2);
    return y0 < y1 && x0 < x1 ? [y0, x0, y1, x1] : null;
  };
  const validCats = new Set(['ring', 'earring', 'pendant', 'necklace', 'bracelet', 'bangle', 'brooch', 'cufflink', 'other']);
  if (!validCats.has(String(obj.category))) obj.category = 'other';
  if (Array.isArray(obj.stones)) {
    obj.stones = obj.stones.slice(0, 300).map((s, i) => {
      if (!s || typeof s !== 'object') return null;
      const st = s as Record<string, unknown>;
      const box = fixBox(st.box);
      if (!box) return null;
      return {
        ...st,
        id: uniq(st.id, 'G', i),
        box,
        contour: Array.isArray(st.contour) ? st.contour.slice(0, 40) : [],
        dimensionsMm: { length: null, width: null, depth: null },
        confidence: clamp(st.confidence, 0, 1, 0.7),
      };
    }).filter(Boolean);
  }
  if (Array.isArray(obj.parts)) {
    obj.parts = obj.parts.slice(0, 80).map((p, i) => {
      if (!p || typeof p !== 'object') return null;
      const pt = p as Record<string, unknown>;
      const box = fixBox(pt.box);
      if (!box) return null;
      return { ...pt, id: uniq(pt.id, 'M', i), box, curve: Array.isArray(pt.curve) ? pt.curve.slice(0, 40) : [] };
    }).filter(Boolean);
  }
  if (Array.isArray(obj.stoneZones)) {
    obj.stoneZones = obj.stoneZones.slice(0, 20).map((zItem, i) => {
      if (!zItem || typeof zItem !== 'object') return null;
      const zn = zItem as Record<string, unknown>;
      const box = fixBox(zn.box);
      if (!box) return null;
      return { ...zn, id: uniq(zn.id, 'Z', i), box };
    }).filter(Boolean);
  }
  if (Array.isArray(obj.patterns)) {
    obj.patterns = obj.patterns.slice(0, 10).map((pat, i) => {
      if (!pat || typeof pat !== 'object') return null;
      const p = pat as Record<string, unknown>;
      const motifBox = fixBox(p.motifBox);
      if (!motifBox) return null;
      return {
        ...p,
        id: uniq(p.id, 'P', i),
        motifBox,
        repeatCount: Math.round(clamp(p.repeatCount, 2, 64, 2)),
        stonesPerMotif: Math.round(clamp(p.stonesPerMotif, 1, 60, 1)),
        confidence: clamp(p.confidence, 0, 1, 0.7),
      };
    }).filter(Boolean);
  }
  return obj;
}

async function analyzeJewelry(imgBytes: Buffer): Promise<{ analysis: Analysis; model: string; totalTokens: number }> {
  const primaryModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const hasFallbackModel = Boolean(fallbackModel && fallbackModel !== primaryModel);
  const jpeg = await sharp(imgBytes).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY!, httpOptions: { timeout: 75_000, retryOptions: { attempts: 1 } } });

  let usedModel = primaryModel;
  let totalTokens = 0;

  const response = await requestVision(
    attempt => {
      usedModel = attempt > 0 && hasFallbackModel ? fallbackModel : primaryModel;
      return ai.models.generateContent({
        model: usedModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: buildUniversalJewelryPrompt(null) },
              { inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(AnalysisSchema)),
          temperature: 0.1,
          maxOutputTokens: 16000,
        },
      });
    },
    undefined,
    { hasFallbackModel },
  );
  totalTokens += response.usageMetadata?.totalTokenCount ?? 0;
  if (!response.text) throw new Error('Empty Vision response');
  let analysis = AnalysisSchema.parse(sanitizeQuick(JSON.parse(response.text)));

  const meta = await sharp(imgBytes).metadata();
  const imgW = meta.width || 1024;
  const imgH = meta.height || 1024;

  // Pass 2 zoomed crops
  const regions = selectRefinementRegions(analysis);
  if (regions.length > 0) {
    const cropSchema = compatibleSchema(z.toJSONSchema(CropRefinementResponseSchema));
    const collected: Stone[] = [];
    for (const region of regions) {
      try {
        const { buffer, actualCropBox } = await extractCropPng(imgBytes, imgW, imgH, region.cropBox);
        const cropJpeg = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
        const cropRes = await requestVision(
          attempt => {
            const m = attempt > 0 && hasFallbackModel ? fallbackModel : usedModel;
            return ai.models.generateContent({
              model: m,
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: buildCropRefinementPrompt(region.label, region.zoneType) },
                    { inlineData: { mimeType: 'image/jpeg', data: cropJpeg.toString('base64') } },
                  ],
                },
              ],
              config: {
                responseMimeType: 'application/json',
                responseJsonSchema: cropSchema,
                temperature: 0.1,
                maxOutputTokens: 12000,
              },
            });
          },
          undefined,
          { hasFallbackModel },
        );
        totalTokens += cropRes.usageMetadata?.totalTokenCount ?? 0;
        if (!cropRes.text) continue;
        const parsed = CropRefinementResponseSchema.parse(JSON.parse(cropRes.text));
        for (const cs of parsed.stones) {
          collected.push(projectStoneToFullImage(cs, actualCropBox));
        }
      } catch {}
    }
    if (collected.length > 0) {
      const merged = mergeAndDeduplicateStones(analysis.stones, collected);
      analysis = AnalysisSchema.parse({ ...analysis, stones: merged.stones });
    }
  }

  if (analysis.patterns && analysis.patterns.length > 0 && analysis.stones.length > 0) {
    const rep = replicatePatternStones(analysis.patterns, analysis.stones, imgW, imgH);
    if (rep.replicatedCount > 0) {
      analysis = AnalysisSchema.parse({ ...analysis, stones: rep.stones });
    }
  }

  return { analysis, model: usedModel, totalTokens };
}

async function renderDetectionOverlay(imgBytes: Buffer, analysis: Analysis, outPath: string): Promise<void> {
  const resized = await sharp(imgBytes).resize(800, 800, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  const meta = await sharp(resized).metadata();
  const w = meta.width || 800;
  const h = meta.height || 800;

  const rects = analysis.stones.map(s => {
    const [y0, x0, y1, x1] = s.box;
    const rx = (x0 / 1000) * w, ry = (y0 / 1000) * h;
    const rw = Math.max(2, ((x1 - x0) / 1000) * w), rh = Math.max(2, ((y1 - y0) / 1000) * h);
    const col = s.role === 'center' ? '#00ff88' : s.role === 'halo' ? '#38e8ff' : '#ffd166';
    return `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="none" stroke="${col}" stroke-width="2"/>`;
  });

  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${rects.join('')}</svg>`;
  await sharp(resized).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).png().toFile(outPath);
}

async function main() {
  await loadEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  const samplesDir = path.resolve(process.cwd(), args['samples-dir'] || 'samples');
  const outRoot = path.resolve(process.cwd(), args['out-dir'] || 'artifacts/all-category-benchmark');
  const perCategory = Math.max(1, Number(args['per-category'] || 1));
  const filterCats = args.category ? new Set(args.category.split(',').map(s => s.trim().toLowerCase())) : null;

  await mkdir(outRoot, { recursive: true });
  const entries = (await readdir(samplesDir, { withFileTypes: true }))
    .filter(e => e.isDirectory() && (!filterCats || filterCats.has(e.name.toLowerCase())))
    .map(e => e.name)
    .sort();

  const summary: Array<Record<string, unknown>> = [];

  for (const expectedCat of entries) {
    const catDir = path.join(samplesDir, expectedCat);
    const files = (await readdir(catDir))
      .filter(f => /\.(jpe?g|png|webp)$/i.test(f))
      .sort()
      .slice(0, perCategory);

    for (const fname of files) {
      const stem = path.parse(fname).name;
      const itemOut = path.join(outRoot, expectedCat, stem);
      await mkdir(itemOut, { recursive: true });
      const imgPath = path.join(catDir, fname);
      const imgBytes = await readFile(imgPath);

      console.log(`\n=== [${expectedCat}] ${fname} ===`);
      try {
        const { analysis, model, totalTokens } = await analyzeJewelry(imgBytes);
        await writeFile(path.join(itemOut, '01_analysis.json'), JSON.stringify(analysis, null, 2));
        await renderDetectionOverlay(imgBytes, analysis, path.join(itemOut, '03_detection_overlay.png'));

        const colors = await extractRingColorsFromImage(imgBytes, analysis);
        const flux = await generateFluxSemimountPrompt(imgBytes, { analysis });
        await writeFile(path.join(itemOut, '02_flux_prompt.json'), JSON.stringify(flux, null, 2));

        const categoryMatch = analysis.category === expectedCat || (expectedCat === 'bangle' && analysis.category === 'bracelet');
        const ringLeak = expectedCat !== 'ring' && /\bfinger\s+(hole|opening|bore)\b/i.test(flux.prompt);

        // Stage B: If 03_metal.glb already exists, run Gate 3 + 8-Angle Render + Gate 4 Self-Healing + CAD Export!
        const glbPath = path.join(itemOut, '03_metal.glb');
        let gate3Pass: boolean | null = null;
        let gate4Score: number | null = null;
        try {
          await stat(glbPath);
          const glbBytes = new Uint8Array(await readFile(glbPath));
          const metalGroup = parseGlbToThreeGroup(glbBytes);
          const frame = estimateJewelryFrame(metalGroup, analysis.category, analysis.jewelry?.subType ?? '');
          const canonGroup = new THREE.Group();
          const norm = metalGroup.clone(true);
          norm.position.sub(frame.center);
          norm.scale.setScalar(1 / frame.maxExtent);
          canonGroup.add(norm);
          canonGroup.applyMatrix4(frame.toCanonical);
          canonGroup.updateMatrixWorld(true);
          const canonFrame = estimateJewelryFrame(canonGroup, analysis.category, analysis.jewelry?.subType ?? '');
          const placedRes = placeStonesOnJewelryMesh(canonGroup, canonFrame, analysis, colors);
          gate3Pass = placedRes.quality.gate3Pass;

          const renderFn = async (curPlaced: PlacedStone3D[], curMetalHex: string) => {
            const asmPath = path.join(itemOut, '04_assembly.json');
            await writeFile(asmPath, JSON.stringify({
              stones: curPlaced.map(p => ({ ...p, triangles: Array.from(gemstoneTriangles(p.cut)) })),
            }));
            await execFileAsync('node', [
              'scripts/utilities/render_8angle_sheet.mjs',
              '--glb', glbPath,
              '--out-dir', itemOut,
              '--original', imgPath,
              '--assembly-json', asmPath,
              '--metal-hex', curMetalHex,
              '--force-metal-hex', 'true',
              '--category', analysis.category,
            ]);
            const sheetBuf = await readFile(path.join(itemOut, '07_8angle_contact_sheet.png'));
            const macroBuf = await readFile(path.join(itemOut, '06_views_8angle', '08_crown_closeup.png'));
            return { sheetBuffer: sheetBuf, macroBuffers: [macroBuf] };
          };

          const loopRes = await runGate4AutoRepairLoop({
            initialPlaced: placedRes.placed,
            initialMetalHex: colors.metalHex,
            targetScore: 9,
            maxRounds: 2,
            render: async (p, mHex) => (await renderFn(p, mHex)).sheetBuffer,
            audit: async (sheetBuf, opts) => auditAssembledRender(imgBytes, sheetBuf, { ...opts, category: analysis.category }),
          });
          gate4Score = loopRes.bestScore;
          await writeFile(path.join(itemOut, '08_gate4_history.json'), JSON.stringify(loopRes, null, 2));

          const dimDef = DEFAULT_CATEGORY_DIMENSIONS_MM[analysis.category]?.defaultMm ?? 20;
          const cad = await exportVendorCadPackage({
            metalGroup: parseGlbToThreeGroup(glbBytes),
            originalGlbBytes: glbBytes,
            analysis,
            stones: analysis.stones,
            ringSizeUs: 7,
            innerDiameterMm: 17.35,
            targetDimensionMm: dimDef,
            targetMetal: colors.metalTone.replaceAll('_', ' '),
          });
          await writeFile(path.join(itemOut, '05_vendor_master.3dm'), cad.master3dmBytes);
        } catch {}

        const row = {
          expectedCategory: expectedCat,
          file: fname,
          detectedCategory: analysis.category,
          subType: analysis.jewelry?.subType ?? 'unknown',
          categoryMatch,
          suitable: analysis.quality.suitable,
          stoneCount: analysis.stones.length,
          zoneCount: (analysis.stoneZones ?? []).length,
          detectedMetal: colors.metalTone,
          fluxArch: flux.spec.settingArchitecture,
          fluxModel: flux.recommendedFluxModel.split('/').pop(),
          ringLeak,
          visionModel: model,
          tokens: totalTokens + (flux.usage.totalTokenCount ?? 0),
          gate3Pass,
          gate4Score,
        };
        summary.push(row);
        console.log(
          `  detected=${row.detectedCategory} (${row.subType}) match=${row.categoryMatch} | stones=${row.stoneCount} | metal=${row.detectedMetal} | flux=${row.fluxArch} (${row.fluxModel}) | ringLeak=${row.ringLeak}`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`  ERROR: ${msg}`);
        summary.push({ expectedCategory: expectedCat, file: fname, error: msg });
      }
    }
  }

  await writeFile(path.join(outRoot, 'benchmark-summary.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results: summary }, null, 2));
  console.log(`\nSaved benchmark summary -> ${path.join(outRoot, 'benchmark-summary.json')}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
