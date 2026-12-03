import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import { requestVision, visionModelCandidates } from '../vision-request';
import { sanitizeFluxPrompt } from './flux-prompt';

export const SemimountVerificationSchema = z.object({
  hallucinationDetected: z.boolean(),
  diamondsRemoved: z.number().int().min(0).max(2),
  metalColorMatch: z.number().int().min(0).max(2),
  headAndProngFidelity: z.number().int().min(0).max(2),
  shankAndHoleIntact: z.number().int().min(0).max(2),
  backgroundClean: z.number().int().min(0).max(2),
  defects: z.array(z.string().max(240)).max(8),
  refinedFluxPrompt: z.string().max(1400).nullable(),
});

export type SemimountVerificationRaw = z.infer<typeof SemimountVerificationSchema>;

export type SemimountVerificationResult = SemimountVerificationRaw & {
  totalScore: number;
  pass: boolean;
  usage: {
    model: string;
    totalTokenCount: number | null;
    durationMs: number;
  };
};

export function evaluateSemimountScore(raw: SemimountVerificationRaw): { totalScore: number; pass: boolean } {
  let totalScore =
    raw.diamondsRemoved +
    raw.metalColorMatch +
    raw.headAndProngFidelity +
    raw.shankAndHoleIntact +
    raw.backgroundClean;
  if (raw.hallucinationDetected) totalScore = Math.min(4, totalScore);
  // Require clean stone removal, accurate metal alloy, faithful center head/prongs, no major hallucination,
  // intact shank/bore (>= 1 allows minor 1mm pavé-seat texture notes that Step 5 CAD stones cover), and total >= 8.
  const pass =
    totalScore >= 8 &&
    raw.diamondsRemoved === 2 &&
    raw.headAndProngFidelity === 2 &&
    raw.metalColorMatch === 2 &&
    raw.shankAndHoleIntact >= 1 &&
    raw.backgroundClean >= 1 &&
    !raw.hallucinationDetected;
  return { totalScore, pass };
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
 * Compare the original ring photograph (Image 1) against the FLUX.2-generated
 * semi-mount (Image 2) and score 0..10. When score < 9, produces a surgical,
 * positive refinedFluxPrompt fixing the exact observed defect(s) for retry.
 */
export async function verifySemimountImage(
  originalBuffer: Buffer,
  semimountBuffer: Buffer,
  currentPrompt: string,
  category: string = 'ring',
): Promise<SemimountVerificationResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required for semi-mount visual verification.');
  }
  const primaryModel = process.env.GEMINI_CRITIC_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const candidates=visionModelCandidates(primaryModel,fallbackModel);
  const hasFallbackModel = candidates.length>1;

  const [origJpeg, semiJpeg] = await Promise.all([
    sharp(originalBuffer, { limitInputPixels: 25_000_000 })
      .resize(768, 768, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer(),
    sharp(semimountBuffer, { limitInputPixels: 25_000_000 })
      .resize(768, 768, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer(),
  ]);

  const cat = (category || 'ring').toLowerCase();
  const criterion4 =
    cat === 'ring'
      ? '4. shankAndHoleIntact (0..2): 2 = shank profile, split-shank/shoulders, drilled empty seats, and open inner finger hole match Image 1; 1 = minor seat imperfection; 0 = shank broken or finger hole filled.'
      : cat === 'pendant'
        ? '4. shankAndHoleIntact (0..2): 2 = exact pendant body silhouette, upright top bail, drilled empty seats, and clean removal of any loose chain/cord match Image 1; 1 = minor seat imperfection or small chain stub; 0 = silhouette distorted (e.g. cushion turned round) or bail broken.'
        : cat === 'earring'
          ? '4. shankAndHoleIntact (0..2): 2 = exact earring silhouette (stud/hoop/drop/chandelier), post/hook/hinge hardware, and drilled empty seats match Image 1; 1 = minor hardware or seat imperfection; 0 = drop detached, hoop broken, or silhouette distorted.'
          : cat === 'bracelet' || cat === 'bangle'
            ? `4. shankAndHoleIntact (0..2): 2 = exact ${cat} wrist profile, open wrist bore or articulated tennis links, clasp/hinge, and empty stone seats match Image 1; 1 = minor link/seat imperfection; 0 = band broken, links fused into a solid bar, or wrist bore filled.`
            : cat === 'necklace'
              ? '4. shankAndHoleIntact (0..2): 2 = exact full 360-degree necklace collar/cluster/halo/tennis layout and every stone basket match Image 1; 1 = minor seat imperfection; 0 = clusters erased or replaced by a generic cable chain, links broken, or silhouette distorted.'
              : `4. shankAndHoleIntact (0..2): 2 = exact ${cat} sculpted metal frame, backing/pin/toggle, and empty drilled seats match Image 1; 1 = minor seat imperfection; 0 = frame broken or distorted.`;

  const instruction = [
    `You are a strict jewelry CAD quality auditor comparing Image 1 (original ${category} photograph) against Image 2 (FLUX.2 generated metal-only semi-mount).`,
    'Score each of the 5 criteria strictly as 0 (failed), 1 (minor flaw), or 2 (clean/accurate):',
    '1. diamondsRemoved (0..2): 2 = 100% of diamonds and colored gemstones cleanly removed; 1 = minor leftover gem glint; 0 = stones still visible.',
    '2. metalColorMatch (0..2): 2 = exact metal alloy color(s) and two-tone zones match Image 1; 1 = slight tint bleed; 0 = wrong metal color (e.g. gold turned silver).',
    '3. headAndProngFidelity (0..2): 2 = exact center head shape, setting type (prongs vs half-bezel walls vs full bezel), and exact halo outline (cushion vs round vs oval vs rectangular) match Image 1; 1 = minor prong/seat warp; 0 = head/halo erased or wrong shape.',
    criterion4,
    '5. backgroundClean (0..2): 2 = pure solid white studio background; 1 = faint grey shadow; 0 = original cluttered background still present.',
    'List any concrete defects in `defects`.',
    'Set hallucinationDetected=true ONLY for major structural hallucinations: invented solid/domed heads replacing prongs, invented large perforations/Swiss-cheese holes, erased/wrong-shape halo or links, changed overall silhouette, severely thickened bands (>1.5x), filled finger/wrist bore, missing hardware, or visibly remaining faceted gemstones. Do NOT set hallucinationDetected=true merely for subtle sub-millimeter micro-pavé bead or side-channel socket texture imperfections when the stones are genuinely gone and the overall channel/shank profile matches Image 1 (record those as shankAndHoleIntact=1 with a brief note).',
    'If diamondsRemoved < 2, metalColorMatch < 2, headAndProngFidelity < 2, shankAndHoleIntact === 0, hallucinationDetected is true, or total score < 8, write a surgical, positive natural-language `refinedFluxPrompt` (85–150 words, zero negative words like "no/not/never", never "unfinished casting") that fixes the exact defect(s) observed while preserving everything that already worked. Otherwise set `refinedFluxPrompt` to null.',
    `Previous FLUX.2 prompt used:\n${currentPrompt}`,
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } },
  });

  const started = Date.now();
  let usedModel = primaryModel;
  const { parsed, response } = await requestVision(
    async attempt => {
      usedModel = candidates[attempt]??primaryModel;
      const response = await ai.models.generateContent({
        model: usedModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: instruction },
              { inlineData: { mimeType: 'image/jpeg', data: origJpeg.toString('base64') } },
              { inlineData: { mimeType: 'image/jpeg', data: semiJpeg.toString('base64') } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(SemimountVerificationSchema)),
          temperature: 0.1,
          maxOutputTokens: 4096,
        },
      });
      // Validate inside the retry boundary. A truncated or malformed verdict cannot approve a candidate.
      try {
        const parsed = SemimountVerificationSchema.parse(JSON.parse(response.text ?? ''));
        return { parsed, response };
      } catch (error) {
        const reason = error instanceof z.ZodError
          ? error.issues.map(issue => issue.path.join('.') || 'root').join(', ')
          : 'incomplete JSON';
        const finish = response.candidates?.[0]?.finishReason ?? 'unspecified';
        throw Object.assign(new Error(`Semi-mount verifier ${usedModel} returned an invalid verdict (${reason}, finish ${finish}).`), { status: 502 });
      }
    },
    undefined,
    { hasFallbackModel,maxAttempts:candidates.length },
  );

  const { totalScore, pass } = evaluateSemimountScore(parsed);
  return {
    ...parsed,
    refinedFluxPrompt: parsed.refinedFluxPrompt ? sanitizeFluxPrompt(parsed.refinedFluxPrompt) : null,
    totalScore,
    pass,
    usage: {
      model: usedModel,
      totalTokenCount: response.usageMetadata?.totalTokenCount ?? null,
      durationMs: Date.now() - started,
    },
  };
}
