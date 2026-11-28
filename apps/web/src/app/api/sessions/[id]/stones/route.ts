import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { getSession, saveSession, sessionDir, hash, locked, jobs, readJson, atomicJson } from '@/lib/store';
import { body, failure } from '@/lib/http';
import { AnalysisSchema, StoneSchema, type Stone } from '@/lib/lab-schema';
import { diagrams } from '@/lib/diagrams';
import { JewelryBlueprintSchema } from '../../../../../../../../packages/blueprint-schema/src/index';

export const runtime = 'nodejs';

const schema = z.object({
  revision: z.string(),
  stones: z.array(StoneSchema).max(300),
  reviewer: z.enum(['user', 'agent']).default('user'),
});

function boxFromContour(contour: [number, number][], fallback: Stone['box']): Stone['box'] {
  if (contour.length < 3) return fallback;
  const xs = contour.map(p => p[0]);
  const ys = contour.map(p => p[1]);
  const y0 = Math.min(...ys), x0 = Math.min(...xs), y1 = Math.max(...ys), x1 = Math.max(...xs);
  if (y0 >= y1 || x0 >= x1) return fallback;
  return [y0, x0, y1, x1];
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const data = schema.parse(await body(request));
    const id = (await ctx.params).id;

    return await locked(async () => {
      const session = await getSession(id);
      if (!session.analysis || data.revision !== session.analysisRevision) {
        throw new Error('The study changed. Reload it before saving corrections.');
      }
      if ((await jobs()).some(j => j.sessionId === id && ['queued', 'processing'].includes(j.status))) {
        throw new Error('Cancel the queued test before changing its gemstone masks.');
      }

      const incomingIds = new Set(data.stones.map(s => s.id));
      if (incomingIds.size !== data.stones.length) {
        throw new Error('Gemstone IDs must be unique.');
      }

      const existingById = new Map(session.analysis.stones.map(s => [s.id, s]));
      const addedIds: string[] = [];
      const editedIds: string[] = [];

      const stones: Stone[] = data.stones.map(edit => {
        const prev = existingById.get(edit.id);
        const box = boxFromContour(edit.contour, edit.box);
        if (!prev) {
          addedIds.push(edit.id);
          return {
            ...edit,
            box,
            dimensionsMm: { length: null, width: null, depth: null },
            source: 'manual',
          };
        }
        editedIds.push(edit.id);
        return {
          ...prev,
          label: edit.label,
          role: edit.role,
          cut: edit.cut,
          contour: edit.contour,
          box,
        };
      });

      const removedIds = session.analysis.stones
        .filter(s => !incomingIds.has(s.id))
        .map(s => s.id);

      const oldRevision = session.analysisRevision!;
      const dir = sessionDir(id);
      const analysis = AnalysisSchema.parse({ ...session.analysis, stones });

      for (const name of ['analysis.json', 'blueprint.json', 'proxy.glb', 'proxy-provenance.json', 'front.png', 'side.png', 'top.png', 'rear.png', 'wireframe.png']) {
        try {
          await writeFile(
            path.join(/* turbopackIgnore: true */ dir, `previous-${oldRevision.slice(0, 12)}-${name}`),
            await readFile(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, name)),
          );
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
      }

      session.analysis = analysis;
      session.analysisRevision = hash(JSON.stringify(analysis));
      delete session.views;
      delete session.proxyRevision;
      delete session.proxyParams;
      delete session.proxyUrl;
      delete session.wireframeUrl;
      await atomicJson(path.join(dir, 'analysis.json'), analysis);

      if (analysis.category === 'ring') {
        const blueprint = JewelryBlueprintSchema.parse(await readJson(path.join(dir, 'blueprint.json')));
        const prevBlueprintById = new Map(blueprint.gemstones.map(g => [g.id, g]));
        const unknownDim = () => ({
          value: null,
          basis: 'unknown' as const,
          evidence: { score: null, source: 'manual' as const, sourceImageIds: ['reference'], needsReview: true },
        });
        blueprint.gemstones = stones.map(s => {
          const prev = prevBlueprintById.get(s.id);
          if (prev) {
            return {
              ...prev,
              role: s.role,
              cut: s.cut,
              confidence: { ...prev.confidence, source: 'manual', needsReview: true },
            };
          }
          return {
            id: s.id,
            role: s.role,
            cut: s.cut,
            dimensionsMm: { length: unknownDim(), width: unknownDim(), depth: unknownDim() },
            positionMm: null,
            rotationDeg: null,
            settingType: analysis.ring.settingType,
            seatRequired: true,
            confidence: { score: s.confidence, source: 'manual', sourceImageIds: ['reference'], needsReview: true },
          };
        });
        blueprint.revision++;
        blueprint.reconstruction.proxyGenerated = false;
        blueprint.reconstruction.multiviewReady = false;
        await atomicJson(path.join(dir, 'blueprint.json'), blueprint);
      }

      await atomicJson(path.join(dir, `review-${Date.now()}.json`), {
        previousRevision: oldRevision,
        newRevision: session.analysisRevision,
        reviewedAt: new Date().toISOString(),
        source: data.reviewer,
        stoneIds: stones.map(s => s.id),
        addedIds,
        removedIds,
        editedIds,
        scope: 'visible gemstone additions, removals, cut/role labels and removal contours; no calibrated 3D changes',
      });

      session.diagrams = await diagrams(session);
      await saveSession(session);
      return Response.json(session);
    });
  } catch (e) {
    return failure(e);
  }
}
