import type { Analysis, Stone } from '../lab-schema';
import { CUSTOMIZABLE_MAIN_CUTS, type CustomizableCut } from '../reconstruction/adaptive-head';
import { metalLabelToHex } from './ring-dna';

export const EARRING_STYLES = [
  'stud',
  'halo_stud',
  'hoop',
  'huggie',
  'drop',
] as const;

export type EarringStyle = (typeof EARRING_STYLES)[number];

export const EARRING_BACKINGS = [
  'post_butterfly',
  'screw_back',
  'hinged_latch',
  'leverback',
] as const;

export type EarringBacking = (typeof EARRING_BACKINGS)[number];

export type ParametricEarringDNA = {
  /** Clearly distinguishes parametric modular CAD synthesis from neural photo reconstruction. */
  provenance: 'parametric_modular_from_vision';
  style: EarringStyle;
  backing: EarringBacking;
  pairMode: 'pair' | 'single';
  center: {
    cut: CustomizableCut;
    widthMm: number;
    settingStyle: 'prong' | 'bezel';
    prongCount: 4 | 6;
    color: string;
  };
  halo: {
    enabled: boolean;
    stoneCount: number;
    meleeMm: number;
    color: string;
  };
  hoop: {
    outerDiameterMm: number;
    tubeWidthMm: number;
    wallThicknessMm: number;
    paveEnabled: boolean;
    paveCount: number;
  };
  drop: {
    dropLengthMm: number;
    topStoneEnabled: boolean;
    topWidthMm: number;
    articulatedBail: boolean;
  };
  post: {
    diameterMm: number;
    lengthMm: number;
  };
  metal: {
    hex: string;
    name: string;
  };
};

function normalizeCut(cut?: Stone['cut']): CustomizableCut {
  if (cut && (CUSTOMIZABLE_MAIN_CUTS as readonly string[]).includes(cut)) {
    return cut as CustomizableCut;
  }
  return 'round';
}

function guessGemColor(text: string): string {
  const t = text.toLowerCase();
  if (/blue\s*sapphire|royal\s*blue/.test(t)) return '#1248a8';
  if (/emerald|green\s*gem/.test(t)) return '#0d7a46';
  if (/ruby|red\s*gem/.test(t)) return '#b8143b';
  if (/pink\s*(sapphire|diamond)|morganite/.test(t)) return '#f9c6d4';
  if (/yellow\s*(sapphire|diamond)|canary|citrine/.test(t)) return '#ffe66d';
  if (/amethyst|purple|tanzanite/.test(t)) return '#8a56e8';
  if (/aquamarine|topaz/.test(t)) return '#3fb8e8';
  if (/salt[\s-]*and[\s-]*pepper|grey|gray/.test(t)) return '#7d8796';
  return '#f4fbff';
}

function inferMetal(text: string, fallbackLabel: string): { hex: string; name: string } {
  const lower = text.toLowerCase();
  if (/rose[\s-]*gold|pink[\s-]*gold/.test(lower)) return { hex: '#dfa08d', name: '18K Rose Gold' };
  if (/yellow[\s-]*gold/.test(lower)) return { hex: '#e6be6a', name: '18K Yellow Gold' };
  if (/platinum/.test(lower)) return { hex: '#eceff3', name: 'Platinum 950' };
  if (/white[\s-]*gold/.test(lower)) return { hex: '#eceff3', name: '18K White Gold' };
  return { hex: metalLabelToHex(fallbackLabel), name: fallbackLabel };
}

/**
 * Convert a Vision `Analysis` of an earring photograph into an editable,
 * millimeter-accurate `ParametricEarringDNA` specification.
 */
export function extractEarringDNAFromAnalysis(
  analysis?: Analysis | null,
  targetMetal = '18K Yellow Gold',
  photoMetalHex?: string | null,
): ParametricEarringDNA {
  const text = `${analysis?.title ?? ''} ${analysis?.summary ?? ''} ${analysis?.jewelry?.earringBacking ?? ''} ${analysis?.ring?.profile ?? ''}`;
  const lower = text.toLowerCase();
  const subType = analysis?.jewelry?.subType ?? 'unknown';
  const stones = analysis?.stones ?? [];
  const zones = analysis?.stoneZones ?? [];

  const haloCountDetected = Math.max(
    stones.filter(s => s.role === 'halo').length,
    zones.filter(z => z.zoneType === 'halo').reduce((m, z) => Math.max(m, z.estimatedCount), 0),
  );
  const hasHalo = haloCountDetected >= 4 || /\bhalo\b/.test(lower);
  const isHuggie = subType === 'huggie' || /\bhuggie\b/.test(lower);
  const isHoop = subType === 'hoop' || /\bhoop\b/.test(lower);
  const isDrop = subType === 'drop' || subType === 'chandelier' || /\b(drop|dangle|chandelier|teardrop\s+drop|linear)\b/.test(lower);

  const style: EarringStyle = isHuggie
    ? 'huggie'
    : isHoop
      ? 'hoop'
      : isDrop
        ? 'drop'
        : hasHalo
          ? 'halo_stud'
          : 'stud';

  const backing: EarringBacking =
    style === 'hoop' || style === 'huggie'
      ? 'hinged_latch'
      : /lever[\s-]*back|hook|french\s*wire/.test(lower)
        ? 'leverback'
        : /screw[\s-]*back/.test(lower)
          ? 'screw_back'
          : 'post_butterfly';

  const centerStone = stones.find(s => s.role === 'center') ?? stones[0];
  const cut = normalizeCut(centerStone?.cut);
  const rawW = centerStone?.dimensionsMm?.width ?? centerStone?.dimensionsMm?.length ?? null;
  const widthMm =
    rawW && rawW >= 2.2 && rawW <= 12.0
      ? Number(rawW.toFixed(1))
      : style === 'drop'
        ? 6.2
        : style === 'halo_stud'
          ? 5.0
          : 5.5;

  const settingStyle: 'prong' | 'bezel' =
    analysis?.ring?.settingType === 'bezel' || analysis?.ring?.settingType === 'half_bezel'
      ? 'bezel'
      : 'prong';
  const prongCount: 4 | 6 = analysis?.ring?.prongCount === 6 || /6[\s-]*prong|six[\s-]*prong/.test(lower) ? 6 : 4;

  const paveZones = zones.filter(z => ['hoop_arc', 'pave_row', 'channel'].includes(z.zoneType));
  const paveStones = stones.filter(s => s.role === 'pave' || s.role === 'accent');
  const hoopPaveEnabled = (style === 'hoop' || style === 'huggie') && (paveStones.length > 0 || paveZones.length > 0 || /pav[eé]|diamond|channel|stone/.test(lower));
  const rawHoopPave = Math.max(
    paveZones.reduce((m, z) => Math.max(m, z.estimatedCount), 0),
    analysis?.jewelry?.hasPairedItem ? Math.ceil(paveStones.length / 2) : paveStones.length,
  );

  const metalInferred = inferMetal(text, targetMetal);
  const metal = {
    hex: photoMetalHex && /^#[0-9a-f]{6}$/i.test(photoMetalHex) ? photoMetalHex : metalInferred.hex,
    name: metalInferred.name,
  };

  const gemColor = guessGemColor(`${centerStone?.label ?? ''} ${text}`);
  const pairMode: 'pair' | 'single' = analysis?.jewelry?.hasPairedItem === false ? 'single' : 'pair';

  return {
    provenance: 'parametric_modular_from_vision',
    style,
    backing,
    pairMode,
    center: {
      cut,
      widthMm,
      settingStyle,
      prongCount,
      color: gemColor,
    },
    halo: {
      enabled: style === 'halo_stud' || (style === 'drop' && hasHalo),
      stoneCount: Math.min(24, Math.max(10, (analysis?.jewelry?.hasPairedItem ? Math.ceil(haloCountDetected / 2) : haloCountDetected) || 14)),
      meleeMm: 1.3,
      color: '#f4fbff',
    },
    hoop: {
      outerDiameterMm: style === 'huggie' ? 13.5 : 22.0,
      tubeWidthMm: style === 'huggie' ? 2.6 : 2.2,
      wallThicknessMm: 1.7,
      paveEnabled: hoopPaveEnabled,
      paveCount: Math.min(20, Math.max(5, rawHoopPave || (style === 'huggie' ? 8 : 12))),
    },
    drop: {
      dropLengthMm: 16.0,
      topStoneEnabled: stones.length >= 2 || /cluster|drop|double/.test(lower),
      topWidthMm: 3.2,
      articulatedBail: true,
    },
    post: {
      diameterMm: 0.9,
      lengthMm: 10.5,
    },
    metal,
  };
}
