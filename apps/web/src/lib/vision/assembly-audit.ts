import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import { StoneCutSchema } from '../lab-schema';
import { requestVision, visionModelCandidates } from '../vision-request';

export const RepairRouteSchema = z.enum([
  'none',
  'gate3_local_repair',
  'gate1_semimount_retry',
  'parametric_fallback',
]);

export const AssemblyRepairDirectivesSchema = z.object({
  route: RepairRouteSchema,
  centerScaleFactor: z.number().min(0.75).max(1.35),
  centerDepthOffsetFactor: z.number().min(-0.35).max(0.35),
  centerShiftXFactor: z.number().min(-0.25).max(0.25),
  centerShiftZFactor: z.number().min(-0.25).max(0.25),
  centerColorHex: z.string().max(16).nullable(),
  centerCutOverride: StoneCutSchema.nullable(),
  meleeScaleFactor: z.number().min(0.75).max(1.30),
  meleeEmbedOffsetFactor: z.number().min(-0.30).max(0.30),
  meleeColorHex: z.string().max(16).nullable(),
  metalColorHexOverride: z.string().max(16).nullable(),
  refinedFluxPrompt: z.string().max(1400).nullable(),
  rationale: z.string().min(4).max(320),
});

export type AssemblyRepairDirectives = z.infer<typeof AssemblyRepairDirectivesSchema>;

export const AssemblyAuditSchema = z.object({
  hallucinationDetected: z.boolean(),
  overallSilhouetteMatch: z.number().int().min(0).max(2),
  diamondPlacementAccuracy: z.number().int().min(0).max(2),
  metalColorFidelity: z.number().int().min(0).max(2),
  settingAndProngIntegrity: z.number().int().min(0).max(2),
  visualRealismAndPolish: z.number().int().min(0).max(2),
  defects: z.array(z.string().max(240)).max(10),
  summary: z.string().min(10).max(400),
  repairDirectives: AssemblyRepairDirectivesSchema.nullable(),
});

export type AssemblyAuditRaw = z.infer<typeof AssemblyAuditSchema>;

export type AssemblyAuditResult = AssemblyAuditRaw & {
  totalScore: number;
  pass: boolean;
  reachedTarget: boolean;
  targetScore: number;
  usage: {
    model: string;
    totalTokenCount: number | null;
    durationMs: number;
  };
};

export type PriorRepairAttemptSummary = {
  round: number;
  score: number;
  defects: string[];
  appliedChanges: string[];
};

export function evaluateAssemblyAuditScore(
  raw: AssemblyAuditRaw,
  targetScore = 9,
  options?: { gate3Pass?: boolean | undefined },
): { totalScore: number; pass: boolean; reachedTarget: boolean } {
  const gate3Failed = options?.gate3Pass === false || raw.hallucinationDetected;
  const placementScore = gate3Failed ? Math.min(1, raw.diamondPlacementAccuracy) : raw.diamondPlacementAccuracy;
  let totalScore =
    raw.overallSilhouetteMatch +
    placementScore +
    raw.metalColorFidelity +
    raw.settingAndProngIntegrity +
    raw.visualRealismAndPolish;
  // Hard programmatic veto: never allow >= 8/10 if Gate 3 geometry checks (overlaps/floating) failed
  if (gate3Failed) totalScore = Math.min(7, totalScore);
  const pass =
    !gate3Failed &&
    totalScore >= 9 &&
    placementScore === 2 &&
    raw.overallSilhouetteMatch === 2 &&
    raw.settingAndProngIntegrity === 2 &&
    raw.metalColorFidelity === 2 && raw.defects.length === 0;
  const reachedTarget = totalScore >= targetScore && pass && raw.metalColorFidelity === 2;
  return { totalScore, pass, reachedTarget };
}

function compatibleSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compatibleSchema);
  if (value && typeof value === 'object') {
    const data = { ...(value as Record<string, unknown>) };
    delete data.$schema;
    for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems', 'minLength', 'maxLength']) {
      delete data[key];
    }
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, compatibleSchema(v)]));
  }
  return value;
}

/**
 * Gate 4 Automated Post-Assembly Visual Verification & Self-Healing Critic:
 * Compares the original user photograph (Image 1) against the headless multi-angle
 * 3D assembly render (Image 2). When score < targetScore (default 9/10), returns
 * structured, bounded `repairDirectives` so Gate 3 can auto-repair and re-render.
 */
export async function auditAssembledRender(
  originalPhotoBuffer: Buffer,
  renderedSheetBuffer: Buffer,
  options?: {
    category?: string;
    evidenceContext?: string;
    targetScore?: number;
    priorAttempts?: PriorRepairAttemptSummary[];
    currentMetalHex?: string;
    macroBuffers?: Buffer[];
    gate3Pass?: boolean;
  },
): Promise<AssemblyAuditResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required for Gate 4 assembly visual audit.');
  }
  const targetScore = Math.max(8, Math.min(10, options?.targetScore ?? 9));
  const primaryModel = process.env.GEMINI_CRITIC_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const candidates=visionModelCandidates(primaryModel,fallbackModel);
  const hasFallbackModel = candidates.length>1;

  const [origJpeg, renderJpeg, ...macroJpegs] = await Promise.all([
    sharp(originalPhotoBuffer, { limitInputPixels: 25_000_000 })
      .resize(768, 768, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer(),
    sharp(renderedSheetBuffer, { limitInputPixels: 25_000_000 })
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer(),
    ...(options?.macroBuffers ?? []).slice(0, 2).map(buf =>
      sharp(buf, { limitInputPixels: 25_000_000 })
        .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 90 })
        .toBuffer(),
    ),
  ]);

  const priorContext =
    options?.priorAttempts && options.priorAttempts.length > 0
      ? [
          '',
          'Previous auto-repair attempts already executed (do NOT repeat identical changes that failed to improve the score):',
          ...options.priorAttempts.map(
            a =>
              `- Round ${a.round} (score ${a.score}/10): changes=[${a.appliedChanges.join('; ') || 'none'}]; remaining defects=[${a.defects.join('; ')}]`,
          ),
        ]
      : [];

  const itemCat = (options?.category || 'ring').toLowerCase();
  const itemLabel = itemCat === 'other' ? 'jewelry piece' : itemCat;
  const integrityPrompt =
    itemCat === 'ring'
      ? '4. settingAndProngIntegrity (0..2): Are prongs, halo rims, shank, and the open inner finger hole intact and clean?'
      : itemCat === 'pendant'
        ? '4. settingAndProngIntegrity (0..2): Are prongs, halo rim, pendant silhouette, and upright top bail intact and clean?'
        : itemCat === 'earring'
          ? '4. settingAndProngIntegrity (0..2): Are prongs, baskets, earring silhouette (stud/hoop/drop), and post/hook/hinge intact and clean?'
          : itemCat === 'bracelet' || itemCat === 'bangle'
            ? `4. settingAndProngIntegrity (0..2): Are prongs, articulated links or cuff walls, clasp/hinge, and open wrist bore intact and clean?`
            : `4. settingAndProngIntegrity (0..2): Are prongs, bezels, metal frame/links, and clasp/pin intact and clean?`;

  const instruction = [
    `You are a strict jewelry CAD quality auditor and auto-repair controller comparing Image 1 (original customer ${itemLabel} photograph) against Image 2 (multi-angle 3D reconstructed ${itemLabel} with seated CAD gemstones).`,
    'Score each of the 5 criteria STRICTLY as 0 (failed), 1 (minor/moderate flaw), or 2 (truly clean & accurate — NEVER award 2 if a visible flaw exists):',
    `1. overallSilhouetteMatch (0..2): Does the 3D ${itemLabel} shape, head/body geometry, halo, and proportions match Image 1?`,
    '2. diamondPlacementAccuracy (0..2): Inspect the TOP-DOWN/FRONT and MACRO closeup tiles carefully! Award 2 ONLY if focal stone(s) fill their basket snugly with ZERO visible gap to the prongs/bezel, sit at the right height gripping the prong tips (not recessed below them), and halo/pavé/accent stones fill their seats tightly. If there is ANY visible gap around the focal stone, or it sits too low/recessed, or melee stones look too small with excess bare rim, you MUST score <= 1.',
    '3. metalColorFidelity (0..2): Does the 3D metal color (white/yellow/rose gold or two-tone) match Image 1?',
    integrityPrompt,
    '5. visualRealismAndPolish (0..2): Compare colored gemstone saturation (e.g. deep pink sapphire vs pale/washed-out pink) and diamond facet crispness against Image 1. If a colored stone looks noticeably paler or flatter than Image 1, you MUST score <= 1.',
    'Set hallucinationDetected=true for missing/duplicate stones, inverted design, unsupported changed metal, or a changed structure. Explicit requested cut/color/size customizations below are allowed, but do not excuse floating stones or broken settings.',
    ...(options?.evidenceContext ? [options.evidenceContext] : []),
    'List any concrete visual defects in `defects` and write a concise 1-2 sentence `summary`.',
    '',
    `CLOSED-LOOP AUTO-REPAIR DIRECTIVES (target score >= ${targetScore}/10):`,
    `- Only if score >= ${targetScore}, every core criterion is 2, hallucinationDetected=false and defects=[], set \`repairDirectives\` to null.`,
    `- For ANY failed criterion, nonempty defects, hallucinationDetected=true or score < ${targetScore}, populate \`repairDirectives\` with precise, bounded fixes:`,
    '  * Choose `route="gate3_local_repair"` when defects can be fixed by adjusting gemstone size, seating depth, X/Z centering, cut, gemstone color, melee size/embed, or metal alloy color.',
    '  * Choose `route="gate1_semimount_retry"` ONLY if the underlying 3D metal mesh itself is severely deformed (missing prongs, broken shank, filled finger hole) and provide a positive `refinedFluxPrompt`.',
    '  * Choose `route="parametric_fallback"` ONLY if the neural metal geometry cannot match a clean geometric ring design.',
    '  * Neutral defaults when a lever does not need changing: `centerScaleFactor=1.0`, `centerDepthOffsetFactor=0.0`, `centerShiftXFactor=0.0`, `centerShiftZFactor=0.0`, `meleeScaleFactor=1.0`, `meleeEmbedOffsetFactor=0.0`, color/cut/prompt overrides=`null`.',
    '  * If Top-Down shows a visible gap around the center stone inside the prongs: set `centerScaleFactor` to `1.18..1.30` so it grips the 4 prongs snugly.',
    '  * If Macro/Profile shows the center stone sitting recessed below prong tips: set `centerDepthOffsetFactor` to `+0.15..+0.28` to lift it up into the prongs (or `-0.12` if floating too high).',
    '  * If Halo/Pavé stones look too small relative to the metal rim: set `meleeScaleFactor` to `1.12..1.25`.',
    '  * If a colored center stone looks too pale/washed-out vs Image 1: set `centerColorHex` to a deep, saturated jewel hex (e.g. `#c81d66` for vivid pink sapphire, `#1248a8` for royal blue sapphire, `#0d7a46` for emerald).',
    '  * Use metal hexes like `#e0a387` (rose gold), `#e6c278` (yellow gold), `#e4e8ee` (white gold/platinum).',
    ...(options?.currentMetalHex ? [`Current 3D render metal hex: ${options.currentMetalHex}`] : []),
    ...priorContext,
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } },
  });

  const started = Date.now();
  let usedModel = primaryModel;
  const response = await requestVision(
    attempt => {
      usedModel = candidates[attempt]??primaryModel;
      return ai.models.generateContent({
        model: usedModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: instruction },
              { inlineData: { mimeType: 'image/jpeg', data: origJpeg.toString('base64') } },
              { inlineData: { mimeType: 'image/jpeg', data: renderJpeg.toString('base64') } },
              ...macroJpegs.map(m => ({ inlineData: { mimeType: 'image/jpeg', data: m.toString('base64') } })),
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(AssemblyAuditSchema)),
          temperature: 0.1,
          maxOutputTokens: 4096,
        },
      });
    },
    undefined,
    { hasFallbackModel,maxAttempts:candidates.length },
  );

  if (!response.text) {
    throw new Error('Gate 4 Vision auditor returned an empty response.');
  }
  const parsed = AssemblyAuditSchema.parse(JSON.parse(response.text));
  const { totalScore, pass, reachedTarget } = evaluateAssemblyAuditScore(parsed, targetScore, {
    gate3Pass: options?.gate3Pass,
  });
  return {
    ...parsed,
    totalScore,
    pass,
    reachedTarget,
    targetScore,
    usage: {
      model: usedModel,
      totalTokenCount: response.usageMetadata?.totalTokenCount ?? null,
      durationMs: Date.now() - started,
    },
  };
}
