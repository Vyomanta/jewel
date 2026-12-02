import { describe, expect, it } from 'vitest';
import { AnalysisSchema } from '../lab-schema';
import {
  buildRepeatingJewelry3D,
  extractRepeatingJewelryDNA,
  shouldUseRepeatingUnitBuilder,
} from './repeating-jewelry';

describe('1-Motif Modular Repeating Jewelry Engine (Necklaces & Bracelets)', () => {
  const sapphireCollar = AnalysisSchema.parse({
    category: 'necklace',
    jewelry: { subType: 'collar_or_choker', primaryViewPlane: 'linear_chain' },
    title: 'Royal Sapphire and Diamond Halo Collar Necklace',
    summary: 'White gold circular statement collar necklace featuring repeating oval blue sapphires framed by diamond halos.',
    quality: { suitable: true, reasons: [] },
    ring: { bandWidthMm: null, bandThicknessMm: null, profile: 'collar', settingType: 'prong', prongCount: 4 },
    patterns: [
      { id: 'P001', label: 'Sapphire halo clusters', type: 'radial', motifBox: [600, 420, 820, 580], repeatCount: 20, stonesPerMotif: 13, center: [500, 500], confidence: 0.92 },
    ],
    stones: [
      { id: 'G001', label: 'Focal oval blue sapphire', role: 'center', cut: 'oval', box: [650, 460, 790, 540], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.95 },
    ],
    parts: [],
    warnings: [],
  });

  it('detects repeating-unit necklaces and extracts accurate sapphire halo collar DNA', () => {
    expect(shouldUseRepeatingUnitBuilder(sapphireCollar)).toBe(true);
    const dna = extractRepeatingJewelryDNA(sapphireCollar);
    expect(dna.category).toBe('necklace');
    expect(dna.layout).toBe('collar_halo');
    expect(dna.centerCut).toBe('oval');
    expect(dna.centerColorHex).toBe('#1248a8');
    expect(dna.hasHalo).toBe(true);
    expect(dna.unitCount).toBe(20);
    expect(dna.graduated).toBe(true);
  });

  it('builds a clean separated 3D collar necklace with metal baskets, links, clasp, and seated gemstones', () => {
    const dna = extractRepeatingJewelryDNA(sapphireCollar);
    const built = buildRepeatingJewelry3D(dna);
    expect(built.metalGroup.children.length).toBeGreaterThan(20);
    expect(built.gemGroup.children.length).toBeGreaterThan(100);
    expect(built.totalStoneCount).toBeGreaterThan(150);
    built.dispose();
  });
});
