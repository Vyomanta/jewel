import { z } from 'zod';
import { body, failure } from '@/lib/http';
import { getSession, readSessionFile, saveSession, writeSessionFile } from '@/lib/store';
import { generateFluxSemimountPrompt } from '@/lib/vision/flux-prompt';

export const runtime = 'nodejs';

const RequestSchema = z.object({
  hint: z.string().max(400).optional(),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession((await ctx.params).id);
    const data = RequestSchema.parse(await body(request).catch(() => ({})));
    const hint = data.hint?.trim();

    const referencePng = await readSessionFile(session.id, 'reference.png');
    const result = await generateFluxSemimountPrompt(referencePng, {
      ...(session.analysis ? { analysis: session.analysis } : {}),
      ...(hint ? { userHint: hint } : {}),
    });

    await writeSessionFile(
      session.id,
      'flux-prompt.json',
      JSON.stringify(
        {
          prompt: result.prompt,
          spec: result.spec,
          usage: result.usage,
          hint: hint || null,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'application/json',
    );

    const updated = {
      ...session,
      fluxSemimountPrompt: result.prompt,
      fluxSemimountPromptModel: result.usage.model,
      ...(hint ? { semimountHint: hint } : {}),
    };
    await saveSession(updated);
    return Response.json({
      session: updated,
      prompt: result.prompt,
      spec: result.spec,
      usage: result.usage,
    });
  } catch (error) {
    return failure(error);
  }
}
