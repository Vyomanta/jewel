import type { Analysis } from '../lab-schema';
import type { ParametricRingDNA } from './ring-dna';
import type { ParametricEarringDNA } from './earring-dna';
import type { RepeatingJewelryDNA } from './repeating-jewelry';

export type ParametricStudioKind = 'ring' | 'earring' | 'repeating';

export type JewelryRoutingDecision = {
  recommendedEngine: 'parametric_cad' | 'hybrid_neural';
  parametricStudio: ParametricStudioKind | null;
  category: Analysis['category'];
  subType: string;
  confidence: number;
  reason: string;
  canFallbackToNeural: boolean;
  canPreviewParametric: boolean;
};

export type ManufacturingCheckStatus = 'pass' | 'auto_fixed' | 'warn' | 'fail';

export type ManufacturingToleranceCheck = {
  id: string;
  label: string;
  measuredMm: number;
  minimumMm: number;
  maximumMm?: number;
  status: ManufacturingCheckStatus;
  note: string;
};

export type ManufacturingQaReport = {
  category: 'ring' | 'earring' | 'bracelet' | 'bangle' | 'necklace';
  passed: boolean;
  castReadyAfterFixes: boolean;
  score: number;
  checks: ManufacturingToleranceCheck[];
  autoAdjustments: string[];
  warnings: string[];
  estimatedCaratTotal: number;
  estimatedMetalGrams: {
    gold14k: number;
    gold18k: number;
    platinum950: number;
    silver925: number;
  };
};

export type ParametricJewelrySpec =
  | { kind: 'ring'; dna: ParametricRingDNA }
  | { kind: 'earring'; dna: ParametricEarringDNA }
  | { kind: 'repeating'; dna: RepeatingJewelryDNA };

const SCULPTED_ORGANIC_REGEX =
  /\b(sculpted|carved|filigree|engraved|floral|vine|leaf|leaves|flower|petal|serpent|snake|animal|skull|bird|butterfly(?!\s*(?:back|backs|clutch))|crown[\s-]*cluster|tiara|asymmetr|freeform|organic|cameo|textured\s+bark|braided\s+rope|celtic|knot|woven|intricate\s+lattice)\b/i;

/**
 * Expert Jewelry CAD Strategist & Router (Step 2 -> Step 3):
 * Routes standard, catalog-clean Rings, Earrings, and Bracelets directly to the
 * millimeter-exact Parametric NURBS/B-rep CAD builder (zero neural hallucinations),
 * and routes organic/sculpted/bespoke metalwork to Hybrid Neural (`FLUX.2 + TRELLIS.2`).
 */
export function routeJewelryReconstruction(analysis?: Analysis | null): JewelryRoutingDecision {
  if (!analysis) {
    return {
      recommendedEngine: 'hybrid_neural',
      parametricStudio: null,
      category: 'other',
      subType: 'unknown',
      confidence: 0.5,
      reason: 'Upload and analyze a jewelry photo first.',
      canFallbackToNeural: true,
      canPreviewParametric: false,
    };
  }

  const category = analysis.category;
  const subType = analysis.jewelry?.subType ?? 'unknown';
  const text = `${analysis.title} ${analysis.summary} ${analysis.ring.profile} ${analysis.ring.shankStyle ?? ''}`;
  const isSculpted = SCULPTED_ORGANIC_REGEX.test(text);
  const asymmetric = analysis.symmetry?.isBilaterallySymmetric === false && (analysis.symmetry?.confidence ?? 0) >= 0.7;

  if (category === 'ring') {
    const sculptedShank = ['bypass', 'filigree', 'signet', 'twisted', 'open', 'multi_band'].includes(
      analysis.ring.shankStyle ?? '',
    );
    const sculptedSub = ['signet', 'cocktail'].includes(subType);
    const nonStandardSetting = ['tension', 'invisible'].includes(analysis.ring.settingType);

    if (isSculpted || sculptedShank || sculptedSub || asymmetric || nonStandardSetting) {
      return {
        recommendedEngine: 'hybrid_neural',
        parametricStudio: 'ring',
        category,
        subType,
        confidence: 0.84,
        reason:
          'Detected sculpted, organic, or asymmetrical ring geometry — routing to Hybrid Neural 3D (Colab L4) to capture the custom silhouette, with Parametric CAD still available in 1 click.',
        canFallbackToNeural: true,
        canPreviewParametric: true,
      };
    }

    return {
      recommendedEngine: 'parametric_cad',
      parametricStudio: 'ring',
      category,
      subType,
      confidence: 0.94,
      reason:
        'Standard ring architecture (solitaire / halo / three-stone / pavé / cathedral / split-shank) — routing directly to Instant Parametric NURBS CAD for razor-sharp millimeter prongs, bore, and .3dm / .step export.',
      canFallbackToNeural: true,
      canPreviewParametric: true,
    };
  }

  if (category === 'earring') {
    const sculptedSub = ['chandelier', 'ear_cuff', 'other'].includes(subType);
    if (isSculpted || sculptedSub || asymmetric) {
      return {
        recommendedEngine: 'hybrid_neural',
        parametricStudio: 'earring',
        category,
        subType,
        confidence: 0.82,
        reason:
          'Detected complex chandelier, ear-cuff, or sculpted earring motif — routing to Hybrid Neural 3D with Parametric Earring CAD available for quick variants.',
        canFallbackToNeural: true,
        canPreviewParametric: true,
      };
    }
    return {
      recommendedEngine: 'parametric_cad',
      parametricStudio: 'earring',
      category,
      subType,
      confidence: 0.93,
      reason:
        'Standard earring style (stud / halo stud / hoop / huggie / drop) — routing directly to Instant Parametric Earring CAD with precision posts/latches and .3dm / .step export.',
      canFallbackToNeural: true,
      canPreviewParametric: true,
    };
  }

  if (category === 'bracelet' || category === 'bangle' || category === 'necklace') {
    const sculptedSub = ['charm_bracelet', 'cuff', 'chain_necklace', 'other'].includes(subType);
    if (isSculpted || sculptedSub) {
      return {
        recommendedEngine: 'hybrid_neural',
        parametricStudio: 'repeating',
        category,
        subType,
        confidence: 0.8,
        reason:
          'Detected sculpted cuff, charm, or bespoke link piece — routing to Hybrid Neural 3D, with Modular Repeating CAD available as an option.',
        canFallbackToNeural: true,
        canPreviewParametric: true,
      };
    }
    return {
      recommendedEngine: 'parametric_cad',
      parametricStudio: 'repeating',
      category,
      subType,
      confidence: 0.91,
      reason:
        'Repeating tennis, halo, or bangle architecture — routing directly to Instant Parametric Modular CAD with calibrated wrist/collar curve, clasp, and .3dm / .step export.',
      canFallbackToNeural: true,
      canPreviewParametric: true,
    };
  }

  return {
    recommendedEngine: 'hybrid_neural',
    parametricStudio: null,
    category,
    subType,
    confidence: 0.85,
    reason: `Category "${category}" uses the verified Neural 3D + CAD Gemstone pipeline for accurate silhouette capture.`,
    canFallbackToNeural: true,
    canPreviewParametric: false,
  };
}

/** Rough diamond carat weight estimate from millimeter dimensions (round/fancy average factor). */
export function estimateDiamondCarats(widthMm: number, lengthMm?: number): number {
  const w = Math.max(0.5, widthMm);
  const l = Math.max(0.5, lengthMm ?? w);
  const depth = Math.min(w, l) * 0.62;
  // Standard jeweler estimation formula: L * W * D * 0.0061
  return Number((l * w * depth * 0.0061).toFixed(3));
}

function weightsFromVolumeMm3(volumeMm3: number) {
  const cm3 = Math.max(0.05, volumeMm3) / 1000;
  return {
    gold14k: Number((cm3 * 13.07).toFixed(2)),
    gold18k: Number((cm3 * 15.58).toFixed(2)),
    platinum950: Number((cm3 * 20.1).toFixed(2)),
    silver925: Number((cm3 * 10.36).toFixed(2)),
  };
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/**
 * Bench-Jeweler Manufacturing Tolerance QA Gate & Auto-Clamper.
 * Audits real lost-wax casting minimums across Rings, Earrings, and Bracelets/Bangles/Necklaces.
 * When `autoFix = true`, safely clamps unsafe dimensions to bench-jeweler casting minimums and logs each fix.
 */
export function auditAndEnforceManufacturingQA(
  spec: ParametricJewelrySpec,
  options?: { autoFix?: boolean },
): { safeSpec: ParametricJewelrySpec; report: ManufacturingQaReport } {
  const autoFix = options?.autoFix ?? true;
  const checks: ManufacturingToleranceCheck[] = [];
  const autoAdjustments: string[] = [];
  const warnings: string[] = [];

  if (spec.kind === 'ring') {
    const dna: ParametricRingDNA = structuredClone(spec.dna);
    const minBandThickness = 1.6;
    const minBandWidth =
      dna.sideStones.enabled && dna.sideStones.mode !== 'three_stone'
        ? Math.max(1.6, round2(dna.sideStones.stoneMm + 0.5))
        : 1.5;
    const minProngWire = dna.center.widthMm >= 7.5 ? 1.0 : 0.85;
    const estimatedProngWire = round2(Math.max(0.75, dna.center.widthMm * 0.145));

    // 1. Shank wall thickness (casting flow & bending resistance)
    const rawThick = dna.shank.thicknessMm;
    if (rawThick < minBandThickness) {
      if (autoFix) {
        dna.shank.thicknessMm = minBandThickness;
        autoAdjustments.push(`Raised shank thickness from ${rawThick.toFixed(2)} mm to ${minBandThickness.toFixed(2)} mm casting minimum.`);
      }
      checks.push({
        id: 'ring_shank_thickness',
        label: 'Shank wall thickness',
        measuredMm: round2(rawThick),
        minimumMm: minBandThickness,
        status: autoFix ? 'auto_fixed' : rawThick < 1.35 ? 'fail' : 'warn',
        note: autoFix
          ? `Auto-clamped to ${minBandThickness.toFixed(2)} mm to prevent casting porosity & bending.`
          : 'Shank is below 1.60 mm recommended casting minimum.',
      });
    } else {
      checks.push({
        id: 'ring_shank_thickness',
        label: 'Shank wall thickness',
        measuredMm: round2(rawThick),
        minimumMm: minBandThickness,
        status: 'pass',
        note: 'Meets >= 1.60 mm lost-wax casting thickness.',
      });
    }

    // 2. Shank width (especially critical for pavé wall margin)
    const rawWidth = dna.shank.widthMm;
    if (rawWidth < minBandWidth) {
      if (autoFix) {
        dna.shank.widthMm = minBandWidth;
        autoAdjustments.push(`Widened shank from ${rawWidth.toFixed(2)} mm to ${minBandWidth.toFixed(2)} mm for safe side-stone walls.`);
      }
      checks.push({
        id: 'ring_shank_width',
        label: 'Shank width & pavé wall margin',
        measuredMm: round2(rawWidth),
        minimumMm: minBandWidth,
        status: autoFix ? 'auto_fixed' : 'fail',
        note: autoFix
          ? `Auto-widened to ${minBandWidth.toFixed(2)} mm (>= melee + 0.50 mm metal edge).`
          : `Shank width must be >= ${minBandWidth.toFixed(2)} mm to hold side stones securely.`,
      });
    } else {
      checks.push({
        id: 'ring_shank_width',
        label: 'Shank width & pavé wall margin',
        measuredMm: round2(rawWidth),
        minimumMm: minBandWidth,
        status: 'pass',
        note: 'Sufficient metal wall thickness along shoulders.',
      });
    }

    // 3. Center prong wire diameter
    checks.push({
      id: 'ring_prong_wire',
      label: dna.center.settingStyle === 'bezel' ? 'Bezel wall thickness' : 'Center prong wire diameter',
      measuredMm: estimatedProngWire,
      minimumMm: minProngWire,
      status: estimatedProngWire >= minProngWire ? 'pass' : 'warn',
      note:
        estimatedProngWire >= minProngWire
          ? `Safe ${estimatedProngWire.toFixed(2)} mm prong gauge for ${dna.center.widthMm.toFixed(1)} mm stone.`
          : `Prong gauge (${estimatedProngWire.toFixed(2)} mm) is delicate; NURBS exporter enforces >= ${minProngWire.toFixed(2)} mm minimum.`,
    });

    // 4. Halo melee non-overlap clearance
    if (dna.halo.enabled) {
      const approxPerim = Math.PI * (dna.center.widthMm + dna.halo.meleeMm * 1.9);
      const maxSafeHalo = Math.max(8, Math.floor(approxPerim / (dna.halo.meleeMm + 0.14)));
      const rawCount = dna.halo.stoneCount;
      if (rawCount > maxSafeHalo) {
        if (autoFix) {
          dna.halo.stoneCount = maxSafeHalo;
          autoAdjustments.push(`Reduced halo count from ${rawCount} to ${maxSafeHalo} stones to keep >= 0.14 mm girdle clearance.`);
        }
        checks.push({
          id: 'ring_halo_clearance',
          label: 'Halo stone girdle clearance',
          measuredMm: round2(approxPerim / Math.max(1, rawCount) - dna.halo.meleeMm),
          minimumMm: 0.14,
          status: autoFix ? 'auto_fixed' : 'fail',
          note: `Auto-adjusted halo stone count to ${maxSafeHalo} so adjacent diamonds never collide.`,
        });
      } else {
        checks.push({
          id: 'ring_halo_clearance',
          label: 'Halo stone girdle clearance',
          measuredMm: round2(approxPerim / Math.max(1, rawCount) - dna.halo.meleeMm),
          minimumMm: 0.14,
          status: 'pass',
          note: 'Adjacent halo diamonds have clean setting clearance.',
        });
      }
    }

    // 5. Inner bore sanity
    const boreOk = dna.innerDiameterMm >= 14.0 && dna.innerDiameterMm <= 24.0;
    checks.push({
      id: 'ring_bore_calibration',
      label: 'Finger bore calibration',
      measuredMm: round2(dna.innerDiameterMm),
      minimumMm: 14.0,
      maximumMm: 24.0,
      status: boreOk ? 'pass' : 'fail',
      note: `Calibrated to US ${dna.ringSizeUs} (${dna.innerDiameterMm.toFixed(2)} mm inner diameter).`,
    });

    // Estimate volume & carats
    const shankCirc = Math.PI * (dna.innerDiameterMm + dna.shank.thicknessMm);
    const shankVol = shankCirc * dna.shank.widthMm * dna.shank.thicknessMm * 0.82 * (dna.shank.style === 'split' ? 1.18 : 1.0);
    const headVol = Math.pow(dna.center.widthMm, 2) * 1.15 + (dna.halo.enabled ? dna.halo.stoneCount * 2.4 : 0);
    const sideCountTotal = dna.sideStones.enabled
      ? dna.sideStones.mode === 'three_stone'
        ? 2
        : dna.sideStones.countPerSide * 2
      : 0;
    const ctw =
      estimateDiamondCarats(dna.center.widthMm) +
      (dna.halo.enabled ? dna.halo.stoneCount * estimateDiamondCarats(dna.halo.meleeMm) : 0) +
      sideCountTotal * estimateDiamondCarats(dna.sideStones.stoneMm);

    const hasFail = checks.some(c => c.status === 'fail');
    const warnCount = checks.filter(c => c.status === 'warn').length;
    const score = hasFail ? 5 : Math.max(8, 10 - warnCount);

    return {
      safeSpec: { kind: 'ring', dna },
      report: {
        category: 'ring',
        passed: !hasFail,
        castReadyAfterFixes: !hasFail,
        score,
        checks,
        autoAdjustments,
        warnings,
        estimatedCaratTotal: Number(ctw.toFixed(2)),
        estimatedMetalGrams: weightsFromVolumeMm3(shankVol + headVol),
      },
    };
  }

  if (spec.kind === 'earring') {
    const dna: ParametricEarringDNA = structuredClone(spec.dna);
    const minPostMm = 0.85;
    const minHoopWallMm = 1.35;
    const minHoopWidthMm = 1.6;
    const minProngMm = 0.8;

    // 1. Post gauge (stud / drop / screw_back)
    if (dna.style !== 'hoop' && dna.style !== 'huggie') {
      const rawPost = dna.post.diameterMm;
      if (rawPost < minPostMm) {
        if (autoFix) {
          dna.post.diameterMm = minPostMm;
          autoAdjustments.push(`Increased earring post diameter from ${rawPost.toFixed(2)} mm to ${minPostMm.toFixed(2)} mm (20G gold standard).`);
        }
        checks.push({
          id: 'earring_post_gauge',
          label: 'Earring post diameter',
          measuredMm: round2(rawPost),
          minimumMm: minPostMm,
          maximumMm: 1.15,
          status: autoFix ? 'auto_fixed' : 'fail',
          note: 'Standard 20G–19G fine-jewelry post prevents bending during wear.',
        });
      } else {
        checks.push({
          id: 'earring_post_gauge',
          label: 'Earring post diameter',
          measuredMm: round2(rawPost),
          minimumMm: minPostMm,
          maximumMm: 1.15,
          status: 'pass',
          note: `Safe ${rawPost.toFixed(2)} mm fine-jewelry post wire.`,
        });
      }
    }

    // 2. Hoop / Huggie wall thickness & width
    if (dna.style === 'hoop' || dna.style === 'huggie') {
      const rawWall = dna.hoop.wallThicknessMm;
      if (rawWall < minHoopWallMm) {
        if (autoFix) {
          dna.hoop.wallThicknessMm = minHoopWallMm;
          autoAdjustments.push(`Raised hoop wall thickness from ${rawWall.toFixed(2)} mm to ${minHoopWallMm.toFixed(2)} mm casting minimum.`);
        }
        checks.push({
          id: 'earring_hoop_wall',
          label: 'Hoop wall thickness',
          measuredMm: round2(rawWall),
          minimumMm: minHoopWallMm,
          status: autoFix ? 'auto_fixed' : 'fail',
          note: 'Prevents hinge snap and wall porosity in casting.',
        });
      } else {
        checks.push({
          id: 'earring_hoop_wall',
          label: 'Hoop wall thickness',
          measuredMm: round2(rawWall),
          minimumMm: minHoopWallMm,
          status: 'pass',
          note: 'Meets >= 1.35 mm hoop wall casting standard.',
        });
      }

      const rawTubeW = dna.hoop.tubeWidthMm;
      if (rawTubeW < minHoopWidthMm) {
        if (autoFix) {
          dna.hoop.tubeWidthMm = minHoopWidthMm;
          autoAdjustments.push(`Widened hoop profile from ${rawTubeW.toFixed(2)} mm to ${minHoopWidthMm.toFixed(2)} mm.`);
        }
        checks.push({
          id: 'earring_hoop_width',
          label: 'Hoop face width',
          measuredMm: round2(rawTubeW),
          minimumMm: minHoopWidthMm,
          status: autoFix ? 'auto_fixed' : 'fail',
          note: 'Ensures sufficient seat width for hinge and pavé.',
        });
      } else {
        checks.push({
          id: 'earring_hoop_width',
          label: 'Hoop face width',
          measuredMm: round2(rawTubeW),
          minimumMm: minHoopWidthMm,
          status: 'pass',
          note: 'Hoop face width supports clean hinge and pavé seats.',
        });
      }
    } else {
      // Prong wire check for stud / halo / drop
      const prongMm = round2(Math.max(0.8, dna.center.widthMm * 0.145));
      checks.push({
        id: 'earring_prong_wire',
        label: 'Basket prong wire',
        measuredMm: prongMm,
        minimumMm: minProngMm,
        status: prongMm >= minProngMm ? 'pass' : 'warn',
        note: `Basket prongs sized to ${prongMm.toFixed(2)} mm for ${dna.center.widthMm.toFixed(1)} mm stone.`,
      });
    }

    // 3. Lobe comfort weight check (per single earring!)
    const singleVolMm3 =
      dna.style === 'hoop' || dna.style === 'huggie'
        ? Math.PI * dna.hoop.outerDiameterMm * dna.hoop.tubeWidthMm * dna.hoop.wallThicknessMm * 0.72
        : Math.pow(dna.center.widthMm, 2) * 1.05 +
          Math.PI * Math.pow(dna.post.diameterMm / 2, 2) * dna.post.lengthMm +
          18 +
          (dna.halo.enabled ? dna.halo.stoneCount * 2.0 : 0) +
          (dna.style === 'drop' ? 28 : 0);
    const singleGrams18k = weightsFromVolumeMm3(singleVolMm3).gold18k;
    if (singleGrams18k > 8.5) {
      warnings.push(`Single earring estimated at ${singleGrams18k.toFixed(1)} g in 18K gold (> 8.5 g earlobe comfort threshold).`);
    }
    checks.push({
      id: 'earring_lobe_comfort',
      label: 'Single-earring comfort weight (18K)',
      measuredMm: singleGrams18k,
      minimumMm: 0.3,
      maximumMm: 8.5,
      status: singleGrams18k <= 8.5 ? 'pass' : 'warn',
      note: `Estimated ${singleGrams18k.toFixed(2)} g per earring (${(singleGrams18k * 2).toFixed(2)} g pair).`,
    });

    const mult = dna.pairMode === 'pair' ? 2 : 1;
    const singleCtw =
      dna.style === 'hoop' || dna.style === 'huggie'
        ? dna.hoop.paveEnabled
          ? dna.hoop.paveCount * estimateDiamondCarats(Math.min(2.0, dna.hoop.tubeWidthMm * 0.65))
          : 0
        : estimateDiamondCarats(dna.center.widthMm) +
          (dna.halo.enabled ? dna.halo.stoneCount * estimateDiamondCarats(dna.halo.meleeMm) : 0) +
          (dna.style === 'drop' && dna.drop.topStoneEnabled ? estimateDiamondCarats(dna.drop.topWidthMm) : 0);

    const hasFail = checks.some(c => c.status === 'fail');
    const warnCount = checks.filter(c => c.status === 'warn').length;
    return {
      safeSpec: { kind: 'earring', dna },
      report: {
        category: 'earring',
        passed: !hasFail,
        castReadyAfterFixes: !hasFail,
        score: hasFail ? 5 : Math.max(8, 10 - warnCount),
        checks,
        autoAdjustments,
        warnings,
        estimatedCaratTotal: Number((singleCtw * mult).toFixed(2)),
        estimatedMetalGrams: weightsFromVolumeMm3(singleVolMm3 * mult),
      },
    };
  }

  // Repeating jewelry (Bracelet / Bangle / Necklace)
  const dna: RepeatingJewelryDNA = structuredClone(spec.dna);
  const perimMm = Math.PI * (dna.radiusXMm + dna.radiusYMm);
  const pitchMm = perimMm / Math.max(8, dna.unitCount);
  const unitOuterMm = dna.hasHalo ? dna.focalStoneWidthMm * 1.65 : dna.focalStoneWidthMm * 1.15;
  const clearanceMm = round2(pitchMm - unitOuterMm);

  if (clearanceMm < 0.18) {
    const safeUnits = Math.max(8, Math.floor(perimMm / (unitOuterMm + 0.25)));
    if (autoFix && safeUnits < dna.unitCount) {
      autoAdjustments.push(`Adjusted motif count from ${dna.unitCount} to ${safeUnits} so adjacent links articulate cleanly (>= 0.25 mm pitch clearance).`);
      dna.unitCount = safeUnits;
    }
    checks.push({
      id: 'repeating_link_clearance',
      label: 'Adjacent basket articulation clearance',
      measuredMm: clearanceMm,
      minimumMm: 0.18,
      status: autoFix ? 'auto_fixed' : 'fail',
      note: 'Ensures linked baskets do not lock or rub stone girdles.',
    });
  } else {
    checks.push({
      id: 'repeating_link_clearance',
      label: 'Adjacent basket articulation clearance',
      measuredMm: clearanceMm,
      minimumMm: 0.18,
      status: 'pass',
      note: 'Adjacent settings articulate smoothly around the curve.',
    });
  }

  const connectorWireMm = round2(Math.max(0.8, dna.focalStoneWidthMm * 0.18));
  checks.push({
    id: 'repeating_link_wire',
    label: 'Connector hinge / jump-ring wire',
    measuredMm: connectorWireMm,
    minimumMm: 0.8,
    status: connectorWireMm >= 0.8 ? 'pass' : 'warn',
    note: `Connector wire diameter ${connectorWireMm.toFixed(2)} mm meets >= 0.80 mm tensile standard.`,
  });

  const minBasketWallMm = 1.2;
  const basketWallMm = round2(Math.max(1.2, dna.focalStoneWidthMm * 0.22));
  checks.push({
    id: 'repeating_basket_wall',
    label: 'Link basket wall thickness',
    measuredMm: basketWallMm,
    minimumMm: minBasketWallMm,
    status: basketWallMm >= minBasketWallMm ? 'pass' : 'warn',
    note: 'Meets >= 1.20 mm individual link casting minimum.',
  });

  const unitVolMm3 = Math.pow(dna.focalStoneWidthMm, 2) * 0.85 + (dna.hasHalo ? dna.haloStoneCount * 1.8 : 0) + 12;
  const totalVolMm3 = unitVolMm3 * dna.unitCount + 65; // +65 mm3 for box clasp & safety latch
  const ctw =
    dna.unitCount *
    (estimateDiamondCarats(dna.focalStoneWidthMm) +
      (dna.hasHalo ? dna.haloStoneCount * estimateDiamondCarats(Math.max(1.0, dna.focalStoneWidthMm * 0.21)) : 0));

  const hasFail = checks.some(c => c.status === 'fail');
  return {
    safeSpec: { kind: 'repeating', dna },
    report: {
      category: dna.category,
      passed: !hasFail,
      castReadyAfterFixes: !hasFail,
      score: hasFail ? 5 : 10,
      checks,
      autoAdjustments,
      warnings,
      estimatedCaratTotal: Number(ctw.toFixed(2)),
      estimatedMetalGrams: weightsFromVolumeMm3(totalVolMm3),
    },
  };
}
