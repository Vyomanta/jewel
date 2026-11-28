import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { body, failure } from '@/lib/http';
import { getSession, sessionDir } from '@/lib/store';
import { verifySemimountImage } from '@/lib/vision/flux-verify';

export const runtime = 'nodejs';

const RequestSchema = z.object({
  prompt: z.string().max(1600).optional(),
  semimountFilename: z.string().regex(/^[a-zA-Z0-9._-]+\.png$/).optional(),
});

/**
 * Gate 1 Automated 2D Semi-Mount Verification Endpoint:
 * Compares the preserved user upload (reference.png) against the generated
 * diamond-less semi-mount (semimount.png) and returns a 0-10 scorecard +
 * surgical refinedFluxPrompt if score < 9.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession((await ctx.params).id);
    const data = RequestSchema.parse(await body(request).catch(() => ({})));
    const dir = sessionDir(session.id);

    const originalPng = await readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, 'reference.png'));
    const semiFile = data.semimountFilename || 'semimount.png';
    const semimountPng = await readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, semiFile));
    const usedPrompt = data.prompt?.trim() || session.fluxSemimountPrompt || 'Metal-only semi-mount';

    const verdict = await verifySemimountImage(originalPng, semimountPng, usedPrompt);
    await writeFile(
      path.join(dir, 'gate1-semimount-verdict.json'),
      JSON.stringify({ ...verdict, checkedFile: semiFile, checkedAt: new Date().toISOString() }, null, 2),
    );
    return Response.json(verdict);
  } catch (error) {
    return failure(error);
  }
}
