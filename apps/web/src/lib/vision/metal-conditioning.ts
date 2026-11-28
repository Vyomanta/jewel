import sharp from 'sharp';
import { stonePolygon, type Analysis, type Stone } from '../lab-schema';
import { maskIssue } from '../mask-quality';

export type MaskValidationReport = {
  valid: boolean;
  issues: string[];
  stoneAreaRatio: number;
};

/**
 * Choose a conservative mask inset based on setting type and stone role so
 * overlapping prongs, bezel walls, and pavé beads are preserved.
 */
export function recommendedMaskInset(
  settingType: Analysis['ring']['settingType'],
  stone: Stone,
): number {
  if (stone.role === 'pave' || stone.role === 'halo') return 0.06;
  if (settingType === 'bezel' || settingType === 'half_bezel' || settingType === 'channel' || settingType === 'bar') {
    return 0.08;
  }
  if (settingType === 'prong' || settingType === 'cluster' || settingType === 'mixed') {
    return 0.11;
  }
  if (settingType === 'invisible' || settingType === 'flush') {
    return 0.05;
  }
  return 0.08;
}

/**
 * Validate all stone masks before generating metal-only conditioning or dispatching GPU jobs.
 */
export function validateStoneMasks(stones: Stone[]): MaskValidationReport {
  const issues: string[] = [];
  let totalArea = 0;

  for (const stone of stones) {
    const issue = maskIssue(stone);
    if (issue) issues.push(issue);
    const [y0, x0, y1, x1] = stone.box;
    if (y0 >= y1 || x0 >= x1) {
      issues.push(`${stone.id}: degenerate bounding box.`);
      continue;
    }
    totalArea += ((y1 - y0) * (x1 - x0)) / 1_000_000;
  }

  if (totalArea > 0.7) {
    issues.push(`Combined stone masks cover ${(totalArea * 100).toFixed(0)}% of the frame; review masks to avoid erasing supporting metal.`);
  }

  return { valid: issues.length === 0, issues, stoneAreaRatio: Math.min(1, totalArea) };
}

function stoneFillSvg(
  stones: Stone[],
  settingType: Analysis['ring']['settingType'],
  width: number,
  height: number,
  fill: string,
  blurPx = 0,
): string {
  const polygons = stones
    .map(s => {
      const inset = recommendedMaskInset(settingType, s);
      const pts = stonePolygon(s, inset).map(p => p.join(',')).join(' ');
      return `<polygon points="${pts}" fill="${fill}"/>`;
    })
    .join('');
  const filterDef = blurPx > 0 ? `<defs><filter id="soft"><feGaussianBlur stdDeviation="${blurPx}"/></filter></defs>` : '';
  const groupAttr = blurPx > 0 ? ' filter="url(#soft)"' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1000 1000" preserveAspectRatio="none">${filterDef}<g${groupAttr}>${polygons}</g></svg>`;
}

/**
 * Estimate the recessed metal-seat RGB color by sampling metal pixels in a narrow
 * collar immediately surrounding the stone boxes, ignoring near-white/near-black background.
 */
export async function estimateMetalSeatColor(
  imageBuffer: Buffer,
  width: number,
  height: number,
  stones: Stone[],
): Promise<{ r: number; g: number; b: number }> {
  const fallback = { r: 78, g: 72, b: 64 };
  if (stones.length === 0) return fallback;

  const { data, info } = await sharp(imageBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (const stone of stones.slice(0, 12)) {
    const [y0, x0, y1, x1] = stone.box;
    const padX = Math.max(8, Math.round(((x1 - x0) * 0.18 / 1000) * width));
    const padY = Math.max(8, Math.round(((y1 - y0) * 0.18 / 1000) * height));
    const sx0 = Math.max(0, Math.floor((x0 / 1000) * width));
    const sy0 = Math.max(0, Math.floor((y0 / 1000) * height));
    const sx1 = Math.min(width - 1, Math.ceil((x1 / 1000) * width));
    const sy1 = Math.min(height - 1, Math.ceil((y1 / 1000) * height));

    const ox0 = Math.max(0, sx0 - padX);
    const oy0 = Math.max(0, sy0 - padY);
    const ox1 = Math.min(width - 1, sx1 + padX);
    const oy1 = Math.min(height - 1, sy1 + padY);
    const step = Math.max(1, Math.floor(Math.max(ox1 - ox0, oy1 - oy0) / 36));

    for (let y = oy0; y <= oy1; y += step) {
      for (let x = ox0; x <= ox1; x += step) {
        if (x >= sx0 && x <= sx1 && y >= sy0 && y <= sy1) continue;
        const idx = (y * info.width + x) * info.channels;
        const a = data[idx + 3] ?? 255;
        if (a < 200) continue;
        const r = data[idx]!, g = data[idx + 1]!, b = data[idx + 2]!;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        // Skip pure white studio backdrop and pure black voids.
        if (lum > 240 || lum < 18) continue;
        rs.push(r);
        gs.push(g);
        bs.push(b);
      }
    }
  }

  if (rs.length < 10) return fallback;
  const median = (arr: number[]) => {
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  };

  // Darken sampled metal tone to represent a shadowed empty stone seat/cavity.
  const scale = 0.48;
  return {
    r: Math.max(24, Math.min(130, Math.round(median(rs) * scale))),
    g: Math.max(24, Math.min(130, Math.round(median(gs) * scale))),
    b: Math.max(24, Math.min(130, Math.round(median(bs) * scale))),
  };
}

/**
 * Produce a prong-safe metal-only conditioning PNG where detected gemstones are
 * replaced with darkened, feathered recessed metal seats instead of raw transparent voids.
 * Plain 0-stone bands pass through untouched.
 */
export async function buildMetalSeatConditioning(
  imageBuffer: Buffer,
  width: number,
  height: number,
  stones: Stone[],
  settingType: Analysis['ring']['settingType'] = 'unknown',
): Promise<{ png: Buffer; seatColor: { r: number; g: number; b: number }; validation: MaskValidationReport }> {
  const validation = validateStoneMasks(stones);
  const seatColor = await estimateMetalSeatColor(imageBuffer, width, height, stones);

  if (stones.length === 0) {
    const png = await sharp(imageBuffer).ensureAlpha().png().toBuffer();
    return { png, seatColor, validation };
  }

  const hex = `rgb(${seatColor.r},${seatColor.g},${seatColor.b})`;
  const overlaySvg = stoneFillSvg(stones, settingType, width, height, hex, 1.5);
  const overlayPng = await sharp(Buffer.from(overlaySvg)).png().toBuffer();

  const png = await sharp(imageBuffer)
    .ensureAlpha()
    .composite([{ input: overlayPng, blend: 'over' }])
    .png()
    .toBuffer();

  return { png, seatColor, validation };
}
