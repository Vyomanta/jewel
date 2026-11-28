import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CUSTOMIZABLE_MAIN_CUTS } from '../reconstruction/adaptive-head';
import {
  extractRingDNAFromAnalysis,
  SIDE_STONE_CUTS,
} from './ring-dna';
import { buildParametricRing } from './ring-builder';

describe('Parametric Modular Ring Engine', () => {
  it('extracts halo, pavé, two-tone metal, and cut DNA from Vision analysis', () => {
    const dna = extractRingDNAFromAnalysis(
      {
        category: 'ring',
        title: 'Two-Tone Rose & White Gold Split-Shank Halo Ring',
        summary: 'A round brilliant diamond surrounded by a rose gold halo on a white gold split-shank pavé band.',
        quality: { suitable: true, reasons: [] },
        parts: [],
        warnings: [],
        ring: {
          settingType: 'prong',
          shankStyle: 'split',
          bandWidthMm: 2.2,
          bandThicknessMm: 1.8,
          profile: 'two-tone white and rose gold split-shank',
          prongCount: 4,
        },
        stones: [
          {
            id: 'G001',
            label: 'Center round diamond',
            role: 'center',
            cut: 'round',
            box: [400, 400, 600, 600],
            contour: [],
            dimensionsMm: { length: 6.5, width: 6.5, depth: null },
            confidence: 0.95,
          },
        ],
        stoneZones: [
          { id: 'Z001', label: 'Halo', zoneType: 'halo', box: [350, 350, 650, 650], estimatedCount: 24, confidence: 0.9 },
          { id: 'Z002', label: 'Left pavé', zoneType: 'pave_row', box: [400, 100, 600, 350], estimatedCount: 10, confidence: 0.9 },
        ],
        patterns: [],
      },
      7,
      '18K Rose Gold',
    );

    expect(dna.provenance).toBe('parametric_modular_from_vision');
    expect(dna.innerDiameterMm).toBeCloseTo(17.35, 2);
    expect(dna.halo.enabled).toBe(true);
    expect(dna.halo.stoneCount).toBe(24);
    expect(dna.sideStones.enabled).toBe(true);
    expect(dna.sideStones.countPerSide).toBe(10);
    expect(dna.shank.style).toBe('split');
    expect(dna.metal.shankHex).toBe('#eceff3');
    expect(dna.metal.haloHex).toBe('#dfa08d');
  });

  it('morphs center diamond, prongs, and contoured halo rim across all 9 center cuts', () => {
    const baseDna = extractRingDNAFromAnalysis(null, 7, '18K Rose Gold');
    baseDna.halo.enabled = true;
    baseDna.sideStones.enabled = true;

    for (const cut of CUSTOMIZABLE_MAIN_CUTS) {
      const built = buildParametricRing({
        ...baseDna,
        center: { ...baseDna.center, cut },
      });
      const haloRim = built.metalGroup.getObjectByName(`Halo_Rim_${cut}`);
      expect(haloRim).toBeDefined();
      expect(built.stats.haloStones).toBeGreaterThanOrEqual(10);
      expect(built.stats.sideStones).toBeGreaterThanOrEqual(4);

      const box = new THREE.Box3().setFromObject(built.root);
      expect(Number.isFinite(box.min.x)).toBe(true);
      expect(Number.isFinite(box.max.y)).toBe(true);
      expect(box.getSize(new THREE.Vector3()).x).toBeGreaterThan(18);
    }
  });

  it('supports all 6 side stone shapes with auto-fitted prongs and per-stone color overrides', () => {
    const baseDna = extractRingDNAFromAnalysis(null, 7, '18K Rose Gold');
    baseDna.halo.enabled = true;
    baseDna.sideStones.enabled = true;
    baseDna.stoneColorOverrides = { PL_01: '#4f9eff', H_01: '#e83d5d' };

    for (const sideCut of SIDE_STONE_CUTS) {
      const built = buildParametricRing({
        ...baseDna,
        sideStones: { ...baseDna.sideStones, cut: sideCut, countPerSide: 6 },
      });
      const sideProngs = built.metalGroup.getObjectByName('Side_Shape_Fitted_Prongs');
      expect(sideProngs).toBeDefined();
      expect(built.stoneIds.side.length).toBeGreaterThanOrEqual(8);
    }
  });
});
