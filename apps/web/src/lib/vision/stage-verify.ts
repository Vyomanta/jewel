import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import type { Analysis } from '../lab-schema';
import { requestVision, visionModelCandidates } from '../vision-request';

export const StageVerdictSchema = z.object({
  checks: z.array(z.object({ name: z.string(), score: z.number().int().min(0).max(2), evidence: z.string() })).min(5).max(5),
  hallucinationDetected: z.boolean(),
  inconclusive: z.boolean(),
  retryStage: z.enum(['same_stage','analysis','semimount','metal3d','needs_input']),
  defects: z.array(z.string().max(400)).max(20),
  correction: z.string().max(2000),
});
export type StageVerdict = z.infer<typeof StageVerdictSchema> & { pass: boolean; totalScore: number; usage: { model: string; totalTokenCount: number | null; durationMs: number } };

export function evaluateStageVerdict(raw: z.infer<typeof StageVerdictSchema>, minScore = 8) {
  const totalScore = raw.checks.reduce((n, c) => n + c.score, 0);
  const hasFailedCheck = raw.checks.some(c => c.score === 0);
  // Require >= minScore/10 with zero failed checks (score === 0), no major hallucination, and no inconclusive checks.
  return {
    totalScore,
    pass: totalScore >= minScore && !hasFailedCheck && !raw.hallucinationDetected && !raw.inconclusive,
  };
}

export async function verifyStage(instruction: string, images: Buffer[], minScore = 8): Promise<StageVerdict> {
  if (!process.env.GEMINI_API_KEY) throw new Error('Vision verification requires GEMINI_API_KEY. Processing has stopped without approval.');
  const primary = process.env.GEMINI_CRITIC_MODEL?.trim() || process.env.GEMINI_MODEL?.trim();
  if (!primary) throw new Error('Configure GEMINI_MODEL or GEMINI_CRITIC_MODEL for verification.');
  const fallback = process.env.GEMINI_FALLBACK_MODEL?.trim();
  const candidates=visionModelCandidates(primary,fallback);
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } } });
  const buffers = await Promise.all(images.map(b => sharp(b, { limitInputPixels: 25_000_000 }).resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer()));
  const schema = JSON.parse(JSON.stringify(z.toJSONSchema(StageVerdictSchema)), (key, val) => ['$schema','minItems','maxItems','minimum','maximum','minLength','maxLength'].includes(key) ? undefined : val);
  let model = primary;
  const started = Date.now();
  const response = await requestVision(attempt => {
    model = candidates[attempt]??primary;
    return ai.models.generateContent({ model, contents: [{ role: 'user', parts: [
      { text: `${instruction}\nReturn exactly FIVE scored checks (0=wrong, 1=uncertain or imperfect, 2=visibly correct), with specific evidence. Set inconclusive=true when evidence cannot establish the required visible feature. Do not assume that a plausible generated result is faithful. Hidden geometry is inferred, never measured. Any invented/missing design element sets hallucinationDetected=true. List actionable defects and a precise correction. Choose retryStage=same_stage for locally fixable errors, semimount for visibly incorrect conditioning, analysis for incorrect interpretation, or needs_input when the original lacks necessary evidence. Never request an invented new camera angle as factual evidence. An unavailable or uncertain check is not a pass.` },
      ...buffers.map(b => ({ inlineData: { mimeType: 'image/jpeg', data: b.toString('base64') } })),
    ] }], config: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0, maxOutputTokens: 4000 } });
  }, undefined, { hasFallbackModel: candidates.length>1,maxAttempts:candidates.length });
  if (!response.text) throw new Error('Vision verifier returned no verdict. The stage remains unverified.');
  const raw = StageVerdictSchema.parse(JSON.parse(response.text));
  return { ...raw, ...evaluateStageVerdict(raw, minScore), usage: { model, totalTokenCount: response.usageMetadata?.totalTokenCount ?? null, durationMs: Date.now() - started } };
}

export async function analysisOverlay(image: Buffer, analysis: Analysis): Promise<Buffer> {
  const meta = await sharp(image).metadata();
  const w = meta.width!, h = meta.height!;
  const esc = (s: string) => s.replace(/[<>&"']/g, '');
  const marks = [...analysis.stones.map(s => ({ ...s, color: '#ff3b30' })), ...analysis.parts.map(s => ({ ...s, color: '#00b8ff' }))].map(s => {
    const [y0,x0,y1,x1] = s.box;
    return `<rect x="${x0*w/1000}" y="${y0*h/1000}" width="${(x1-x0)*w/1000}" height="${(y1-y0)*h/1000}" fill="none" stroke="${s.color}" stroke-width="2"/><text x="${x0*w/1000}" y="${Math.max(12,y0*h/1000)}" fill="${s.color}" font-size="12" font-family="Arial" stroke="white" stroke-width=".3">${esc(s.id)}</text>`;
  }).join('');
  return sharp(image).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${marks}</svg>`) }]).png().toBuffer();
}

export async function verifyAnalysis(image: Buffer, overlay: Buffer, analysis: Analysis) {
  return verifyStage(`Independently audit jewelry analysis. Image 1 is the untouched source; Image 2 is its labeled overlay. Check: (1) category/subtype and primary-item crop including paired earrings, (2) focal stone identities/cuts/boxes, (3) visible halo/pave/accent/drop stones and repetition with no false metal-glint detections, (4) visible metal regions, setting architecture and hardware, (5) spatial alignment, completeness and photo suitability. Do not demand an exact count for genuinely occluded stones; require them to be explicitly inferred. Flag cropped or hidden ring/wrist openings and ambiguous viewing angles in correction; do not invent unseen dimensions. For stone-free jewelry verify zero stones rather than inventing any. Analysis JSON:\n${JSON.stringify(analysis)}`, [image, overlay]);
}

export const PixelMaskVerdictSchema = z.object({
  checks: z.array(z.object({ name: z.string(), score: z.number().int().min(0).max(2), evidence: z.string() })).min(5).max(5),
  hallucinationDetected: z.boolean(),
  inconclusive: z.boolean(),
  defects: z.array(z.string().max(300)).max(15),
  correction: z.string().max(1200),
  erodePx: z.number().int().min(0).max(3),
  dilatePx: z.number().int().min(0).max(3),
  additionalStoneBoxes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).max(30),
  excludeBoxes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).max(15),
});
export type PixelMaskVerdict = z.infer<typeof PixelMaskVerdictSchema> & { pass: boolean; totalScore: number; usage: { model: string; totalTokenCount: number | null; durationMs: number } };

export async function verifyPixelMask(original: Buffer, maskOverlay: Buffer, analysis: Analysis | undefined, report: unknown): Promise<PixelMaskVerdict> {
  if (!process.env.GEMINI_API_KEY) throw new Error('Pixel-mask verification requires GEMINI_API_KEY.');
  const primary = process.env.GEMINI_CRITIC_MODEL?.trim() || process.env.GEMINI_MODEL?.trim();
  if (!primary) throw new Error('Configure GEMINI_MODEL or GEMINI_CRITIC_MODEL for verification.');
  const fallback = process.env.GEMINI_FALLBACK_MODEL?.trim();
  const candidates = visionModelCandidates(primary, fallback);
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } } });
  const buffers = await Promise.all([original, maskOverlay].map(b => sharp(b, { limitInputPixels: 25_000_000 }).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer()));
  const rawSchema = JSON.parse(JSON.stringify(z.toJSONSchema(PixelMaskVerdictSchema)), (key, val) => ['$schema','minItems','maxItems','minimum','maximum','minLength','maxLength'].includes(key) ? undefined : val);
  const fixTuples = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(fixTuples);
    if (node && typeof node === 'object') {
      const obj = { ...(node as Record<string, unknown>) };
      if (Array.isArray(obj.prefixItems)) { obj.items = fixTuples(obj.prefixItems[0]); delete obj.prefixItems; }
      return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fixTuples(v)]));
    }
    return node;
  };
  const schema = fixTuples(rawSchema);
  let model = primary;
  const started = Date.now();
  const response = await requestVision(attempt => {
    model = candidates[attempt] ?? primary;
    return ai.models.generateContent({
      model,
      contents: [{
        role: 'user',
        parts: [
          {
            text: `You are a pixel-level jewelry masking expert auditing Gate 1 segmentation on Colab.
Image 1 is the original ${analysis?.category ?? 'jewelry'} photograph.
Image 2 is the SAM 2 pixel-level mask overlay (RED = masked gemstones to remove, CYAN = preserved metal architecture & silhouette).
Score exactly FIVE checks (0=wrong, 1=minor flaw, 2=pixel-accurate):
1. Focal/center gemstones masked cleanly to exact stone boundaries.
2. All halo/pave/side/accent gemstones masked with none missed.
3. Supporting metal (prongs, bezels, gallery, shank, clasp) preserved cleanly in cyan without red stone-mask bleeding onto metal.
4. Outer jewelry silhouette and open bores (finger/wrist hole) accurately isolated from background.
5. Mask quality ready for downstream metal-only FLUX generation.
If visible gemstones were missed, list their tight [ymin, xmin, ymax, xmax] boxes in 0..1000 coordinates inside additionalStoneBoxes. If bright metal glints were falsely marked red, list their [ymin, xmin, ymax, xmax] boxes inside excludeBoxes. Suggest erodePx (0..3) if red bleeds over prongs, or dilatePx (0..3) if gem edges remain unmasked. For 0-stone plain metal pieces, confirm zero red mask and score cleanly.
Mask telemetry: ${JSON.stringify(report)}`,
          },
          ...buffers.map(b => ({ inlineData: { mimeType: 'image/jpeg', data: b.toString('base64') } })),
        ],
      }],
      config: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0, maxOutputTokens: 3000 },
    });
  }, undefined, { hasFallbackModel: candidates.length > 1, maxAttempts: candidates.length });
  if (!response.text) throw new Error('Pixel-mask expert returned no verdict.');
  const raw = PixelMaskVerdictSchema.parse(JSON.parse(response.text));
  const totalScore = raw.checks.reduce((n, c) => n + c.score, 0);
  const hasZero = raw.checks.some(c => c.score === 0);
  const pass = totalScore >= 8 && !hasZero && !raw.hallucinationDetected && !raw.inconclusive;
  return { ...raw, totalScore, pass, usage: { model, totalTokenCount: response.usageMetadata?.totalTokenCount ?? null, durationMs: Date.now() - started } };
}

export async function verifyMetal3d(original: Buffer, semimount: Buffer, render: Buffer, category: string, integrity: unknown) {
  return verifyStage(`Audit actual reconstructed ${category} METAL BEFORE gemstones. Images: 1 original photograph, 2 accepted metal-only conditioning, 3 actual multi-angle mesh render. Five checks: (1) visible silhouette/proportions and orientation vs source, (2) required openings and empty stone baskets, (3) supports/connections and expected articulated components, (4) preserved settings/prongs/hardware and no residual fused gemstones, (5) visible surface/design fidelity. Neutral shaded renders may not show alloy color: do not reject solely for the neutral inspection material. Compare only corresponding visible features across differing camera views; unseen backs remain inferred. An intentionally open cuff/bypass ring is not a broken closed hoop. Articulated links/drops need not form one fused component. Geometry report: ${JSON.stringify(integrity)}`, [original, semimount, render], 9);
}
