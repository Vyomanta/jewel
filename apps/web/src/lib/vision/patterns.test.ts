import { describe, it, expect } from 'vitest';
import { replicatePatternStones } from './patterns';
import type { Pattern, Stone } from '../lab-schema';

function makeStone(id: string, cx: number, cy: number, size = 20): Stone {
  const half = size / 2;
  return {
    id,
    label: 'Melee',
    role: 'halo',
    cut: 'round',
    box: [cy - half, cx - half, cy + half, cx + half],
    contour: [],
    dimensionsMm: { length: null, width: null, depth: null },
    confidence: 0.9,
    source: 'pass2_crop',
  };
}

describe('Symmetry & pattern motif replication', () => {
  it('replicates 1 zoomed petal motif cleanly across a 6-petal radial flower', () => {
    const pattern: Pattern = {
      id: 'P001',
      label: '6-petal halo flower',
      type: 'radial',
      motifBox: [200, 420, 380, 580],
      repeatCount: 6,
      stonesPerMotif: 3,
      center: [500, 500],
      confidence: 0.9,
    };
    const detected = [
      makeStone('G001', 500, 250),
      makeStone('G002', 460, 290),
      makeStone('G003', 540, 290),
    ];

    const result = replicatePatternStones([pattern], detected, 1000, 1000);
    expect(result.replicatedCount).toBe(15); // 5 additional petals * 3 stones each
    expect(result.stones).toHaveLength(18);
    expect(result.stones.filter(s => s.source === 'pattern_replicated')).toHaveLength(15);
  });

  it('mirrors a left pavé shoulder onto the right shoulder without duplicating existing stones', () => {
    const pattern: Pattern = {
      id: 'P002',
      label: 'Mirrored pavé shoulders',
      type: 'bilateral_mirror',
      motifBox: [420, 200, 580, 400],
      repeatCount: 2,
      stonesPerMotif: 2,
      center: [500, 500],
      confidence: 0.85,
    };
    const detected = [
      makeStone('G001', 300, 500),
      makeStone('G002', 350, 500),
      // Right-side mirror of G002 already detected
      makeStone('G003', 650, 500),
    ];

    const result = replicatePatternStones([pattern], detected, 1000, 1000);
    // Only the missing mirror of G001 (at x=700) is added; G003 is deduplicated.
    expect(result.replicatedCount).toBe(1);
    expect(result.stones).toHaveLength(4);
    const added = result.stones.find(s => s.source === 'pattern_replicated')!;
    expect((added.box[1] + added.box[3]) / 2).toBeCloseTo(700, 0);
  });

  it('skips large pear petal stones and corrects swapped [y, x] pattern centers', () => {
    const pattern: Pattern = {
      id: 'P003',
      label: '6-petal floral with large pears',
      type: 'radial',
      motifBox: [160, 500, 420, 680],
      repeatCount: 6,
      stonesPerMotif: 36,
      center: [460, 500], // swapped [y, x] vs center stone at x=500, y=460
      confidence: 0.95,
    };
    const centerStone: Stone = {
      ...makeStone('G001', 500, 460, 50),
      role: 'center',
      source: 'pass1',
    };
    const bigPear: Stone = {
      ...makeStone('G002', 585, 300, 140),
      role: 'accent',
      cut: 'pear',
      source: 'pass1',
    };
    const melee = makeStone('G003', 590, 200, 16);

    const result = replicatePatternStones([pattern], [centerStone, bigPear, melee], 1000, 1000);
    // Big pear is NOT replicated; only the 1 small melee stone replicates to 5 other petals.
    expect(result.replicatedCount).toBe(5);
    const opposite = result.stones.find(s => s.source === 'pattern_replicated' && (s.box[0] + s.box[2]) / 2 > 700);
    expect(opposite).toBeDefined();
    // Rotated 180 deg around corrected (x=500, y=460): (590, 200) -> (410, 720)
    expect((opposite!.box[1] + opposite!.box[3]) / 2).toBeCloseTo(410, 0);
    expect((opposite!.box[0] + opposite!.box[2]) / 2).toBeCloseTo(720, 0);
  });
});
