import * as THREE from 'three';
import type { CanonicalRingFrame } from './ring-frame';

export type RingSizeEntry = {
  us: number;
  eu: number;
  innerDiameterMm: number;
  circumferenceMm: number;
};

/** Standard US/EU ring sizing table (ISO 8653 / standard US jewelry mandrel). */
export const RING_SIZES: RingSizeEntry[] = [
  { us: 4, eu: 46.8, innerDiameterMm: 14.86, circumferenceMm: 46.7 },
  { us: 4.5, eu: 48.0, innerDiameterMm: 15.27, circumferenceMm: 48.0 },
  { us: 5, eu: 49.3, innerDiameterMm: 15.70, circumferenceMm: 49.3 },
  { us: 5.5, eu: 50.6, innerDiameterMm: 16.10, circumferenceMm: 50.6 },
  { us: 6, eu: 51.9, innerDiameterMm: 16.51, circumferenceMm: 51.9 },
  { us: 6.5, eu: 53.1, innerDiameterMm: 16.92, circumferenceMm: 53.2 },
  { us: 7, eu: 54.4, innerDiameterMm: 17.35, circumferenceMm: 54.5 },
  { us: 7.5, eu: 55.7, innerDiameterMm: 17.75, circumferenceMm: 55.8 },
  { us: 8, eu: 57.0, innerDiameterMm: 18.19, circumferenceMm: 57.1 },
  { us: 8.5, eu: 58.3, innerDiameterMm: 18.53, circumferenceMm: 58.2 },
  { us: 9, eu: 59.5, innerDiameterMm: 18.89, circumferenceMm: 59.3 },
  { us: 9.5, eu: 60.8, innerDiameterMm: 19.41, circumferenceMm: 61.0 },
  { us: 10, eu: 62.1, innerDiameterMm: 19.84, circumferenceMm: 62.3 },
  { us: 10.5, eu: 63.4, innerDiameterMm: 20.20, circumferenceMm: 63.5 },
  { us: 11, eu: 64.6, innerDiameterMm: 20.68, circumferenceMm: 65.0 },
  { us: 12, eu: 67.2, innerDiameterMm: 21.49, circumferenceMm: 67.5 },
];

export const DEFAULT_RING_SIZE_US = 7;

export function ringSizeToMm(usSize: number): number {
  const exact = RING_SIZES.find(r => Math.abs(r.us - usSize) < 1e-3);
  if (exact) return exact.innerDiameterMm;
  // Linear US mandrel formula: diameter(mm) ≈ 11.63 + 0.8128 * US_size
  const clamped = Math.max(3, Math.min(15, usSize));
  return Number((11.63 + 0.8128 * clamped).toFixed(2));
}

export function mmToNearestUsSize(innerDiameterMm: number): number {
  let best = RING_SIZES[0]!;
  let bestDiff = Infinity;
  for (const entry of RING_SIZES) {
    const diff = Math.abs(entry.innerDiameterMm - innerDiameterMm);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = entry;
    }
  }
  return best.us;
}

export type MetalWeightEstimate = {
  volumeMm3: number;
  gold14kGrams: number;
  gold18kGrams: number;
  platinum950Grams: number;
  silver925Grams: number;
};

/** Convert metal volume in mm^3 to estimated casting weight in grams by alloy density. */
export function estimateMetalWeights(volumeMm3: number): MetalWeightEstimate {
  const cm3 = Math.max(0, volumeMm3) / 1000;
  return {
    volumeMm3: Number(volumeMm3.toFixed(1)),
    gold14kGrams: Number((cm3 * 13.07).toFixed(2)),
    gold18kGrams: Number((cm3 * 15.58).toFixed(2)),
    platinum950Grams: Number((cm3 * 20.10).toFixed(2)),
    silver925Grams: Number((cm3 * 10.36).toFixed(2)),
  };
}

export type RingCalibrationResult = {
  targetInnerDiameterMm: number;
  ringSizeUs: number;
  measuredInnerDiameterUnits: number;
  mmPerUnit: number;
  fingerCenterCanonical: [number, number, number];
  /** 4x4 matrix mapping raw mesh coordinates -> Rhino/MatrixGold World Millimeters (XY ring plane, +Y crown). */
  meshToMillimeters: THREE.Matrix4;
  estimatedDimensionsMm: { widthX: number; heightY: number; depthZ: number };
  calibrationSource: 'ring_size_target' | 'fallback_outer_radius';
};

/**
 * Measure the inner finger bore of a canonical ring mesh and compute the exact
 * uniform scale & translation matrix into Rhino/MatrixGold World Millimeters:
 * - 1 unit = 1 mm
 * - Origin (0, 0, 0) = center of the finger hole
 * - XY plane = ring rail plane (Z = finger axis, +Y = crown/head up)
 */
export function calibrateRingToMillimeters(
  meshRoot: THREE.Object3D,
  frame: CanonicalRingFrame,
  targetInnerDiameterMm: number,
): RingCalibrationResult {
  meshRoot.updateMatrixWorld(true);

  // Transform sampled vertices into canonical ring space (centered at frame.center, rotated by frame.toCanonical).
  const pts: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();
  let totalVerts = 0;
  meshRoot.traverse(obj => {
    if (obj instanceof THREE.Mesh && obj.geometry?.attributes?.position) {
      totalVerts += obj.geometry.attributes.position.count;
    }
  });
  const stride = Math.max(1, Math.floor(totalVerts / 16000));

  meshRoot.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += stride) {
      tmp
        .fromBufferAttribute(pos, i)
        .applyMatrix4(obj.matrixWorld)
        .sub(frame.center)
        .applyMatrix4(frame.toCanonical);
      pts.push(tmp.clone());
    }
  });

  // Measure inner bore by slicing canonical Y into horizontal strips and finding the widest inner-hole gap
  // between left (x < 0) and right (x > 0) shank walls. This is invariant to crown height shifting frame.center.y.
  const zHalfBand = Math.max(frame.outerRadius * 0.35, 1e-4);

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  const bandPts: THREE.Vector3[] = [];

  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    if (Math.abs(p.z) <= zHalfBand) bandPts.push(p);
  }

  const sliceCount = 8;
  const yLo = -frame.outerRadius * 0.45;
  const yHi = frame.outerRadius * 0.35;
  const sliceH = Math.max((yHi - yLo) / sliceCount, 1e-4);
  const leftMax = new Float64Array(sliceCount).fill(-Infinity);
  const rightMin = new Float64Array(sliceCount).fill(Infinity);

  for (const p of bandPts) {
    if (p.y < yLo || p.y >= yHi) continue;
    const s = Math.floor((p.y - yLo) / sliceH);
    if (s < 0 || s >= sliceCount) continue;
    if (p.x < -frame.outerRadius * 0.15 && p.x > leftMax[s]!) leftMax[s] = p.x;
    if (p.x > frame.outerRadius * 0.15 && p.x < rightMin[s]!) rightMin[s] = p.x;
  }

  const spans: number[] = [];
  for (let s = 0; s < sliceCount; s++) {
    if (Number.isFinite(leftMax[s]!) && Number.isFinite(rightMin[s]!)) {
      spans.push(rightMin[s]! - leftMax[s]!);
    }
  }
  spans.sort((a, b) => a - b);
  const bestInnerSpan = spans.length >= 3 ? spans[spans.length - 2]! : (spans.at(-1) ?? 0);

  let measuredInnerDiameterUnits: number;
  let calibrationSource: RingCalibrationResult['calibrationSource'];
  if (bestInnerSpan > frame.outerRadius * 0.5) {
    measuredInnerDiameterUnits = bestInnerSpan;
    calibrationSource = 'ring_size_target';
  } else {
    // Conservative fallback: typical inner radius ≈ 82% of shank outer radius
    measuredInnerDiameterUnits = Math.max(frame.outerRadius * 0.82, 1e-4) * 2;
    calibrationSource = 'fallback_outer_radius';
  }

  const mmPerUnit = targetInnerDiameterMm / Math.max(measuredInnerDiameterUnits, 1e-5);

  // Build composite transform: T_center -> R_canonical -> S_mm
  const translateToOrigin = new THREE.Matrix4().makeTranslation(-frame.center.x, -frame.center.y, -frame.center.z);
  const scaleToMm = new THREE.Matrix4().makeScale(mmPerUnit, mmPerUnit, mmPerUnit);
  const meshToMillimeters = new THREE.Matrix4()
    .multiply(scaleToMm)
    .multiply(frame.toCanonical)
    .multiply(translateToOrigin);

  const widthX = Number(((maxX - minX) * mmPerUnit).toFixed(2));
  const heightY = Number(((maxY - minY) * mmPerUnit).toFixed(2));
  const depthZ = Number(((maxZ - minZ) * mmPerUnit).toFixed(2));

  return {
    targetInnerDiameterMm,
    ringSizeUs: mmToNearestUsSize(targetInnerDiameterMm),
    measuredInnerDiameterUnits: Number(measuredInnerDiameterUnits.toFixed(5)),
    mmPerUnit: Number(mmPerUnit.toFixed(4)),
    fingerCenterCanonical: [0, 0, 0],
    meshToMillimeters,
    estimatedDimensionsMm: {
      widthX: Number.isFinite(widthX) ? widthX : targetInnerDiameterMm + 4,
      heightY: Number.isFinite(heightY) ? heightY : targetInnerDiameterMm + 7,
      depthZ: Number.isFinite(depthZ) ? depthZ : 4,
    },
    calibrationSource,
  };
}

/** Sensible default physical reference dimensions (mm) per jewelry category when unmeasured. */
export const DEFAULT_CATEGORY_DIMENSIONS_MM: Record<string, { label: string; defaultMm: number; minMm: number; maxMm: number }> = {
  ring: { label: 'Inner finger bore (mm)', defaultMm: 17.35, minMm: 13, maxMm: 24 },
  earring: { label: 'Overall height / drop (mm)', defaultMm: 22, minMm: 4, maxMm: 110 },
  pendant: { label: 'Overall height incl. bail (mm)', defaultMm: 20, minMm: 6, maxMm: 90 },
  necklace: { label: 'Focal span / length (mm)', defaultMm: 140, minMm: 20, maxMm: 500 },
  bracelet: { label: 'Wrist span / length (mm)', defaultMm: 62, minMm: 40, maxMm: 240 },
  bangle: { label: 'Inner wrist diameter (mm)', defaultMm: 60, minMm: 45, maxMm: 80 },
  brooch: { label: 'Overall longest span (mm)', defaultMm: 42, minMm: 12, maxMm: 120 },
  cufflink: { label: 'Face width / height (mm)', defaultMm: 16, minMm: 8, maxMm: 35 },
  other: { label: 'Overall longest span (mm)', defaultMm: 25, minMm: 5, maxMm: 250 },
};

/**
 * Category-aware millimeter calibration into Rhino/MatrixGold world mm:
 * - `ring`: delegates to inner finger-bore calibration.
 * - `bangle`: uses inner wrist-bore calibration.
 * - `pendant` / `earring` / `brooch` / `cufflink` / `necklace` / `bracelet` / `other`:
 *   scales the canonical mesh's primary extent cleanly to `targetDimensionMm` centered at (0,0,0).
 */
export function calibrateJewelryToMillimeters(
  meshRoot: THREE.Object3D,
  frame: CanonicalRingFrame,
  options: { category?: string; targetInnerDiameterMm?: number; targetDimensionMm?: number },
): RingCalibrationResult {
  const cat = (options.category || 'ring').toLowerCase();
  if (cat === 'ring') {
    return calibrateRingToMillimeters(meshRoot, frame, options.targetInnerDiameterMm ?? 17.35);
  }
  if (cat === 'bangle') {
    const wristMm = options.targetDimensionMm ?? DEFAULT_CATEGORY_DIMENSIONS_MM.bangle!.defaultMm;
    return calibrateRingToMillimeters(meshRoot, frame, wristMm);
  }

  meshRoot.updateMatrixWorld(true);
  const targetMm = options.targetDimensionMm ?? (DEFAULT_CATEGORY_DIMENSIONS_MM[cat]?.defaultMm ?? 25);

  const tmp = new THREE.Vector3();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  meshRoot.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const stride = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += stride) {
      tmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld).sub(frame.center).applyMatrix4(frame.toCanonical);
      if (tmp.x < minX) minX = tmp.x;
      if (tmp.x > maxX) maxX = tmp.x;
      if (tmp.y < minY) minY = tmp.y;
      if (tmp.y > maxY) maxY = tmp.y;
      if (tmp.z < minZ) minZ = tmp.z;
      if (tmp.z > maxZ) maxZ = tmp.z;
    }
  });

  const spanX = Number.isFinite(maxX - minX) ? maxX - minX : frame.maxExtent;
  const spanY = Number.isFinite(maxY - minY) ? maxY - minY : frame.maxExtent;
  const spanZ = Number.isFinite(maxZ - minZ) ? maxZ - minZ : frame.maxExtent * 0.3;
  const refSpanUnits = Math.max(spanX, spanY, frame.maxExtent, 1e-4);
  const mmPerUnit = targetMm / refSpanUnits;

  const translateToOrigin = new THREE.Matrix4().makeTranslation(-frame.center.x, -frame.center.y, -frame.center.z);
  const scaleToMm = new THREE.Matrix4().makeScale(mmPerUnit, mmPerUnit, mmPerUnit);
  const meshToMillimeters = new THREE.Matrix4()
    .multiply(scaleToMm)
    .multiply(frame.toCanonical)
    .multiply(translateToOrigin);

  return {
    targetInnerDiameterMm: targetMm,
    ringSizeUs: 0,
    measuredInnerDiameterUnits: Number(refSpanUnits.toFixed(5)),
    mmPerUnit: Number(mmPerUnit.toFixed(4)),
    fingerCenterCanonical: [0, 0, 0],
    meshToMillimeters,
    estimatedDimensionsMm: {
      widthX: Number((spanX * mmPerUnit).toFixed(2)),
      heightY: Number((spanY * mmPerUnit).toFixed(2)),
      depthZ: Number((spanZ * mmPerUnit).toFixed(2)),
    },
    calibrationSource: 'ring_size_target',
  };
}
