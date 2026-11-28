import { describe, expect, it } from 'vitest';
import { JewelryBlueprintSchema } from './index';

function blueprint() {
  const evidence = { score: null, source: 'inferred', sourceImageIds: ['I001'], needsReview: true };
  const unknown = { value: null, basis: 'unknown', evidence };
  return {
    schemaVersion: '0.1.0', sessionId: 'S001', revision: 0, category: 'ring', units: 'mm',
    coordinateSystem: {
      origin: 'ring_hole_center',
      axes: 'X=left_right;Y=through_hole;Z=toward_center_stone', handedness: 'right',
    },
    sourceImageIds: ['I001'],
    ring: { innerDiameterMm: unknown, bandWidthMm: unknown, bandThicknessMm: unknown,
      profile: null, metalType: null },
    metalComponents: [],
    gemstones: [{ id: 'G001', role: 'center', cut: 'round_brilliant',
      dimensionsMm: { length: unknown, width: unknown, depth: unknown },
      positionMm: null, rotationDeg: null, settingType: 'unknown', seatRequired: true,
      confidence: evidence }],
    reconstruction: { inputImageCount: 1, proxyGenerated: false, multiviewReady: false },
    validation: { errors: [], warnings: ['Uncalibrated image; placement requires review'] },
  };
}

describe('untrusted jewelry blueprint boundary', () => {
  it('retains a detected stone with unresolved dimensions and placement', () => {
    const parsed = JewelryBlueprintSchema.parse(blueprint());
    expect(parsed.gemstones[0]?.id).toBe('G001');
    expect(parsed.gemstones[0]?.positionMm).toBeNull();
  });
  it('rejects duplicate component IDs', () => {
    const value = blueprint();
    value.gemstones.push({ ...value.gemstones[0]! });
    expect(JewelryBlueprintSchema.safeParse(value).success).toBe(false);
  });
  it('rejects invalid coordinates and physical dimensions', () => {
    for (const number of [NaN, Infinity, -1, 0]) {
      const value = blueprint();
      const input = { ...value, ring: { ...value.ring,
        innerDiameterMm: { ...value.ring.innerDiameterMm, value: number } } };
      expect(JewelryBlueprintSchema.safeParse(input).success).toBe(false);
    }
    const value = blueprint();
    expect(JewelryBlueprintSchema.safeParse({ ...value, gemstones: [
      { ...value.gemstones[0], positionMm: [0, NaN, 0] },
    ] }).success).toBe(false);
  });
  it('rejects evidence from another session and inconsistent image counts', () => {
    const value = blueprint();
    value.gemstones[0]!.confidence.sourceImageIds = ['OTHER'];
    expect(JewelryBlueprintSchema.safeParse(value).success).toBe(false);
    const count = blueprint();
    count.reconstruction.inputImageCount = 2;
    expect(JewelryBlueprintSchema.safeParse(count).success).toBe(false);
  });
});
