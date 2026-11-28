/**
 * Dynamic Gate 3 (3D Hole Cavity + Diamond Placement) + Layered .3dm/.stl/.glb CAD Export
 * + 8-Angle Black Velvet Render + Gate 4 Vision Audit for all rings in
 * artifacts/full-4gate-run/2026-11-27/.
 */
import { execFile } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import * as THREE from 'three';
import { z } from 'zod';
import { AnalysisSchema, type Analysis, type Stone } from '../../apps/web/src/lib/lab-schema';
import { buildCropRefinementPrompt, buildWholeRingPrompt } from '../../apps/web/src/lib/vision/prompts';
import {
  CropRefinementResponseSchema,
  extractCropPng,
  mergeAndDeduplicateStones,
  projectStoneToFullImage,
  selectRefinementRegions,
} from '../../apps/web/src/lib/vision/crop-detection';
import { replicatePatternStones } from '../../apps/web/src/lib/vision/patterns';
import { requestVision } from '../../apps/web/src/lib/vision-request';
import { extractRingColorsFromImage } from '../../apps/web/src/lib/vision/color-extractor';
import { estimateRingFrame } from '../../apps/web/src/lib/reconstruction/ring-frame';
import { placeStonesOnRingMesh } from '../../apps/web/src/lib/reconstruction/stone-placement';
import {
  exportVendorCadPackage,
  parseGlbToThreeGroup,
} from '../../apps/web/src/lib/reconstruction/cad-exporter';
import { gemstoneTriangles } from '../../apps/web/src/lib/assembly';
import { auditAssembledRender } from '../../apps/web/src/lib/vision/assembly-audit';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(process.cwd(), 'artifacts/full-4gate-run/2026-11-27');
const RINGS = ['02_halo_oval_pave', '01_classic_round_solitaire', 'ring_diamond_halo_oval_grace'];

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

async function analyzeRingPhoto(origBytes: Buffer): Promise<Analysis> {
  const primaryModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const hasFallbackModel = Boolean(fallbackModel && fallbackModel !== primaryModel);
  const jpeg = await sharp(origBytes).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY!, httpOptions: { timeout: 75_000, retryOptions: { attempts: 1 } } });

  const response = await requestVision(
    attempt => {
      const model = attempt > 0 && hasFallbackModel ? fallbackModel : primaryModel;
      return ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: buildWholeRingPrompt(17.35) },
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
  if (!response.text) throw new Error('Empty vision analysis response');
  let analysis = AnalysisSchema.parse(JSON.parse(response.text));

  // Pass 2: High-res zoomed crops for dense halo / pavé stoneZones
  const meta = await sharp(origBytes).metadata();
  const imgW = meta.width || 1024;
  const imgH = meta.height || 1024;
  const regions = selectRefinementRegions(analysis);
  if (regions.length > 0) {
    const cropSchema = compatibleSchema(z.toJSONSchema(CropRefinementResponseSchema));
    const collected: Stone[] = [];
    for (const region of regions) {
      try {
        const { buffer, actualCropBox } = await extractCropPng(origBytes, imgW, imgH, region.cropBox);
        const cropJpeg = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
        const cropRes = await requestVision(
          attempt => {
            const model = attempt > 0 && hasFallbackModel ? fallbackModel : primaryModel;
            return ai.models.generateContent({
              model,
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

  // Pass 3: Replicate detected symmetry/pattern motifs
  if (analysis.patterns && analysis.patterns.length > 0 && analysis.stones.length > 0) {
    const replicated = replicatePatternStones(analysis.patterns, analysis.stones, imgW, imgH);
    if (replicated.replicatedCount > 0) {
      analysis = AnalysisSchema.parse({ ...analysis, stones: replicated.stones });
    }
  }

  return analysis;
}

function metalLabelFromTone(tone: string): string {
  if (tone === 'rose_gold') return '18K Rose Gold';
  if (tone === 'yellow_gold') return '18K Yellow Gold';
  if (tone === 'two_tone_yellow_white') return '18K Two-Tone Gold';
  return '18K White Gold';
}

async function processRing(name: string) {
  const dir = path.join(ROOT, name);
  const glbPath = path.join(dir, '03_metal_hollow.glb');
  try {
    await stat(glbPath);
  } catch {
    console.log(`[${name}] Skipping — 03_metal_hollow.glb not found yet.`);
    return null;
  }

  console.log(`\n=== [${name}] Running Gate 3 Dynamic CAD Placement + .3dm Export + Gate 4 Audit ===`);
  const origPath = path.join(dir, '01_original.jpg');
  const semiPath = path.join(dir, '02_semimount_gate1.png');
  const origBytes = await readFile(origPath);
  const glbBytes = new Uint8Array(await readFile(glbPath));

  // 1. Vision Analysis (cached if present)
  const analysisPath = path.join(dir, '04_analysis.json');
  let analysis: Analysis;
  try {
    analysis = AnalysisSchema.parse(JSON.parse(await readFile(analysisPath, 'utf-8')));
  } catch {
    analysis = await analyzeRingPhoto(origBytes);
    await writeFile(analysisPath, JSON.stringify(analysis, null, 2));
  }

  // 2. Pixel-true alloy + gemstone color extraction
  const colors = await extractRingColorsFromImage(origBytes, analysis);
  const targetMetal = metalLabelFromTone(colors.metalTone);
  console.log(`[${name}] Stones detected: ${analysis.stones.length} | Pixel metal: ${targetMetal} (${colors.metalHex})`);

  // 3. Gate 3 Dynamic 3D Seat-Cavity + Diamond Placement
  const metalGroup = parseGlbToThreeGroup(glbBytes);
  const frame = estimateRingFrame(metalGroup);
  const canonicalRoot = new THREE.Group();
  const cloned = metalGroup.clone(true);
  cloned.applyMatrix4(frame.toCanonical);
  canonicalRoot.add(cloned);
  canonicalRoot.updateMatrixWorld(true);

  const placement = placeStonesOnRingMesh(canonicalRoot, frame, analysis, colors);
  await writeFile(
    path.join(dir, '05_gate3_placement.json'),
    JSON.stringify({ colors, frame: { outerRadius: frame.outerRadius, maxExtent: frame.maxExtent }, ...placement }, null, 2),
  );
  console.log(
    `[${name}] Gate 3: placed=${placement.quality.placedCount}, snapped=${placement.quality.surfaceSnappedCount}, ` +
    `cavities=${placement.quality.detectedCavityCount}, overlaps=${placement.quality.overlapPairs.length}, ` +
    `floating=${placement.quality.floatingStoneIds.length}, gate3Pass=${placement.quality.gate3Pass}`,
  );

  // 4. Layered 5-layer Millimeter Rhino .3dm + watertight .stl + Vendor ZIP
  const cad = await exportVendorCadPackage({
    metalGroup: parseGlbToThreeGroup(glbBytes),
    originalGlbBytes: glbBytes,
    analysis,
    stones: analysis.stones,
    ringSizeUs: 7,
    innerDiameterMm: 17.35,
    targetMetal,
  });
  await writeFile(path.join(dir, '05_vendor_master.3dm'), cad.master3dmBytes);
  await writeFile(path.join(dir, '05_vendor_reference.stl'), cad.stlBytes);
  await writeFile(path.join(dir, '05_vendor_cad_package.zip'), cad.zipBytes);
  await writeFile(path.join(dir, '05_vendor_spec.json'), JSON.stringify(cad.report, null, 2));
  console.log(`[${name}] CAD exported: 05_vendor_master.3dm (${(cad.master3dmBytes.byteLength / 1024).toFixed(0)} KB), .stl, .zip`);

  // 5. Build assembly render payload (canonical PBR metal + faceted CAD gemstones) & render 8-angle Black Velvet sheet
  const renderStones = placement.placed.map(p => {
    const raw = gemstoneTriangles(p.cut);
    const quat = new THREE.Quaternion();
    const n = new THREE.Vector3(...p.normal).normalize();
    if (n.lengthSq() > 0.5) quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    const v = new THREE.Vector3();
    const tris: number[] = new Array(raw.length);
    for (let i = 0; i < raw.length; i += 3) {
      v.set(raw[i]! * p.width, raw[i + 1]! * p.depth, raw[i + 2]! * p.length).applyQuaternion(quat);
      tris[i] = Number((v.x + p.position[0]).toFixed(5));
      tris[i + 1] = Number((v.y + p.position[1]).toFixed(5));
      tris[i + 2] = Number((v.z + p.position[2]).toFixed(5));
    }
    return { id: p.id, color: p.color, triangles: tris };
  });
  const asmJsonPath = path.join(dir, '04_assembly_render.json');
  await writeFile(asmJsonPath, JSON.stringify({ toCanonical: frame.toCanonical.toArray(), stones: renderStones }));

  await execFileAsync('node', [
    'scripts/utilities/render_8angle_sheet.mjs',
    '--glb', glbPath,
    '--assembly-json', asmJsonPath,
    '--out-dir', dir,
    '--original', origPath,
    '--semimount', semiPath,
    '--metal-hex', colors.metalHex,
  ], { cwd: process.cwd() });
  const sheetPath = path.join(dir, '07_8angle_contact_sheet.png');

  // 6. Gate 4 Automated Post-Assembly Vision Audit
  const sheetBytes = await readFile(sheetPath);
  const gate4 = await auditAssembledRender(origBytes, sheetBytes);
  await writeFile(path.join(dir, '08_gate4_audit.json'), JSON.stringify(gate4, null, 2));
  console.log(`[${name}] Gate 4 visual audit: ${gate4.totalScore}/10 pass=${gate4.pass} — ${gate4.summary}`);

  return {
    ring: name,
    targetMetal,
    metalHex: colors.metalHex,
    stonesDetected: analysis.stones.length,
    gate3: placement.quality,
    cadLayers: 5,
    gate4: { score: gate4.totalScore, pass: gate4.pass, defects: gate4.defects, summary: gate4.summary },
  };
}

async function main() {
  await loadEnvLocal();
  const summary = [];
  for (const ring of RINGS) {
    const res = await processRing(ring);
    if (res) summary.push(res);
  }
  await writeFile(path.join(ROOT, 'gate3_4_summary.json'), JSON.stringify(summary, null, 2));
  console.log('\n=== SUMMARY ===\n' + JSON.stringify(summary, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
