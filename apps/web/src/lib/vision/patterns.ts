import type { Box, Pattern, Stone } from '../lab-schema';
import { mergeAndDeduplicateStones } from './crop-detection';

function clamp(v: number, min = 0, max = 1000): number {
  return Math.max(min, Math.min(max, v));
}

function pointInBox(x: number, y: number, box: Box, margin = 20): boolean {
  return y >= box[0] - margin && y <= box[2] + margin && x >= box[1] - margin && x <= box[3] + margin;
}

function stoneCenter(s: Stone): [number, number] {
  return [(s.box[1] + s.box[3]) / 2, (s.box[0] + s.box[2]) / 2];
}

function rotatePoint(
  x: number,
  y: number,
  cx: number,
  cy: number,
  angleRad: number,
  aspect: number,
): [number, number] {
  // Convert normalized 0..1000 coords into square pixel-aspect space before rotating.
  const dx = (x - cx) * aspect;
  const dy = y - cy;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const rx = dx * c - dy * s;
  const ry = dx * s + dy * c;
  return [
    clamp(Number((cx + rx / aspect).toFixed(2))),
    clamp(Number((cy + ry).toFixed(2))),
  ];
}

function transformStone(
  stone: Stone,
  mapPoint: (x: number, y: number) => [number, number],
  copyIndex: number,
): Stone | null {
  const [y0, x0, y1, x1] = stone.box;
  const corners: [number, number][] = [
    mapPoint(x0, y0),
    mapPoint(x1, y0),
    mapPoint(x1, y1),
    mapPoint(x0, y1),
  ];
  const xs = corners.map(p => p[0]);
  const ys = corners.map(p => p[1]);
  const ny0 = Math.min(...ys), nx0 = Math.min(...xs), ny1 = Math.max(...ys), nx1 = Math.max(...xs);
  if (ny0 >= ny1 || nx0 >= nx1) return null;

  const contour = stone.contour.map(([x, y]) => mapPoint(x, y));
  return {
    ...stone,
    id: `R${copyIndex}_${stone.id}`,
    box: [ny0, nx0, ny1, nx1],
    contour,
    source: 'pattern_replicated',
  };
}

function stoneMaxSpan(s: Stone): number {
  return Math.max(s.box[2] - s.box[0], s.box[3] - s.box[1]);
}

function isReplicableMelee(s: Stone): boolean {
  if (s.role === 'center') return false;
  if (s.role === 'halo' || s.role === 'pave') return true;
  // Never replicate large hero/petal stones (> 9.5% of image span) — those are already detected directly in Pass 1.
  return stoneMaxSpan(s) <= 95;
}

function resolvePatternCenter(pattern: Pattern, stones: Stone[]): [number, number] | null {
  if (!pattern.center) return null;
  const [rawA, rawB] = pattern.center;
  const centerStone = stones.find(s => s.role === 'center');
  if (!centerStone) return [rawA, rawB];

  const [gx, gy] = stoneCenter(centerStone);
  const directDist = Math.hypot(rawA - gx, rawB - gy);
  const swappedDist = Math.hypot(rawB - gx, rawA - gy);

  // Guard against Gemini occasionally emitting [y, x] instead of [x, y] for pattern.center.
  if (swappedDist + 10 < directDist) {
    return [gx, gy];
  }
  // If pattern.center is close to the detected center stone, snap to the exact center stone centroid.
  if (directDist <= 60) {
    return [gx, gy];
  }
  return [rawA, rawB];
}

/**
 * Replicate small melee/halo/pavé stones detected inside one motif unit across all
 * symmetric repetitions (radial petals/clusters or bilateral mirror shoulders).
 */
export function replicatePatternStones(
  patterns: Pattern[],
  stones: Stone[],
  width: number,
  height: number,
): { stones: Stone[]; replicatedCount: number } {
  if (!patterns.length || !stones.length) return { stones, replicatedCount: 0 };

  const aspect = width / Math.max(1, height);
  const candidates: Stone[] = [];

  for (const pattern of patterns) {
    if (pattern.confidence < 0.55) continue;
    const motifStones = stones.filter(s => {
      if (!isReplicableMelee(s)) return false;
      const [sx, sy] = stoneCenter(s);
      return pointInBox(sx, sy, pattern.motifBox, 18);
    });
    if (motifStones.length === 0) continue;

    const resolvedCenter = resolvePatternCenter(pattern, stones);
    if (!resolvedCenter) continue;

    if (pattern.type === 'radial' && pattern.repeatCount >= 2) {
      const [cx, cy] = resolvedCenter;
      for (let k = 1; k < pattern.repeatCount; k++) {
        const angle = (k * 2 * Math.PI) / pattern.repeatCount;
        for (const s of motifStones) {
          const copy = transformStone(s, (x, y) => rotatePoint(x, y, cx, cy, angle, aspect), k);
          if (copy) candidates.push(copy);
        }
      }
    } else if (pattern.type === 'bilateral_mirror') {
      const [cx] = resolvedCenter;
      for (const s of motifStones) {
        const copy = transformStone(s, (x, y) => [clamp(Number((2 * cx - x).toFixed(2))), y], 1);
        if (copy) candidates.push(copy);
      }
    }
  }

  if (candidates.length === 0) return { stones, replicatedCount: 0 };
  const merged = mergeAndDeduplicateStones(stones, candidates, 0.42);
  // Preserve pattern_replicated provenance on newly appended stones.
  const existingIds = new Set(stones.map(s => s.id));
  const finalStones = merged.stones.map(s =>
    existingIds.has(s.id) ? s : { ...s, source: 'pattern_replicated' as const },
  );
  return { stones: finalStones, replicatedCount: merged.addedCount };
}
