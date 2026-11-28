import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import { requestVision } from '../vision-request';

export const AssemblyAuditSchema = z.object({
  overallSilhouetteMatch: z.number().int().min(0).max(2),
  diamondPlacementAccuracy: z.number().int().min(0).max(2),
  metalColorFidelity: z.number().int().min(0).max(2),
  settingAndProngIntegrity: z.number().int().min(0).max(2),
  visualRealismAndPolish: z.number().int().min(0).max(2),
  defects: z.array(z.string().max(240)).max(10),
  summary: z.string().min(10).max(400),
});

export type AssemblyAuditRaw = z.infer<typeof AssemblyAuditSchema>;

export type AssemblyAuditResult = AssemblyAuditRaw & {
  totalScore: number;
  pass: boolean;
  usage: {
    model: string;
    totalTokenCount: number | null;
    durationMs: number;
  };
};

export function evaluateAssemblyAuditScore(raw: AssemblyAuditRaw): { totalScore: number; pass: boolean } {
  const totalScore =
    raw.overallSilhouetteMatch +
    raw.diamondPlacementAccuracy +
    raw.metalColorFidelity +
    raw.settingAndProngIntegrity +
    raw.visualRealismAndPolish;
  const pass =
    totalScore >= 8 &&
    raw.diamondPlacementAccuracy >= 1 &&
    raw.settingAndProngIntegrity >= 1 &&
    raw.metalColorFidelity >= 1;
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
 * Gate 4 Automated Post-Assembly Visual Verification:
 * Compares the original user photograph (Image 1) against the headless multi-angle
 * 3D assembly render (Image 2) before releasing the final 3D / .3dm package.
 */
export async function auditAssembledRender(
  originalPhotoBuffer: Buffer,
  renderedSheetBuffer: Buffer,
): Promise<AssemblyAuditResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required for Gate 4 assembly visual audit.');
  }
  const primaryModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const hasFallbackModel = Boolean(fallbackModel && fallbackModel !== primaryModel);

  const [origJpeg, renderJpeg] = await Promise.all([
    sharp(originalPhotoBuffer, { limitInputPixels: 25_000_000 })
      .resize(768, 768, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer(),
    sharp(renderedSheetBuffer, { limitInputPixels: 25_000_000 })
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer(),
  ]);

  const instruction = [
    'You are a strict jewelry CAD quality auditor comparing Image 1 (original customer ring photograph) against Image 2 (multi-angle 3D reconstructed ring with seated CAD gemstones).',
    'Score each of the 5 criteria strictly as 0 (failed), 1 (minor flaw), or 2 (accurate/clean):',
    '1. overallSilhouetteMatch (0..2): Does the 3D ring shape, head geometry, halo, and shank silhouette match Image 1?',
    '2. diamondPlacementAccuracy (0..2): Are center, halo, and shoulder diamonds cleanly seated inside their prongs/seats with zero floating or wildly misaligned stones?',
    '3. metalColorFidelity (0..2): Does the 3D metal color (white/yellow/rose gold or two-tone) match Image 1?',
    '4. settingAndProngIntegrity (0..2): Are prongs, halo rims, shank, and the open inner finger hole intact and clean?',
    '5. visualRealismAndPolish (0..2): Do the gemstones and polished metal look clean, faceted, and presentation-ready?',
    'List any concrete visual defects in `defects` and write a concise 1-2 sentence `summary`.',
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } },
  });

  const started = Date.now();
  let usedModel = primaryModel;
  const response = await requestVision(
    attempt => {
      usedModel = attempt > 0 && hasFallbackModel ? fallbackModel : primaryModel;
      return ai.models.generateContent({
        model: usedModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: instruction },
              { inlineData: { mimeType: 'image/jpeg', data: origJpeg.toString('base64') } },
              { inlineData: { mimeType: 'image/jpeg', data: renderJpeg.toString('base64') } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(AssemblyAuditSchema)),
          temperature: 0.1,
          maxOutputTokens: 2048,
        },
      });
    },
    undefined,
    { hasFallbackModel },
  );

  if (!response.text) {
    throw new Error('Gate 4 Vision auditor returned an empty response.');
  }
  const parsed = AssemblyAuditSchema.parse(JSON.parse(response.text));
  const { totalScore, pass } = evaluateAssemblyAuditScore(parsed);
  return {
    ...parsed,
    totalScore,
    pass,
    usage: {
      model: usedModel,
      totalTokenCount: response.usageMetadata?.totalTokenCount ?? null,
      durationMs: Date.now() - started,
    },
  };
}
