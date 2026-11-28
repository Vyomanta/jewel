import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { AnalysisSchema, type Analysis, type Stone } from '../lab-schema';
import {
  boxIoU,
  extractCropPng,
  mergeAndDeduplicateStones,
  projectStoneToFullImage,
  selectRefinementRegions,
} from './crop-detection';

const baseAnalysis: Analysis = {
  category: 'ring',
  title: 'Test ring',
  summary: 'Test summary',
  quality: { suitable: true, reasons: [] },
  ring: {
    bandWidthMm: null,
    bandThicknessMm: null,
    profile: 'domed',
    shankStyle: 'cathedral',
    settingType: 'mixed',
    prongCount: 4,
  },
  stones: [
    {
      id: 'G001',
      label: 'Center oval',
      role: 'center',
      cut: 'oval',
      box: [300, 400, 500, 600],
      contour: [[400, 300], [600, 300], [600, 500], [400, 500]],
      dimensionsMm: { length: null, width: null, depth: null },
      confidence: 0.9,
    },
  ],
  parts: [],
  warnings: [],
};

describe('Universal ring schema & two-pass crop detection', () => {
  it('supports plain 0-stone bands and extended cuts/settings/shank styles', () => {
    const plainBand = AnalysisSchema.parse({
      ...baseAnalysis,
      ring: { ...baseAnalysis.ring, shankStyle: 'signet', settingType: 'none', prongCount: 0 },
      stones: [],
      photoContext: { ringBox: [100, 100, 900, 900], onHand: true, hasWatermark: false, clutteredBackground: true },
    });
    expect(plainBand.stones).toHaveLength(0);
    expect(plainBand.ring.settingType).toBe('none');
    expect(selectRefinementRegions(plainBand)).toEqual([]);

    const extendedStone = AnalysisSchema.parse({
      ...baseAnalysis,
      stones: [
        { ...baseAnalysis.stones[0]!, cut: 'polki' },
        { ...baseAnalysis.stones[0]!, id: 'G002', cut: 'baguette', role: 'shoulder', box: [350, 200, 450, 350], contour: [] },
      ],
    });
    expect(extendedStone.stones.map(s => s.cut)).toEqual(['polki', 'baguette']);
  });

  it('selects dense stoneZones and caps refinement crops cleanly', () => {
    const withZones: Analysis = {
      ...baseAnalysis,
      stoneZones: [
        { id: 'Z001', label: 'Halo', zoneType: 'halo', box: [250, 350, 550, 650], estimatedCount: 16, confidence: 0.8 },
        { id: 'Z002', label: 'Left shoulder pave', zoneType: 'pave_row', box: [450, 150, 650, 340], estimatedCount: 8, confidence: 0.75 },
        { id: 'Z003', label: 'Right shoulder pave', zoneType: 'pave_row', box: [450, 660, 650, 850], estimatedCount: 8, confidence: 0.75 },
      ],
    };
    const regions = selectRefinementRegions(withZones);
    expect(regions.map(r => r.id)).toEqual(['Z001', 'Z002', 'Z003']);

    // When a radial pattern covers the halo petals, skip redundant halo zone crops (saves API calls)
    // while still keeping distinct non-repeated zones like a central cluster disc.
    const withPattern: Analysis = {
      ...baseAnalysis,
      patterns: [
        { id: 'P001', label: '6-petal radial', type: 'radial', motifBox: [160, 500, 410, 680], repeatCount: 6, stonesPerMotif: 30, center: [500, 460], confidence: 0.95 },
      ],
      stoneZones: [
        { id: 'Z001', label: 'Petal 1 halo', zoneType: 'halo', box: [160, 320, 410, 500], estimatedCount: 30, confidence: 0.9 },
        { id: 'Z002', label: 'Petal 2 halo', zoneType: 'halo', box: [360, 550, 600, 790], estimatedCount: 30, confidence: 0.9 },
        { id: 'Z007', label: 'Central pave disc', zoneType: 'cluster', box: [390, 440, 540, 560], estimatedCount: 20, confidence: 0.95 },
      ],
    };
    expect(selectRefinementRegions(withPattern).map(r => r.id)).toEqual(['P001', 'Z007']);
  });

  it('extracts a crop PNG and projects crop-local coordinates back to full-image space', async () => {
    const img = await sharp({
      create: { width: 800, height: 400, channels: 3, background: { r: 240, g: 240, b: 240 } },
    }).png().toBuffer();

    const { buffer, actualCropBox } = await extractCropPng(img, 800, 400, [250, 250, 750, 750]);
    const meta = await sharp(buffer).metadata();
    expect(meta.width).toBeGreaterThanOrEqual(512);
    expect(actualCropBox).toEqual([250, 250, 750, 750]);

    const cropStone: Stone = {
      id: 'C001',
      label: 'Melee',
      role: 'pave',
      cut: 'round',
      box: [200, 200, 400, 400],
      contour: [[200, 200], [400, 200], [400, 400], [200, 400]],
      dimensionsMm: { length: null, width: null, depth: null },
      confidence: 0.85,
    };
    const projected = projectStoneToFullImage(cropStone, actualCropBox);
    expect(projected.box).toEqual([350, 350, 450, 450]);
    expect(projected.contour[0]).toEqual([350, 350]);
    expect(projected.source).toBe('pass2_crop');
  });

  it('merges overlapping Pass 2 refinements and appends newly found melee stones with unique IDs', () => {
    const pass1: Stone[] = [
      { ...baseAnalysis.stones[0]!, contour: [], confidence: 0.7 },
    ];
    const pass2: Stone[] = [
      // Refines G001 with a real contour
      {
        ...baseAnalysis.stones[0]!,
        id: 'C001',
        box: [305, 405, 495, 595],
        contour: [[410, 310], [590, 310], [590, 490], [410, 490]],
        confidence: 0.92,
      },
      // Newly discovered melee stone
      {
        id: 'C002',
        label: 'Halo melee',
        role: 'halo',
        cut: 'round',
        box: [220, 470, 280, 530],
        contour: [[475, 225], [525, 225], [525, 275], [475, 275]],
        dimensionsMm: { length: null, width: null, depth: null },
        confidence: 0.86,
      },
    ];

    expect(boxIoU(pass1[0]!.box, pass2[0]!.box)).toBeGreaterThan(0.8);
    const result = mergeAndDeduplicateStones(pass1, pass2);
    expect(result.refinedCount).toBe(1);
    expect(result.addedCount).toBe(1);
    expect(result.stones.map(s => s.id)).toEqual(['G001', 'G002']);
    expect(result.stones[0]!.contour.length).toBe(4);
    expect(result.stones[1]!.source).toBe('pass2_crop');
  });
});
