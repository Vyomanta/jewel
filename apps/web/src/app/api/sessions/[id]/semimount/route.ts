import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { body, failure, rawBody } from '@/lib/http';
import { assetUrl, getSession, hash, saveSession, sessionDir } from '@/lib/store';
import { generateSemimountImage } from '@/lib/vision/semimount';

export const runtime = 'nodejs';

const RequestSchema = z.object({
  hint: z.string().max(400).optional(),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession((await ctx.params).id);
    if (!session.analysis) {
      throw new Error('Analyze the uploaded ring photograph before creating the diamond-less semi-mount.');
    }

    const contentType = request.headers.get('content-type') ?? '';

    // Path A: Direct upload of a diamond-less metal semi-mount image (works on Free Tier / offline)
    if (contentType.includes('multipart/form-data')) {
      const limited = await rawBody(request, 11 * 1024 * 1024);
      const form = await new Request(request.url, { method: 'POST', headers: request.headers, body: limited }).formData();
      const file = form.get('image');
      if (!(file instanceof File) || file.size === 0 || file.size > 10 * 1024 * 1024) {
        throw new Error('Choose a JPEG, PNG or WebP semi-mount image under 10 MB.');
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      const cleanPng = await sharp(bytes, { limitInputPixels: 25_000_000 })
        .rotate()
        .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();

      const dir = sessionDir(session.id);
      const rev = hash(cleanPng).slice(0, 16);
      const filename = `semimount-${rev}.png`;
      await writeFile(path.join(dir, filename), cleanPng);
      await writeFile(path.join(dir, 'semimount.png'), cleanPng);

      const updated = {
        ...session,
        semimountUrl: assetUrl(session.id, filename),
        semimountModel: 'user-uploaded-semimount',
        semimountRevision: rev,
      };
      await saveSession(updated);
      return Response.json(updated);
    }

    // Path B: Automatic Gemini native image editing
    const data = RequestSchema.parse(await body(request).catch(() => ({})));
    const hint = data.hint?.trim();
    try {
      const result = await generateSemimountImage(session, hint ? { hint } : {});
      const updated = {
        ...session,
        semimountUrl: result.semimountUrl,
        semimountModel: result.semimountModel,
        semimountRevision: result.semimountRevision,
        ...(hint ? { semimountHint: hint } : {}),
      };
      await saveSession(updated);
      return Response.json(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('free_tier')) {
        throw new Error(
          'Your GEMINI_API_KEY is on the Free Tier (image-editing quota = 0). Either enable billing on Google AI Studio (~$0.07/image), OR click "Upload Semi-Mount Image" below to proceed right now on your connected Colab L4.',
        );
      }
      throw err;
    }
  } catch (error) {
    return failure(error);
  }
}
