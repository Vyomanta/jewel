import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AnalysisSchema, type Analysis } from '../lab-schema';
import { composeFluxPromptFromSpec, selectOptimalFluxModel, FLUX_CLUSTER_MODEL, FLUX_FAST_MODEL } from '../vision/flux-prompt';
import { selectRefinementRegions } from '../vision/crop-detection';
import { estimateJewelryFrame } from './ring-frame';
import { placeStonesOnJewelryMesh } from './stone-placement';
import { calibrateJewelryToMillimeters } from './ring-calibration';
import { exportVendorCadPackage } from './cad-exporter';

function makeBaseAnalysis(overrides: Partial<Analysis>): Analysis {
  return AnalysisSchema.parse({
    category: 'pendant',
    jewelry: { subType: 'halo_pendant', primaryViewPlane: 'frontal', chainPresent: true },
    title: 'Halo Pendant with Bail Pavé',
    summary: 'White gold oval halo pendant with center sapphire and pavé bail.',
    quality: { suitable: true, reasons: [] },
    photoContext: { ringBox: [120, 220, 880, 780], onHand: false, hasWatermark: false, clutteredBackground: false },
    ring: { bandWidthMm: null, bandThicknessMm: null, profile: 'pendant', settingType: 'prong', prongCount: 4 },
    stones: [
      { id: 'G001', label: 'Center oval', role: 'center', cut: 'oval', box: [350, 380, 620, 620], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.92 },
      { id: 'G002', label: 'Bail pave 1', role: 'pave', cut: 'round', box: [150, 480, 190, 520], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.88 },
    ],
    stoneZones: [
      { id: 'Z001', label: 'Oval halo', zoneType: 'halo', box: [300, 320, 680, 680], estimatedCount: 14, confidence: 0.9 },
      { id: 'Z002', label: 'Top bail', zoneType: 'bail', box: [130, 450, 260, 550], estimatedCount: 3, confidence: 0.85 },
    ],
    parts: [
      { id: 'M001', label: 'Top bail', type: 'bail', box: [120, 440, 270, 560], curve: [], confidence: 0.9, note: '' },
    ],
    warnings: [],
    ...overrides,
  });
}

describe('Universal multi-category jewelry pipeline', () => {
  it('validates all 9 jewelry categories and routes complex architectures to base FLUX model', () => {
    for (const cat of ['ring', 'earring', 'pendant', 'necklace', 'bracelet', 'bangle', 'brooch', 'cufflink', 'other'] as const) {
      const parsed = makeBaseAnalysis({ category: cat });
      expect(parsed.category).toBe(cat);
    }
    expect(selectOptimalFluxModel({ settingArchitecture: 'earring_drop_dangle' })).toBe(FLUX_CLUSTER_MODEL);
    expect(selectOptimalFluxModel({ settingArchitecture: 'brooch_cluster' })).toBe(FLUX_CLUSTER_MODEL);
    expect(selectOptimalFluxModel({ settingArchitecture: 'four_prong_basket' })).toBe(FLUX_FAST_MODEL);
  });

  it('generates category-specific FLUX prompts without ring leakage', () => {
    const spec = {
      settingArchitecture: 'pendant_halo_bail' as const,
      primaryMetalColor: '18K white gold',
      secondaryMetalColor: null,
      innerBandMetalColor: '18K white gold',
      metalFinish: 'high_polish' as const,
      headShape: 'oval halo pendant with top bail',
      prongAndBezelDetails: 'four prongs and halo micro-prongs',
      shankAndShoulderDetails: 'tapered pavé bail',
      stonesToRemoveSummary: 'center oval sapphire and halo diamonds',
      emptySeatsDescription: 'hollow oval basket and drilled halo seats',
      cameraAndLighting: 'front studio macro',
      fluxEditPrompt: 'placeholder prompt with enough characters to satisfy schema length validation rules cleanly',
    };
    const pendantPrompt = composeFluxPromptFromSpec(spec, undefined, 'pendant');
    expect(pendantPrompt).toContain('pendant');
    expect(pendantPrompt).not.toContain('inner finger opening');

    const braceletPrompt = composeFluxPromptFromSpec(spec, undefined, 'bracelet');
    expect(braceletPrompt).toContain('bracelet');
    expect(braceletPrompt).toContain('wrist bore');
  });

  it('focuses Pass 2 crops on the primary item when a photo shows a pair of earrings', () => {
    const pairAnalysis = makeBaseAnalysis({
      category: 'earring',
      jewelry: { subType: 'drop', primaryViewPlane: 'frontal', hasPairedItem: true },
      photoContext: {
        ringBox: [100, 100, 900, 480],
        itemBoxes: [[100, 100, 900, 480], [100, 520, 900, 900]],
        onHand: false,
        hasWatermark: false,
        clutteredBackground: false,
      },
      stoneZones: [
        { id: 'Z001', label: 'Left earring drop', zoneType: 'drop', box: [400, 200, 750, 380], estimatedCount: 8, confidence: 0.9 },
        { id: 'Z002', label: 'Right earring drop', zoneType: 'drop', box: [400, 620, 750, 800], estimatedCount: 8, confidence: 0.9 },
      ],
    });
    const crops = selectRefinementRegions(pairAnalysis);
    expect(crops.some(c => c.id === 'Z001')).toBe(true);
    expect(crops.some(c => c.id === 'Z002')).toBe(false);
  });

  it('aligns and places stones on frontal pendant, hoop earring, and tennis bracelet meshes', () => {
    // 1. Pendant frontal plate (tall Y, thin Z)
    const pendantGroup = new THREE.Group();
    pendantGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.0, 0.14)));
    const pFrame = estimateJewelryFrame(pendantGroup, 'pendant', 'halo_pendant');
    const pAnalysis = makeBaseAnalysis({ category: 'pendant' });
    const pRes = placeStonesOnJewelryMesh(pendantGroup, pFrame, pAnalysis);
    expect(pRes.placed.length).toBeGreaterThanOrEqual(5);
    expect(pRes.placed.some(s => s.role === 'center')).toBe(true);

    // 2. Hoop earring torus (curved arc strategy)
    const hoopGroup = new THREE.Group();
    hoopGroup.add(new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.06, 12, 32)));
    const hFrame = estimateJewelryFrame(hoopGroup, 'earring', 'hoop');
    const hAnalysis = makeBaseAnalysis({
      category: 'earring',
      jewelry: { subType: 'hoop', primaryViewPlane: 'ring_hoop' },
      stoneZones: [{ id: 'Z001', label: 'Hoop arc', zoneType: 'hoop_arc', box: [200, 200, 800, 800], estimatedCount: 10, confidence: 0.9 }],
    });
    const hRes = placeStonesOnJewelryMesh(hoopGroup, hFrame, hAnalysis);
    expect(hRes.placed.length).toBeGreaterThanOrEqual(6);

    // 3. Tennis bracelet linear bar (linear strategy)
    const tennisGroup = new THREE.Group();
    tennisGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.1)));
    const tFrame = estimateJewelryFrame(tennisGroup, 'bracelet', 'tennis');
    const tAnalysis = makeBaseAnalysis({
      category: 'bracelet',
      jewelry: { subType: 'tennis', primaryViewPlane: 'linear_chain' },
      stoneZones: [{ id: 'Z001', label: 'Tennis row', zoneType: 'tennis_line', box: [420, 80, 580, 920], estimatedCount: 12, confidence: 0.9 }],
    });
    const tRes = placeStonesOnJewelryMesh(tennisGroup, tFrame, tAnalysis);
    expect(tRes.placed.length).toBeGreaterThanOrEqual(1);
  });

  it('calibrates and exports a valid millimeter .3dm CAD package for a pendant', async () => {
    const pendantGroup = new THREE.Group();
    pendantGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.0, 0.16)));
    const frame = estimateJewelryFrame(pendantGroup, 'pendant', 'halo_pendant');
    const cal = calibrateJewelryToMillimeters(pendantGroup, frame, { category: 'pendant', targetDimensionMm: 22 });
    expect(Math.max(cal.estimatedDimensionsMm.widthX, cal.estimatedDimensionsMm.heightY)).toBeCloseTo(22, 0);

    const exported = await exportVendorCadPackage({
      metalGroup: pendantGroup,
      analysis: makeBaseAnalysis({ category: 'pendant' }),
      stones: makeBaseAnalysis({ category: 'pendant' }).stones,
      ringSizeUs: 7,
      innerDiameterMm: 17.35,
      targetDimensionMm: 22,
      targetMetal: '18K White Gold',
    });
    expect(exported.master3dmBytes.byteLength).toBeGreaterThan(500);
    expect(exported.stlBytes.byteLength).toBeGreaterThan(84);
    expect(exported.zipBytes.byteLength).toBeGreaterThan(500);
  });
});
