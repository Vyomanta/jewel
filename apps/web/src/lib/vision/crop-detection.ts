import sharp from 'sharp';
import { z } from 'zod';
import { StoneSchema, type Analysis, type Box, type Stone, type StoneZone } from '../lab-schema';

export const CropRefinementResponseSchema = z.object({
  stones: z.array(StoneSchema).max(120),
  warnings: z.array(z.string().max(400)).max(10),
});

export type CropRegion = {
  id: string;
  label: string;
  zoneType?: StoneZone['zoneType'];
  /** Normalized 0..1000 [ymin, xmin, ymax, xmax] padded crop box in full-image frame. */
  cropBox: Box;
};

const MAX_CROPS = 4;
const CROP_PADDING_RATIO = 0.14;
const MIN_CROP_SPAN = 80; // at least 8% of image span to keep local context

function clamp(value: number, min = 0, max = 1000): number {
  return Math.max(min, Math.min(max, value));
}

export function padBox(box: Box, paddingRatio = CROP_PADDING_RATIO): Box {
  const [y0, x0, y1, x1] = box;
  const h = Math.max(MIN_CROP_SPAN, y1 - y0);
  const w = Math.max(MIN_CROP_SPAN, x1 - x0);
  const cy = (y0 + y1) / 2;
  const cx = (x0 + x1) / 2;
  const halfH = (h * (1 + paddingRatio * 2)) / 2;
  const halfW = (w * (1 + paddingRatio * 2)) / 2;
  return [
    clamp(Math.floor(cy - halfH)),
    clamp(Math.floor(cx - halfW)),
    clamp(Math.ceil(cy + halfH)),
    clamp(Math.ceil(cx + halfW)),
  ];
}

export function boxIoU(a: Box, b: Box): number {
  const iy0 = Math.max(a[0], b[0]);
  const ix0 = Math.max(a[1], b[1]);
  const iy1 = Math.min(a[2], b[2]);
  const ix1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, iy1 - iy0) * Math.max(0, ix1 - ix0);
  if (inter <= 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

function boxCenter(b: Box): [number, number] {
  return [(b[1] + b[3]) / 2, (b[0] + b[2]) / 2];
}

function boxMinSpan(b: Box): number {
  return Math.min(b[2] - b[0], b[3] - b[1]);
}

function isCenterInsideBox(inner: Box, outer: Box, margin = 25): boolean {
  const [cx, cy] = boxCenter(inner);
  return cx >= outer[1] - margin && cx <= outer[3] + margin && cy >= outer[0] - margin && cy <= outer[2] + margin;
}

/**
 * Decide which regions warrant a Pass 2 high-resolution zoomed crop.
 * Plain 0-stone pieces and crisp large solitaires with no dense zones skip Pass 2.
 * When a photo shows a matched pair (e.g. two earrings), focuses crops on the primary item.
 */
export function selectRefinementRegions(analysis: Analysis): CropRegion[] {
  if (!analysis.quality.suitable) return [];
  const regions: CropRegion[] = [];
  const primaryBox = analysis.jewelry?.hasPairedItem ? (analysis.photoContext?.ringBox ?? null) : null;
  const inPrimary = (b: Box) => !primaryBox || isCenterInsideBox(b, primaryBox, 40);

  // Prioritize 1 representative motif crop per detected symmetry/repeating pattern first!
  const coveredZoneTypes = new Set<StoneZone['zoneType']>();
  for (const pattern of analysis.patterns ?? []) {
    if (pattern.confidence < 0.55) continue;
    if (!inPrimary(pattern.motifBox)) continue;
    const cropBox = padBox(pattern.motifBox, 0.16);
    if (regions.some(r => boxIoU(r.cropBox, cropBox) > 0.7)) continue;
    regions.push({ id: pattern.id, label: `Pattern motif: ${pattern.label}`, cropBox });
    if (pattern.type === 'radial' || pattern.type === 'halo_ring') coveredZoneTypes.add('halo');
    if (pattern.type === 'bilateral_mirror') coveredZoneTypes.add('pave_row');
    if (pattern.type === 'linear_row') {
      coveredZoneTypes.add('tennis_line');
      coveredZoneTypes.add('link_row');
    }
    if (pattern.type === 'eternity_arc') coveredZoneTypes.add('hoop_arc');
    if (regions.length >= MAX_CROPS) return regions;
  }

  // Prioritize high-detail stone zones (halos, bails, drops, hoop arcs, tennis lines, pavé rows, clusters)
  for (const zone of analysis.stoneZones ?? []) {
    if (zone.estimatedCount <= 0) continue;
    if (coveredZoneTypes.has(zone.zoneType)) continue;
    if (!inPrimary(zone.box)) continue;
    const cropBox = padBox(zone.box);
    if (regions.some(r => boxIoU(r.cropBox, cropBox) > 0.7)) continue;
    regions.push({ id: zone.id, label: zone.label, zoneType: zone.zoneType, cropBox });
    if (regions.length >= MAX_CROPS) return regions;
  }

  // Also refine uncertain or contour-less primary stones if budget remains.
  const uncertain = analysis.stones
    .filter(s => (s.confidence < 0.72 || s.contour.length < 3) && inPrimary(s.box))
    .sort((a, b) => a.confidence - b.confidence);

  for (const stone of uncertain) {
    if (regions.length >= MAX_CROPS) break;
    const cropBox = padBox(stone.box, 0.35);
    if (regions.some(r => boxIoU(r.cropBox, cropBox) > 0.65)) continue;
    regions.push({ id: stone.id, label: `${stone.id} (${stone.label})`, cropBox });
  }

  return regions;
}

/**
 * Extract a PNG crop from the full image buffer using normalized 0..1000 box coordinates.
 * Small crops are gently upscaled to at least 512px on the longer side for clear melee visibility.
 */
export async function extractCropPng(
  imageBuffer: Buffer,
  width: number,
  height: number,
  cropBox: Box,
): Promise<{ buffer: Buffer; actualCropBox: Box }> {
  const left = Math.max(0, Math.min(width - 1, Math.floor((cropBox[1] / 1000) * width)));
  const top = Math.max(0, Math.min(height - 1, Math.floor((cropBox[0] / 1000) * height)));
  const right = Math.max(left + 1, Math.min(width, Math.ceil((cropBox[3] / 1000) * width)));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil((cropBox[2] / 1000) * height)));
  const cropW = right - left;
  const cropH = bottom - top;

  let pipeline = sharp(imageBuffer).extract({ left, top, width: cropW, height: cropH });
  const longest = Math.max(cropW, cropH);
  if (longest < 768) {
    const scale = Math.min(4, Math.ceil(768 / longest));
    pipeline = pipeline
      .resize(cropW * scale, cropH * scale, { kernel: sharp.kernel.lanczos3 })
      .sharpen({ sigma: 0.8 });
  }

  const buffer = await pipeline.png().toBuffer();
  const actualCropBox: Box = [
    (top / height) * 1000,
    (left / width) * 1000,
    (bottom / height) * 1000,
    (right / width) * 1000,
  ];
  return { buffer, actualCropBox };
}

/** Project a stone detected in crop-local 0..1000 coordinates back to full-image 0..1000 coordinates. */
export function projectStoneToFullImage(cropStone: Stone, actualCropBox: Box): Stone {
  const [cy0, cx0, cy1, cx1] = actualCropBox;
  const ch = cy1 - cy0;
  const cw = cx1 - cx0;

  const mapX = (x: number) => clamp(Number((cx0 + (x / 1000) * cw).toFixed(2)));
  const mapY = (y: number) => clamp(Number((cy0 + (y / 1000) * ch).toFixed(2)));

  const [sy0, sx0, sy1, sx1] = cropStone.box;
  const box: Box = [mapY(sy0), mapX(sx0), mapY(sy1), mapX(sx1)];
  const contour = cropStone.contour.map(([x, y]) => [mapX(x), mapY(y)] as [number, number]);

  return {
    ...cropStone,
    box,
    contour,
    source: 'pass2_crop',
  };
}

function isSameStone(a: Stone, b: Stone, iouThreshold: number): boolean {
  if (boxIoU(a.box, b.box) >= iouThreshold) return true;
  const [ax, ay] = boxCenter(a.box);
  const [bx, by] = boxCenter(b.box);
  const dist = Math.hypot(ax - bx, ay - by);
  const refSpan = Math.min(boxMinSpan(a.box), boxMinSpan(b.box));
  return refSpan > 0 && dist < refSpan * 0.45;
}

function nextStoneId(existingIds: Set<string>): string {
  let n = 1;
  while (existingIds.has(`G${String(n).padStart(3, '0')}`)) n++;
  const id = `G${String(n).padStart(3, '0')}`;
  existingIds.add(id);
  return id;
}

/**
 * Merge Pass 1 stones and Pass 2 zoomed-crop stones:
 * - Preserves Pass 1 stone IDs and upgrades their contour/box when Pass 2 has better contour quality.
 * - Appends newly discovered melee/small stones with clean sequential G### IDs.
 * - Enforces the schema cap (300 stones) prioritizing higher-confidence detections.
 */
export function mergeAndDeduplicateStones(
  pass1Stones: Stone[],
  cropStones: Stone[],
  iouThreshold = 0.42,
): { stones: Stone[]; addedCount: number; refinedCount: number } {
  const merged: Stone[] = pass1Stones.map(s => ({ ...s, source: s.source ?? 'pass1' }));
  const usedIds = new Set(merged.map(s => s.id));
  let addedCount = 0;
  let refinedCount = 0;

  for (const candidate of cropStones) {
    if (candidate.box[0] >= candidate.box[2] || candidate.box[1] >= candidate.box[3]) continue;
    const matchIndex = merged.findIndex(existing => isSameStone(existing, candidate, iouThreshold));

    if (matchIndex >= 0) {
      const existing = merged[matchIndex]!;
      const betterContour = candidate.contour.length >= 4 && (
        existing.contour.length < 4 || candidate.confidence >= existing.confidence - 0.05
      );
      if (betterContour) {
        merged[matchIndex] = {
          ...existing,
          box: candidate.box,
          contour: candidate.contour,
          cut: existing.cut === 'unknown' ? candidate.cut : existing.cut,
          confidence: Math.max(existing.confidence, candidate.confidence),
          source: 'pass2_crop',
        };
        refinedCount++;
      }
      continue;
    }

    if (merged.length >= 300) continue;
    merged.push({
      ...candidate,
      id: nextStoneId(usedIds),
      source: 'pass2_crop',
    });
    addedCount++;
  }

  return { stones: merged, addedCount, refinedCount };
}
