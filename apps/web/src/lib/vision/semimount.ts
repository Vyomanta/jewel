import {primaryEvidence} from './primary-evidence';
import {HttpError} from '../http';
import {isQuotaExceededError} from '../vision-request';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Analysis, LabSession } from '../lab-schema';
import { assetUrl, hash, readSessionFile, writeSessionFile } from '../store';

export const DEFAULT_SEMIMOUNT_MODEL = 'gemini-nano-banana-2.1';

/**
 * Fallback positive natural-language semi-mount prompt when Vision-authored
 * `fluxSemimountPrompt` is not yet available. Follows FLUX.2 Replacement Strategy
 * (positive visual description, never "unfinished casting", no negative lists).
 */
export function buildSemimountPrompt(analysis?: Analysis, userHint?: string): string {
  const stoneCount = analysis?.stones.length ?? 0;
  const cuts = Array.from(new Set((analysis?.stones ?? []).map(s => s.cut).filter(c => c !== 'unknown'))).join(', ');
  const setting = analysis?.ring.settingType && analysis.ring.settingType !== 'unknown'
    ? analysis.ring.settingType
    : 'prong';
  const shank = analysis?.ring.shankStyle && analysis.ring.shankStyle !== 'unknown'
    ? analysis.ring.shankStyle
    : 'original';
  const prongs = analysis?.ring.prongCount ? `${analysis.ring.prongCount} prongs` : 'all prongs';

  const category=analysis?.category??'jewelry';
  const structure=category==='ring'
    ? `Preserve the exact ${shank} shank, shoulders, open finger bore, gallery and ${prongs}.`
    :category==='earring'
      ? 'Preserve the exact stud, hoop or drop silhouette, every tier, post, hook, hinge, connecting jump ring and visible backing; isolate the primary earring when the source shows a pair.'
      :category==='bracelet'||category==='bangle'
        ? 'Preserve the exact wrist curve, intentionally open cuff gap or closed bangle, individual articulated links, clasp and hinge, including every repeating setting.'
        : 'Preserve the exact visible body silhouette, connectors, frame and hardware.';
  const parts = [
    `Edit this ${category} photograph into a clean empty polished precious-metal semi-mount, keeping the exact camera angle, orientation, proportions, original metal colors and two-tone regions.`,
    `Remove all ${stoneCount||''} gemstones and diamonds${cuts?` (${cuts})`:''}, revealing hollow empty ${setting} baskets and delicate drilled seats where the stones sat.`,
    structure,
    'Keep delicate prongs, halo rims, bezel walls, supporting rails and links intact at their original thickness. Present the same empty jewelry on a bright pure white studio background with even macro lighting.',
  ];

  if (userHint && userHint.trim().length > 0) {
    parts.push(userHint.trim());
  }

  return parts.join(' ');
}

function extractImageBase64FromInteraction(interaction: unknown): string | null {
  if (!interaction || typeof interaction !== 'object') return null;
  const obj = interaction as Record<string, unknown>;
  const outImg = obj.output_image as { data?: string } | undefined;
  if (outImg?.data && typeof outImg.data === 'string') return outImg.data;
  const outputs = obj.outputs as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(outputs)) {
    for (const item of outputs) {
      if (item.type === 'image' && typeof item.data === 'string') return item.data;
    }
  }
  return null;
}

function extractImageBase64FromGenerateContent(response: unknown): string | null {
  if (!response || typeof response !== 'object') return null;
  const res = response as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
      };
    }>;
  };
  for (const cand of res.candidates ?? []) {
    for (const part of cand.content?.parts ?? []) {
      if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('image/')) {
        return part.inlineData.data;
      }
    }
  }
  return null;
}

export type SemimountResult = {
  semimountUrl: string;
  semimountModel: string;
  semimountRevision: string;
  durationMs: number;
};

/**
 * Generate a clean, diamond-less metal-only semi-mount PNG from the session's
 * preserved reference photo using Gemini native image editing.
 */
export async function generateSemimountImage(
  session: LabSession,
  options: { hint?: string } = {},
): Promise<SemimountResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Add GEMINI_API_KEY to apps/web/.env.local before generating a semi-mount.');
  }

  const primaryModel = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_SEMIMOUNT_MODEL;
  const fallbackModel = process.env.GEMINI_IMAGE_FALLBACK_MODEL?.trim() || 'gemini-2.5-flash-image';

  const referencePng = await primaryEvidence(session,await readSessionFile(session.id, 'reference.png'));
  const inputPng = await sharp(referencePng)
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();
  const base64Input = inputPng.toString('base64');
  const prompt = buildSemimountPrompt(session.analysis, options.hint);

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 90_000, retryOptions: { attempts: 1 } },
  });

  const started = Date.now();
  let rawBase64: string | null = null;
  let usedModel = primaryModel;
  let lastError: unknown = null;

  // 1. Primary path: Interactions API (Gemini Nano Banana 2.1 / 3.1-flash-image)
  try {
    const interaction = await (ai.interactions as unknown as {
      create: (args: Record<string, unknown>) => Promise<unknown>;
    }).create({
      model: primaryModel,
      input: [
        { type: 'text', text: prompt },
        { type: 'image', mime_type: 'image/png', data: base64Input },
      ],
    });
    rawBase64 = extractImageBase64FromInteraction(interaction);
  } catch (err) {
    lastError = err;
  }

  // 2. Fallback path: generateContent with IMAGE response modality
  if (!rawBase64) {
    if (isQuotaExceededError(lastError)) {
      throw new HttpError('Gemini image editing has no available quota. Use the Colab FLUX option or upload a semi-mount image.', 429);
    }
    try {
      usedModel = fallbackModel;
      const response = await ai.models.generateContent({
        model: fallbackModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'image/png', data: base64Input } },
            ],
          },
        ],
        config: {
          responseModalities: ['IMAGE', 'TEXT'],
        },
      });
      rawBase64 = extractImageBase64FromGenerateContent(response);
    } catch (err) {
      lastError = err;
    }
  }

  if (!rawBase64) {
    const detail = lastError instanceof Error ? lastError.message : 'No image returned from Gemini image editor.';
    throw new Error(`Semi-mount image generation failed (${usedModel}): ${detail}`);
  }

  const durationMs = Date.now() - started;
  const decoded = Buffer.from(rawBase64, 'base64');
  // Normalize to clean 1024x1024 max PNG for deterministic TRELLIS.2 input
  const cleanPng = await sharp(decoded, { limitInputPixels: 25_000_000 })
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();

  const semimountRevision = hash(cleanPng).slice(0, 16);
  const filename = `semimount-${semimountRevision}.png`;
  await writeSessionFile(session.id, filename, cleanPng, 'image/png');
  await writeSessionFile(session.id, 'semimount.png', cleanPng, 'image/png');
  await writeSessionFile(
    session.id, 'semimount-meta.json',
    JSON.stringify(
      {
        model: usedModel,
        revision: semimountRevision,
        durationMs,
        hint: options.hint?.trim() || null,
        prompt,
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  return {
    semimountUrl: assetUrl(session.id, filename),
    semimountModel: usedModel,
    semimountRevision,
    durationMs,
  };
}
