import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { AnalysisSchema } from '../lab-schema';
import {
  auditAndEnforceManufacturingQA,
  routeJewelryReconstruction,
} from './jewelry-expert';
import { extractRingDNAFromAnalysis } from './ring-dna';
import { buildParametricRing } from './ring-builder';
import { extractEarringDNAFromAnalysis } from './earring-dna';
import { buildParametricEarring } from './earring-builder';
import { extractRepeatingJewelryDNA } from './repeating-jewelry';
import { exportParametricNurbsCadPackage } from './nurbs-cad-exporter';

const baseRingAnalysis = (overrides?: Partial<ReturnType<typeof AnalysisSchema.parse>>) =>
  AnalysisSchema.parse({
    category: 'ring',
    jewelry: { subType: 'halo' },
    title: 'Rose Gold Oval Halo Pavé Ring',
    summary: 'An 18K rose gold oval diamond halo ring with shoulder pavé and cathedral shank.',
    quality: { suitable: true, reasons: [] },
    symmetry: { isBilaterallySymmetric: true, confidence: 0.95, occludedSide: 'none', reason: 'Symmetric' },
    ring: {
      bandWidthMm: 2.1,
      bandThicknessMm: 1.8,
      profile: 'comfort-fit',
      shankStyle: 'cathedral',
      settingType: 'prong',
      prongCount: 4,
    },
    stones: [
      { id: 'G001', label: 'Center oval', role: 'center', cut: 'oval', box: [250, 350, 600, 650], contour: [], dimensionsMm: { length: 8.2, width: 6.2, depth: 3.8 }, confidence: 0.96 },
      { id: 'G002', label: 'Halo melee', role: 'halo', cut: 'round', box: [220, 320, 270, 370], contour: [], dimensionsMm: { length: 1.3, width: 1.3, depth: 0.8 }, confidence: 0.9 },
    ],
    parts: [],
    warnings: [],
    ...overrides,
  });

describe('Expert Jewelry Router, Manufacturing QA Gate, Earring Studio & Native NURBS .3dm/.step Exporter', () => {
  it('routes standard rings, earrings, and bracelets to instant Parametric NURBS CAD and sculpted pieces to Hybrid Neural', () => {
    const haloRing = routeJewelryReconstruction(baseRingAnalysis());
    expect(haloRing.recommendedEngine).toBe('parametric_cad');
    expect(haloRing.parametricStudio).toBe('ring');

    const sculptedRing = routeJewelryReconstruction(
      baseRingAnalysis({
        title: 'Asymmetrical Salt and Pepper Crown Cluster Ring',
        summary: 'Organic sculpted tiara cluster ring with asymmetrical prongs.',
        symmetry: { isBilaterallySymmetric: false, confidence: 0.92, occludedSide: 'none', reason: 'Asymmetric crown' },
      }),
    );
    expect(sculptedRing.recommendedEngine).toBe('hybrid_neural');

    const studEarring = routeJewelryReconstruction(
      baseRingAnalysis({
        category: 'earring',
        jewelry: { subType: 'stud', hasPairedItem: true },
        title: 'Round Diamond Solitaire Stud Earrings',
        summary: 'Classic 4-prong white gold stud earrings with butterfly backs.',
      }),
    );
    expect(studEarring.recommendedEngine).toBe('parametric_cad');
    expect(studEarring.parametricStudio).toBe('earring');

    const tennisBracelet = routeJewelryReconstruction(
      baseRingAnalysis({
        category: 'bracelet',
        jewelry: { subType: 'tennis' },
        title: '18K White Gold Diamond Tennis Bracelet',
        summary: 'Continuous round diamond tennis bracelet with box clasp.',
      }),
    );
    expect(tennisBracelet.recommendedEngine).toBe('parametric_cad');
    expect(tennisBracelet.parametricStudio).toBe('repeating');
  });

  it('auto-clamps unsafe ring, earring, and bracelet tolerances in the Bench-Jeweler Manufacturing QA Gate', () => {
    const thinRing = extractRingDNAFromAnalysis(baseRingAnalysis(), 7, '18K Rose Gold');
    thinRing.shank.thicknessMm = 1.1;
    thinRing.shank.widthMm = 1.25;
    thinRing.sideStones.enabled = true;
    thinRing.sideStones.stoneMm = 1.6;

    const strictFail = auditAndEnforceManufacturingQA({ kind: 'ring', dna: thinRing }, { autoFix: false });
    expect(strictFail.report.passed).toBe(false);

    const fixedRing = auditAndEnforceManufacturingQA({ kind: 'ring', dna: thinRing }, { autoFix: true });
    expect(fixedRing.report.passed).toBe(true);
    expect(fixedRing.safeSpec.kind).toBe('ring');
    if (fixedRing.safeSpec.kind === 'ring') {
      expect(fixedRing.safeSpec.dna.shank.thicknessMm).toBeGreaterThanOrEqual(1.6);
      expect(fixedRing.safeSpec.dna.shank.widthMm).toBeGreaterThanOrEqual(2.1);
    }
    expect(fixedRing.report.autoAdjustments.length).toBeGreaterThanOrEqual(2);

    const thinEarring = extractEarringDNAFromAnalysis(
      baseRingAnalysis({ category: 'earring', jewelry: { subType: 'huggie' }, title: 'Pavé Huggie Hoops', summary: 'Diamond huggie hoop earrings' }),
    );
    thinEarring.hoop.wallThicknessMm = 0.9;
    thinEarring.hoop.tubeWidthMm = 1.2;
    const fixedEarring = auditAndEnforceManufacturingQA({ kind: 'earring', dna: thinEarring }, { autoFix: true });
    expect(fixedEarring.report.passed).toBe(true);
    if (fixedEarring.safeSpec.kind === 'earring') {
      expect(fixedEarring.safeSpec.dna.hoop.wallThicknessMm).toBeGreaterThanOrEqual(1.35);
      expect(fixedEarring.safeSpec.dna.hoop.tubeWidthMm).toBeGreaterThanOrEqual(1.6);
    }
  });

  it('detects and builds true Three-Stone Rings with flanking baskets', () => {
    const threeStoneAnalysis = baseRingAnalysis({
      jewelry: { subType: 'three_stone' },
      title: '18K Yellow Gold Three-Stone Pear Side Diamond Ring',
      summary: 'Three-stone solitaire with a round center and two pear-cut flanking shoulder diamonds.',
      stones: [
        { id: 'G001', label: 'Center round', role: 'center', cut: 'round', box: [300, 400, 600, 600], contour: [], dimensionsMm: { length: 6.5, width: 6.5, depth: 4.0 }, confidence: 0.98 },
        { id: 'G002', label: 'Left pear', role: 'shoulder', cut: 'pear', box: [380, 260, 560, 390], contour: [], dimensionsMm: { length: 5.0, width: 3.6, depth: 2.3 }, confidence: 0.93 },
        { id: 'G003', label: 'Right pear', role: 'shoulder', cut: 'pear', box: [380, 610, 560, 740], contour: [], dimensionsMm: { length: 5.0, width: 3.6, depth: 2.3 }, confidence: 0.93 },
      ],
    });
    const dna = extractRingDNAFromAnalysis(threeStoneAnalysis, 7, '18K Yellow Gold');
    expect(dna.sideStones.enabled).toBe(true);
    expect(dna.sideStones.mode).toBe('three_stone');
    expect(dna.sideStones.cut).toBe('pear');

    const built = buildParametricRing(dna);
    expect(built.stats.totalStones).toBe(3);
    expect(built.placedStonesMm.map(s => s.id)).toEqual(['C_01', 'S_L01', 'S_R01']);
  });

  it('builds Stud, Halo Stud, Huggie Hoop, and Drop Earrings cleanly in exact millimeters', () => {
    for (const style of ['stud', 'halo_stud', 'huggie', 'drop'] as const) {
      const dna = extractEarringDNAFromAnalysis(
        baseRingAnalysis({ category: 'earring', jewelry: { subType: style === 'halo_stud' ? 'stud' : style, hasPairedItem: true }, title: `${style} diamond earrings`, summary: `${style} earrings with white gold` }),
      );
      dna.style = style;
      if (style === 'halo_stud') dna.halo.enabled = true;
      if (style === 'huggie') dna.hoop.paveEnabled = true;
      const built = buildParametricEarring(dna);
      expect(built.stats.earringCount).toBe(2);
      expect(built.stats.totalStones).toBeGreaterThanOrEqual(2);
      expect(built.stats.boundingBoxMm.x).toBeGreaterThan(10);
      built.dispose();
    }
  });

  it('exports round-trip verified native Rhino NURBS .3dm + ISO 10303-21 AP214 .step + .stl + ZIP for Ring', async () => {
    const ringDna = extractRingDNAFromAnalysis(baseRingAnalysis(), 7, '18K Rose Gold');
    const ringPkg = await exportParametricNurbsCadPackage({ spec: { kind: 'ring', dna: ringDna }, targetMetal: '18K Rose Gold' });
    expect((ringPkg.cadReport.roundTrip3dm as { verified: boolean; brepCount: number }).verified).toBe(true);
    expect((ringPkg.cadReport.roundTrip3dm as { brepCount: number }).brepCount).toBeGreaterThanOrEqual(5);
    expect((ringPkg.cadReport.estimatedWeightsGrams as { gold18k: number }).gold18k).toBeGreaterThanOrEqual(2.0);
    const ringStepText = new TextDecoder().decode(ringPkg.masterStepBytes);
    expect(ringStepText).toContain('ISO-10303-21;');
    expect(ringStepText).toContain('SI_UNIT(.MILLI.,.METRE.)');
    expect(ringStepText).toContain('FACETED_BREP(');
    expect(ringStepText).toContain('END-ISO-10303-21;');
    const ringZipFiles = Object.keys(unzipSync(ringPkg.zipBytes));
    expect(ringZipFiles).toEqual(
      expect.arrayContaining(['ring_parametric_master.3dm', 'ring_parametric_master.step', 'ring_parametric_reference.stl', 'vendor_spec.json']),
    );
  }, 15000);

  it('exports round-trip verified native Rhino NURBS .3dm + ISO 10303-21 AP214 .step for Earring Pair', async () => {
    const earringDna = extractEarringDNAFromAnalysis(
      baseRingAnalysis({ category: 'earring', jewelry: { subType: 'stud', hasPairedItem: true }, title: 'Halo Diamond Stud Earrings', summary: 'White gold halo studs' }),
    );
    earringDna.style = 'halo_stud';
    earringDna.halo.enabled = true;
    const earPkg = await exportParametricNurbsCadPackage({ spec: { kind: 'earring', dna: earringDna } });
    expect((earPkg.cadReport.roundTrip3dm as { verified: boolean }).verified).toBe(true);
    expect((earPkg.cadReport.roundTrip3dm as { brepCount: number }).brepCount).toBeGreaterThanOrEqual(8);
    expect(new TextDecoder().decode(earPkg.masterStepBytes)).toContain('FACETED_BREP(');
  }, 15000);

  it('exports round-trip verified native Rhino NURBS .3dm + ISO 10303-21 AP214 .step for Tennis Bracelet', async () => {
    const braceletDna = extractRepeatingJewelryDNA(
      baseRingAnalysis({ category: 'bracelet', jewelry: { subType: 'tennis' }, title: 'Diamond Tennis Bracelet', summary: '18K white gold tennis bracelet' }),
    );
    braceletDna.unitCount = 16;
    const bracPkg = await exportParametricNurbsCadPackage({ spec: { kind: 'repeating', dna: braceletDna } });
    expect((bracPkg.cadReport.roundTrip3dm as { verified: boolean }).verified).toBe(true);
    expect((bracPkg.cadReport.roundTrip3dm as { brepCount: number }).brepCount).toBeGreaterThanOrEqual(10);
    expect(new TextDecoder().decode(bracPkg.masterStepBytes)).toContain('SI_UNIT(.MILLI.,.METRE.)');
  }, 15000);
});
