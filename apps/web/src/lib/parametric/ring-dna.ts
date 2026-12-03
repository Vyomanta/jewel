import type { Analysis, Stone } from '../lab-schema';
import type { CustomizableCut } from '../reconstruction/adaptive-head';
import { CUSTOMIZABLE_MAIN_CUTS } from '../reconstruction/adaptive-head';
import { DEFAULT_RING_SIZE_US, ringSizeToMm } from '../reconstruction/ring-calibration';

export const SIDE_STONE_CUTS = [
  'round',
  'princess',
  'baguette',
  'marquise',
  'pear',
  'oval',
] as const;

export type SideStoneCut = (typeof SIDE_STONE_CUTS)[number];
export type ParametricShankStyle = 'straight' | 'tapered' | 'cathedral' | 'split';

export type ParametricRingDNA = {
  /** Clearly distinguishes parametric modular CAD synthesis from neural mesh reconstruction. */
  provenance: 'parametric_modular_from_vision';
  ringSizeUs: number;
  innerDiameterMm: number;
  center: {
    cut: CustomizableCut;
    widthMm: number;
    settingStyle: 'prong' | 'bezel';
    prongCount: 4 | 6;
    color: string;
  };
  halo: {
    enabled: boolean;
    stoneCut: SideStoneCut;
    stoneCount: number;
    meleeMm: number;
    color: string;
  };
  shank: {
    style: ParametricShankStyle;
    widthMm: number;
    thicknessMm: number;
  };
  sideStones: {
    enabled: boolean;
    mode?: 'pave' | 'three_stone';
    cut: SideStoneCut;
    countPerSide: number;
    stoneMm: number;
    color: string;
  };
  metal: {
    shankHex: string;
    headHex: string;
    haloHex: string;
  };
  stoneColorOverrides: Record<string, string>;
};

export const METAL_SWATCHES = [
  { label: '18K Rose Gold', hex: '#dfa08d' },
  { label: '18K Yellow Gold', hex: '#e6be6a' },
  { label: '18K White Gold / Pt950', hex: '#eceff3' },
] as const;

export function metalLabelToHex(label: string): string {
  const s = label.toLowerCase();
  if (/rose|pink/.test(s)) return '#dfa08d';
  if (/yellow/.test(s)) return '#e6be6a';
  return '#eceff3';
}

function normalizeMainCut(cut?: Stone['cut']): CustomizableCut {
  if (cut && (CUSTOMIZABLE_MAIN_CUTS as readonly string[]).includes(cut)) {
    return cut as CustomizableCut;
  }
  return 'round';
}

function normalizeSideCut(cut?: Stone['cut']): SideStoneCut {
  if (cut && (SIDE_STONE_CUTS as readonly string[]).includes(cut)) {
    return cut as SideStoneCut;
  }
  return 'round';
}

function guessColorHex(text: string): string {
  const t = text.toLowerCase();
  if (/yellow\s*(sapphire|diamond)|canary|citrine/.test(t)) return '#ffe66d';
  if (/pink\s*(sapphire|diamond)|morganite/.test(t)) return '#f9c6d4';
  if (/emerald|green/.test(t)) return '#3bc982';
  if (/ruby|red/.test(t)) return '#e83d5d';
  if (/blue\s*sapphire|aquamarine|topaz/.test(t)) return '#4f9eff';
  if (/amethyst|purple/.test(t)) return '#a86bf5';
  return '#f4fbff';
}

/**
 * Convert a Vision `Analysis` into a live-editable, millimeter-accurate `ParametricRingDNA`
 * so center cut, halo contour, prongs, side stone shapes, and colors all morph cleanly in 3D.
 */
export function extractRingDNAFromAnalysis(
  analysis?: Analysis | null,
  ringSizeUs = DEFAULT_RING_SIZE_US,
  targetMetal = '18K White Gold',
  photoMetalHex?: string | null,
): ParametricRingDNA {
  const innerDiameterMm = ringSizeToMm(ringSizeUs);
  const fullText = `${analysis?.title ?? ''} ${analysis?.summary ?? ''} ${analysis?.ring?.profile ?? ''}`;
  const lower = fullText.toLowerCase();

  // Metal colors (supports two-tone detection + sampled photo metal hex!)
  const defaultHex = photoMetalHex && /^#[0-9a-f]{6}$/i.test(photoMetalHex) ? photoMetalHex : metalLabelToHex(targetMetal);
  let shankHex = defaultHex;
  let headHex = defaultHex;
  let haloHex = defaultHex;
  if (/two[\s-]*tone|bi[\s-]*color/.test(lower)) {
    shankHex = /white\s*gold|platinum/.test(lower) ? '#eceff3' : defaultHex;
    const accentMetal = /rose\s*gold/.test(lower) ? '#dfa08d' : /yellow\s*gold/.test(lower) ? '#e6be6a' : '#dfa08d';
    headHex = accentMetal;
    haloHex = accentMetal;
  } else if (/rose[\s-]*gold|pink[\s-]*gold/.test(lower)) {
    shankHex = headHex = haloHex = '#dfa08d';
  } else if (/yellow[\s-]*gold/.test(lower)) {
    shankHex = headHex = haloHex = '#e6be6a';
  } else if (/white[\s-]*gold|platinum/.test(lower)) {
    shankHex = headHex = haloHex = '#eceff3';
  }

  const stones = analysis?.stones ?? [];
  const centerStone = stones.find(s => s.role === 'center') ?? stones[0];
  const centerCut = normalizeMainCut(centerStone?.cut);
  const measuredCenterW = centerStone?.dimensionsMm?.width ?? centerStone?.dimensionsMm?.length ?? null;
  const centerWidthMm = measuredCenterW && measuredCenterW >= 3.2 && measuredCenterW <= 12.5
    ? Number(measuredCenterW.toFixed(1))
    : 6.5;

  const settingType = analysis?.ring?.settingType ?? 'prong';
  const settingStyle: 'prong' | 'bezel' = settingType === 'bezel' || settingType === 'half_bezel' ? 'bezel' : 'prong';
  const prongCount: 4 | 6 = analysis?.ring?.prongCount === 6 || /6[\s-]*prong|six[\s-]*prong/.test(lower) ? 6 : 4;

  // Halo detection from stones + zones + patterns
  const haloStones = stones.filter(s => s.role === 'halo');
  const haloZone = (analysis?.stoneZones ?? []).find(z => z.zoneType === 'halo');
  const haloPattern = (analysis?.patterns ?? []).find(p => p.type === 'halo_ring');
  const hasHalo =
    haloStones.length > 0 ||
    Boolean(haloZone) ||
    Boolean(haloPattern) ||
    (/\bhalo\b/.test(lower) && !/hidden\s*halo/.test(lower));
  const rawHaloCount = Math.max(haloStones.length, haloZone?.estimatedCount ?? 0, haloPattern?.repeatCount ?? 0);
  const haloCount = hasHalo ? Math.min(32, Math.max(12, rawHaloCount || 20)) : 20;

  // Three-Stone vs. Shoulder Pavé detection
  const shoulderFlankStones = stones.filter(s => (s.role === 'shoulder' || s.role === 'accent') && s.id !== centerStone?.id);
  const paveStones = stones.filter(s => s.role === 'pave' || s.role === 'shoulder');
  const paveZones = (analysis?.stoneZones ?? []).filter(z => z.zoneType === 'pave_row' || z.zoneType === 'channel');
  const maxZonePave = paveZones.reduce((m, z) => Math.max(m, z.estimatedCount), 0);

  const isThreeStone =
    analysis?.jewelry?.subType === 'three_stone' ||
    /\b(three[\s-]*stone|3[\s-]*stone|trilogy)\b/.test(lower) ||
    (!hasHalo && paveZones.length === 0 && shoulderFlankStones.length === 2 && stones.length <= 4);

  const hasSideStones =
    isThreeStone || paveStones.length > 0 || paveZones.length > 0 || /pav[eé]|channel|shoulder\s*diamond/.test(lower);
  const sideMode: 'pave' | 'three_stone' = isThreeStone ? 'three_stone' : 'pave';
  const countPerSide = isThreeStone
    ? 1
    : hasSideStones
      ? Math.min(14, Math.max(4, maxZonePave || Math.ceil(paveStones.length / 2) || 8))
      : 8;
  const measuredSideMm = shoulderFlankStones[0]?.dimensionsMm?.width ?? paveStones[0]?.dimensionsMm?.width ?? null;
  const sideStoneMm = isThreeStone
    ? measuredSideMm && measuredSideMm >= 2.4 && measuredSideMm <= 6.5
      ? Number(measuredSideMm.toFixed(1))
      : Number(Math.max(3.0, Math.min(5.2, centerWidthMm * 0.56)).toFixed(1))
    : measuredSideMm && measuredSideMm >= 1.1 && measuredSideMm <= 2.4
      ? Number(measuredSideMm.toFixed(2))
      : 1.65;

  // Shank style & measured dimensions (clamped to realistic casting range)
  const rawShank = analysis?.ring?.shankStyle;
  const shankStyle: ParametricShankStyle =
    rawShank === 'split' || /split[\s-]*shank/.test(lower)
      ? 'split'
      : rawShank === 'cathedral' || /cathedral/.test(lower)
        ? 'cathedral'
        : /taper/.test(lower)
          ? 'tapered'
          : 'straight';

  const rawBandW = analysis?.ring?.bandWidthMm;
  const rawBandT = analysis?.ring?.bandThicknessMm;
  const shankWidthMm = rawBandW && rawBandW >= 1.5 && rawBandW <= 6.5 ? Number(rawBandW.toFixed(2)) : 2.2;
  const shankThicknessMm = rawBandT && rawBandT >= 1.6 && rawBandT <= 3.5 ? Number(rawBandT.toFixed(2)) : 1.85;

  const centerColor = guessColorHex(`${centerStone?.label ?? ''} ${analysis?.summary ?? ''}`);
  const sideSourceStone = isThreeStone ? shoulderFlankStones[0] : paveStones[0];

  return {
    provenance: 'parametric_modular_from_vision',
    ringSizeUs,
    innerDiameterMm,
    center: {
      cut: centerCut,
      widthMm: centerWidthMm,
      settingStyle,
      prongCount,
      color: centerColor,
    },
    halo: {
      enabled: hasHalo,
      stoneCut: normalizeSideCut(haloStones[0]?.cut),
      stoneCount: haloCount,
      meleeMm: 1.35,
      color: '#f4fbff',
    },
    shank: {
      style: shankStyle,
      widthMm: shankWidthMm,
      thicknessMm: shankThicknessMm,
    },
    sideStones: {
      enabled: hasSideStones,
      mode: sideMode,
      cut: normalizeSideCut(sideSourceStone?.cut),
      countPerSide,
      stoneMm: sideStoneMm,
      color: '#f4fbff',
    },
    metal: {
      shankHex,
      headHex,
      haloHex,
    },
    stoneColorOverrides: {},
  };
}
