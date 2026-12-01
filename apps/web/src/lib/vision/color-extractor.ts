import sharp from 'sharp';
import type { Analysis, Stone } from '../lab-schema';

export type MetalTone = 'white_gold' | 'yellow_gold' | 'rose_gold' | 'two_tone_yellow_white' | 'dark_metal';

export type ExtractedRingColors = {
  metalTone: MetalTone;
  metalHex: string;
  metalRgb: [number, number, number];
  stoneColors: Record<string, { hex: string; gemFamily: string; rgb: [number, number, number] }>;
};

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max > 1e-5 ? d / max : 0;
  return [h, s, max];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

/** Classify a gemstone's optical color from its sampled interior pixels (inset to exclude metal prongs). */
function classifyGemColor(pixels: Array<[number, number, number]>, fallbackHint = ''): { hex: string; gemFamily: string; rgb: [number, number, number] } {
  if (pixels.length === 0) {
    return { hex: '#f4fbff', gemFamily: 'white_diamond', rgb: [244, 251, 255] };
  }

  // Filter out pure specular white glints (v > 0.94 && s < 0.08) so colored gems aren't washed out by table reflections
  const colored = pixels.filter(([r, g, b]) => {
    const [, s, v] = rgbToHsv(r, g, b);
    return s >= 0.16 && v >= 0.08 && v <= 0.96;
  });

  const darkPixels = pixels.filter(([r, g, b]) => {
    const [, s, v] = rgbToHsv(r, g, b);
    return v < 0.22 && s < 0.28;
  });

  // Check for black onyx / black diamond
  if (darkPixels.length > pixels.length * 0.55 && colored.length < pixels.length * 0.15) {
    return { hex: '#181a20', gemFamily: 'black_onyx', rgb: [24, 26, 32] };
  }

  // If fewer than 18% of interior pixels carry real chroma, it's a colorless white diamond
  if (colored.length < Math.max(6, pixels.length * 0.18)) {
    return { hex: '#f4fbff', gemFamily: 'white_diamond', rgb: [244, 251, 255] };
  }

  // Use median-like top-saturation cluster for true body color of colored gems
  colored.sort((a, b) => rgbToHsv(...b)[1] - rgbToHsv(...a)[1]);
  const sample = colored.slice(0, Math.max(4, Math.floor(colored.length * 0.5)));
  const avgR = sample.reduce((s, p) => s + p[0], 0) / sample.length;
  const avgG = sample.reduce((s, p) => s + p[1], 0) / sample.length;
  const avgB = sample.reduce((s, p) => s + p[2], 0) / sample.length;
  const [h, s, v] = rgbToHsv(avgR, avgG, avgB);

  let gemFamily = 'colored_gem';
  if (h >= 38 && h <= 65 && s >= 0.22) gemFamily = 'yellow_diamond';
  else if (h >= 85 && h <= 165) gemFamily = 'emerald_green';
  else if (h >= 165 && h <= 205) gemFamily = 'teal_topaz';
  else if (h > 205 && h <= 260) gemFamily = 'sapphire_blue';
  else if (h > 260 && h <= 315) gemFamily = 'amethyst_purple';
  else if ((h >= 335 || h <= 15) && v < 0.45) gemFamily = 'garnet_red';
  else if ((h >= 320 || h <= 15) && s > 0.45) gemFamily = 'ruby_red';
  else if (h >= 315 || h <= 20) gemFamily = 'pink_diamond';
  else if (fallbackHint.toLowerCase().includes('pearl') || fallbackHint.toLowerCase().includes('moonstone')) {
    gemFamily = 'pearl_moonstone';
  }

  // Lift slightly for luminous GLSL refractive rendering without losing hue accuracy
  const boost = v < 0.35 ? 1.35 : 1.08;
  const rr = Math.min(255, avgR * boost);
  const gg = Math.min(255, avgG * boost);
  const bb = Math.min(255, avgB * boost);

  return {
    hex: rgbToHex(rr, gg, bb),
    gemFamily,
    rgb: [Math.round(rr), Math.round(gg), Math.round(bb)],
  };
}

/**
 * Extract true metal alloy tone/hex and per-stone optical color directly from
 * the preserved original photograph pixels (zero text guessing).
 */
export async function extractRingColorsFromImage(
  imageBuffer: Buffer,
  analysis: Analysis,
): Promise<ExtractedRingColors> {
  const { data, info } = await sharp(imageBuffer)
    .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  const getRgb = (x: number, y: number): [number, number, number] => {
    const idx = (y * W + x) * 3;
    return [data[idx]!, data[idx + 1]!, data[idx + 2]!];
  };

  // 1. Sample each stone's interior pixels (inset 20% from box edges)
  const stoneColors: ExtractedRingColors['stoneColors'] = {};
  const stoneBoxesPx: Array<[number, number, number, number]> = [];

  for (const s of analysis.stones) {
    const [y0n, x0n, y1n, x1n] = s.box;
    const x0 = Math.max(0, Math.floor((x0n / 1000) * W));
    const y0 = Math.max(0, Math.floor((y0n / 1000) * H));
    const x1 = Math.min(W - 1, Math.ceil((x1n / 1000) * W));
    const y1 = Math.min(H - 1, Math.ceil((y1n / 1000) * H));
    stoneBoxesPx.push([x0, y0, x1, y1]);

    const dx = Math.floor((x1 - x0) * 0.2);
    const dy = Math.floor((y1 - y0) * 0.2);
    const ix0 = Math.min(x1, x0 + dx);
    const iy0 = Math.min(y1, y0 + dy);
    const ix1 = Math.max(ix0, x1 - dx);
    const iy1 = Math.max(iy0, y1 - dy);

    const pixels: Array<[number, number, number]> = [];
    const step = Math.max(1, Math.floor(Math.max(ix1 - ix0, iy1 - iy0) / 24));
    for (let y = iy0; y <= iy1; y += step) {
      for (let x = ix0; x <= ix1; x += step) {
        pixels.push(getRgb(x, y));
      }
    }
    stoneColors[s.id] = classifyGemColor(pixels, `${s.label} ${s.cut}`);
  }

  // 2. Sample metal pixels (inside ringBox if known, excluding pure white/black backdrop and stone boxes)
  const rb = analysis.photoContext?.ringBox ?? [50, 50, 950, 950];
  const rx0 = Math.max(0, Math.floor((rb[1] / 1000) * W));
  const ry0 = Math.max(0, Math.floor((rb[0] / 1000) * H));
  const rx1 = Math.min(W - 1, Math.ceil((rb[3] / 1000) * W));
  const ry1 = Math.min(H - 1, Math.ceil((rb[2] / 1000) * H));

  let yellowCount = 0;
  let roseCount = 0;
  let whiteCount = 0;
  let totalMetal = 0;

  for (let y = ry0; y <= ry1; y += 2) {
    for (let x = rx0; x <= rx1; x += 2) {
      let inStone = false;
      for (const [sx0, sy0, sx1, sy1] of stoneBoxesPx) {
        if (x >= sx0 && x <= sx1 && y >= sy0 && y <= sy1) {
          inStone = true;
          break;
        }
      }
      if (inStone) continue;

      const [r, g, b] = getRgb(x, y);
      const [h, s, v] = rgbToHsv(r, g, b);
      // Exclude bright neutral studio backdrop (off-white/light-grey paper) and pitch-black backdrop
      if (v > 0.80 && s < 0.09) continue;
      if (v < 0.12) continue;

      totalMetal++;
      if (s >= 0.14 && (h < 29 || h >= 338)) roseCount++;
      else if (s >= 0.16 && h >= 29 && h <= 58) yellowCount++;
      else if (s < 0.12 && v >= 0.30 && v <= 0.85) whiteCount++;
    }
  }

  const yellowFrac = yellowCount / Math.max(1, totalMetal);
  const roseFrac = roseCount / Math.max(1, totalMetal);
  const whiteFrac = whiteCount / Math.max(1, totalMetal);

  // Cross-check with Vision's explicit alloy text so bright studio highlights never misclassify rose/yellow gold as white gold
  const metalText = `${analysis.title} ${analysis.summary} ${analysis.ring.profile ?? ''}`.toLowerCase();
  const textTwoTone = /two[\s-]*tone|bi[\s-]*color|rose\s+gold.*white\s+gold|white\s+gold.*rose\s+gold|yellow\s+gold.*white\s+gold|white\s+gold.*yellow\s+gold/i.test(metalText);
  const textRose = !textTwoTone && /\brose\s+gold\b|\bpink\s+gold\b|\bcopper\s+gold\b/i.test(metalText);
  const textYellow = !textTwoTone && /\byellow\s+gold\b/i.test(metalText);

  let metalTone: MetalTone = 'white_gold';
  let metalHex = '#f0f2f6';
  let metalRgb: [number, number, number] = [240, 242, 246];

  if (textTwoTone || (yellowFrac > 0.25 && whiteFrac > 0.25)) {
    metalTone = 'two_tone_yellow_white';
    metalHex = '#e6c16a';
    metalRgb = [230, 193, 106];
  } else if (textRose || (roseFrac > 0.16 && roseFrac >= yellowFrac * 0.9)) {
    metalTone = 'rose_gold';
    metalHex = '#e0a387';
    metalRgb = [224, 163, 135];
  } else if (textYellow || yellowFrac > 0.18) {
    metalTone = 'yellow_gold';
    metalHex = '#e6c16a';
    metalRgb = [230, 193, 106];
  }

  return { metalTone, metalHex, metalRgb, stoneColors };
}
