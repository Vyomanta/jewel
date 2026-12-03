import * as THREE from 'three';
import type { Analysis, Stone } from '../lab-schema';
import type { CanonicalRingFrame } from './ring-frame';
import type { ExtractedRingColors } from '../vision/color-extractor';

export type PlacedStone3D = {
  rotationQuaternion?: [number, number, number, number] | undefined;
  id: string;
  role: Stone['role'];
  cut: Stone['cut'];
  /** Position in canonical ring coordinates (center=0,0,0; X=shoulder, Y=crown, Z=hole). */
  position: [number, number, number];
  /** Outward surface normal (+Y of the gemstone aligns with this). */
  normal: [number, number, number];
  /** Optional in-plane yaw rotation (radians around `normal`) to align fancy cuts to rectangular/oval baskets. */
  yawRad?: number | undefined;
  /** Width, length, depth in canonical mesh units. */
  width: number;
  length: number;
  depth: number;
  /** Whether a raycast hit the reconstructed 3D metal surface at this location. */
  surfaceSnapped: boolean;
  /** Visual color hint (white diamond default, or colored gem hex if known). */
  color: string;
  /** Provenance: directly observed from photo or inferred via 3-gate 3D symmetry mirroring. */
  placementBasis: 'observed' | 'inferred_3d_mirror' | 'inferred_pattern';
};

export type SymmetryDecision = {
  shouldMirror: boolean;
  meshSymmetryScore: number;
  reason: string;
};

export type AssemblyQualityReport = {
  placedCount: number;
  surfaceSnappedCount: number;
  mirroredCount: number;
  detectedCavityCount: number;
  gate3Pass: boolean;
  symmetryDecision: SymmetryDecision;
  overlapPairs: [string, string][];
  floatingStoneIds: string[];
  physicalScaleKnown: boolean;
  manufacturingReady: false;
};

const ASYMMETRIC_SHANK_STYLES = new Set(['bypass', 'twisted', 'open']);
const ASYMMETRIC_KEYWORDS = ['asymmetric', 'toi et moi', 'toi-et-moi', 'bypass', 'wrap', 'one-sided', 'organic'];

/**
 * Gate 1 (Semantic + Occlusion): Decide from Vision Pass 1 evidence whether this
 * jewelry design is bilaterally symmetric with an occluded opposite side.
 * Strictly blocks intentionally asymmetric designs and fully-visible plain-opposite designs.
 */
export function evaluateVisionSymmetryGate(analysis?: Analysis | null): {
  allowed: boolean;
  reason: string;
} {
  if (!analysis) return { allowed: false, reason: 'No vision analysis available.' };

  if (analysis.ring.shankStyle && ASYMMETRIC_SHANK_STYLES.has(analysis.ring.shankStyle)) {
    return { allowed: false, reason: `Blocked: asymmetric shankStyle (${analysis.ring.shankStyle}).` };
  }

  const text = `${analysis.title} ${analysis.summary} ${analysis.ring.profile}`.toLowerCase();
  const matchedKeyword = ASYMMETRIC_KEYWORDS.find(kw => text.includes(kw));
  if (matchedKeyword) {
    return { allowed: false, reason: `Blocked: design description indicates asymmetric style ("${matchedKeyword}").` };
  }

  if (analysis.symmetry) {
    if (!analysis.symmetry.isBilaterallySymmetric) {
      return { allowed: false, reason: `Blocked by vision symmetry check: ${analysis.symmetry.reason}` };
    }
    if (analysis.symmetry.confidence < 0.65) {
      return { allowed: false, reason: `Blocked: low symmetry confidence (${analysis.symmetry.confidence.toFixed(2)}).` };
    }
    if (analysis.symmetry.occludedSide === 'none') {
      return { allowed: false, reason: 'Blocked: both sides are clearly visible in photo (no occluded side to infer).' };
    }
    return {
      allowed: true,
      reason: `Allowed: symmetric design (${analysis.symmetry.confidence.toFixed(2)}) with occluded ${analysis.symmetry.occludedSide} side.`,
    };
  }

  // Fallback for legacy sessions recorded before the explicit symmetry field existed.
  const hasSymPattern = (analysis.patterns ?? []).some(
    p => (p.type === 'bilateral_mirror' || p.type === 'radial' || p.type === 'halo_ring') && p.confidence >= 0.65,
  );
  if (hasSymPattern) {
    return { allowed: true, reason: 'Allowed (legacy fallback): high-confidence symmetric pattern detected.' };
  }
  return { allowed: false, reason: 'Blocked: no explicit symmetry/occlusion evidence in analysis.' };
}

/**
 * Gate 2 (3D Metal Geometry): Measure bilateral symmetry of the reconstructed 3D metal mesh
 * by checking whether sampled +X vertices have matching solid metal near (-x, y, z) on the -X side.
 */
export function measureMeshBilateralSymmetry(meshes: THREE.Object3D[], R: number): number {
  const posPts: THREE.Vector3[] = [];
  const negPts: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();

  for (const obj of meshes) {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) continue;
    const pos = obj.geometry.attributes.position;
    const stride = Math.max(1, Math.floor(pos.count / 2400));
    for (let i = 0; i < pos.count; i += stride) {
      tmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      if (tmp.x > R * 0.15) posPts.push(tmp.clone());
      else if (tmp.x < -R * 0.15) negPts.push(tmp.clone());
    }
  }

  if (posPts.length === 0 || negPts.length === 0) return 0;

  const sampleStep = Math.max(1, Math.floor(posPts.length / 64));
  const toleranceSq = Math.pow(Math.max(R * 0.28, 0.05), 2);
  let matched = 0;
  let total = 0;

  for (let i = 0; i < posPts.length; i += sampleStep) {
    const p = posPts[i]!;
    const mx = -p.x, my = p.y, mz = p.z;
    total++;
    for (let j = 0; j < negPts.length; j++) {
      const q = negPts[j]!;
      const dx = q.x - mx, dy = q.y - my, dz = q.z - mz;
      if (dx * dx + dy * dy + dz * dz <= toleranceSq) {
        matched++;
        break;
      }
    }
  }

  return total > 0 ? matched / total : 0;
}

/** Combined Gate 1 (Vision + Occlusion) + Gate 2 (3D Metal Symmetry) decision. */
export function evaluate3DSymmetryGate(
  meshes: THREE.Object3D[],
  frame: CanonicalRingFrame,
  analysis: Analysis,
): SymmetryDecision {
  const visionGate = evaluateVisionSymmetryGate(analysis);
  const meshSymmetryScore = Number(measureMeshBilateralSymmetry(meshes, frame.outerRadius).toFixed(3));
  if (!visionGate.allowed) {
    return { shouldMirror: false, meshSymmetryScore, reason: visionGate.reason };
  }
  if (meshSymmetryScore < 0.7) {
    return {
      shouldMirror: false,
      meshSymmetryScore,
      reason: `Blocked by 3D metal symmetry check (score ${meshSymmetryScore} < 0.70).`,
    };
  }
  return {
    shouldMirror: true,
    meshSymmetryScore,
    reason: `${visionGate.reason} 3D metal symmetry verified (${meshSymmetryScore}).`,
  };
}

function boxSpan(s: Stone): { w: number; h: number; cx: number; cy: number } {
  const [y0, x0, y1, x1] = s.box;
  return {
    w: Math.max(1, x1 - x0),
    h: Math.max(1, y1 - y0),
    cx: (x0 + x1) / 2,
    cy: (y0 + y1) / 2,
  };
}

function guessGemColor(stone: Stone, summary: string): string {
  const txt = `${stone.label} ${summary}`.toLowerCase();
  if (stone.role === 'center' || stone.role === 'accent') {
    if (/salt[\s-]*and[\s-]*pepper|grey\s*diamond|gray\s*diamond|black\s*diamond/.test(txt)) return '#7d8796';
    if (txt.includes('yellow') || txt.includes('citrine')) return '#ffe478';
    if (txt.includes('pink') || txt.includes('morganite') || txt.includes('tourmaline')) return '#f7a6c4';
    if (txt.includes('emerald') && !txt.includes('emerald cut')) return '#28a866';
    if (txt.includes('ruby')) return '#c81d45';
    if (txt.includes('sapphire') || txt.includes('blue') || txt.includes('topaz')) return '#2868d8';
  }
  return '#f4fbff';
}

/**
 * Raycast inward across a small Z fan to reliably hit curved or slightly off-center
 * shoulders and head mounts, returning the outermost surface hit along `direction`.
 */
function snapToSurface(
  raycaster: THREE.Raycaster,
  meshes: THREE.Object3D[],
  direction: THREE.Vector3,
  fallbackRadius: number,
  maxExtent: number,
  seatEmbed: number,
  zSpread = 0.08,
): { pos: THREE.Vector3; snapped: boolean } {
  const dir = direction.clone().normalize();
  const zOffsets = [0, -zSpread, zSpread, -zSpread * 2, zSpread * 2];
  let bestPoint: THREE.Vector3 | null = null;
  let bestProj = -Infinity;

  for (const dz of zOffsets) {
    const origin = dir.clone().multiplyScalar(maxExtent * 1.4).add(new THREE.Vector3(0, 0, dz * maxExtent));
    raycaster.set(origin, dir.clone().negate());
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      const p = hits[0]!.point;
      const proj = p.dot(dir);
      if (proj > bestProj) {
        bestProj = proj;
        bestPoint = p.clone();
      }
    }
  }

  if (bestPoint) {
    return { pos: bestPoint.addScaledVector(dir, -seatEmbed), snapped: true };
  }
  return { pos: dir.clone().multiplyScalar(fallbackRadius), snapped: false };
}

/** Raycast from outside the ring inward along `dir` toward `(originX, originY, zOffset)` to snap flush onto the metal surface. */
function snapToSurfaceAt(
  raycaster: THREE.Raycaster,
  meshes: THREE.Object3D[],
  dir: THREE.Vector3,
  originPoint: THREE.Vector3,
  fallbackRadius: number,
  maxExtent: number,
  seatEmbed: number,
): { pos: THREE.Vector3; normal: THREE.Vector3; snapped: boolean } {
  const unitDir = dir.clone().normalize();
  const rayStart = originPoint.clone().addScaledVector(unitDir, maxExtent * 1.4);
  const inward = unitDir.clone().negate();
  raycaster.set(rayStart, inward);
  const hits = raycaster.intersectObjects(meshes, true);
  if (hits.length > 0) {
    const hit = hits[0]!;
    const hitPos = hit.point.clone().addScaledVector(unitDir, -seatEmbed);
    let hitNormal = unitDir.clone();
    if (hit.face) {
      const nMat = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
      const wn = hit.face.normal.clone().applyMatrix3(nMat).normalize();
      if (wn.dot(unitDir) > 0.35) hitNormal = wn;
    }
    return { pos: hitPos, normal: hitNormal, snapped: true };
  }
  return {
    pos: originPoint.clone().addScaledVector(unitDir, fallbackRadius),
    normal: unitDir,
    snapped: false,
  };
}

type CrownBasketHole = {
  cx: number;
  cy: number;
  cz: number;
  wx: number;
  wz: number;
  cellCount: number;
};

type BasketMeasurement = {
  centerX: number;
  centerZ: number;
  prongTopY: number;
  basketBaseY: number;
  prongPlaneNormal: [number, number, number];
  centerYawRad: number;
  innerRadius: number;
  innerRadiusX: number;
  innerRadiusZ: number;
  outerRadius: number;
  haloOuterRadiusX: number;
  haloOuterRadiusZ: number;
  shankCenterY: number;
  shankOuterRadius: number;
  shankWidthZ: number;
  /** All enclosed 3D hollow basket openings detected on the crown, sorted largest-first (index 0 = center basket). */
  crownHoles: CrownBasketHole[];
};

export type DetectedCavitySeat = {
  x: number;
  y: number;
  z: number;
  normal: [number, number, number];
  diameter: number;
  angle: number;
};

/**
 * Gate 3 Dynamic 3D Drilled-Seat Cavity Detector:
 * Scans the crown/halo surface top-down with a raycast height-map outside the
 * center basket opening, locating real recessed circular holes (depth dips or
 * small enclosed voids surrounded by a higher metal rim) directly on the 3D mesh.
 */
export function detectCrownCavitySeats(
  raycaster: THREE.Raycaster,
  meshes: THREE.Object3D[],
  geom: BasketMeasurement,
  maxExtent: number,
  gridSize = 37,
): DetectedCavitySeat[] {
  const spanX = Math.max(geom.outerRadius * 2.1, geom.shankOuterRadius * 0.65);
  const spanZ = Math.max(geom.outerRadius * 2.1, geom.shankOuterRadius * 0.65);
  const stepX = (spanX * 2) / (gridSize - 1);
  const stepZ = (spanZ * 2) / (gridSize - 1);
  const startY = geom.prongTopY + maxExtent * 0.5;
  const minMetalY = geom.basketBaseY - maxExtent * 0.08;
  const down = new THREE.Vector3(0, -1, 0);

  const heights = new Float32Array(gridSize * gridSize).fill(NaN);
  const hitsMetal = new Uint8Array(gridSize * gridSize);

  for (let iz = 0; iz < gridSize; iz++) {
    const z = geom.centerZ - spanZ + iz * stepZ;
    for (let ix = 0; ix < gridSize; ix++) {
      const x = geom.centerX - spanX + ix * stepX;
      const dx = x - geom.centerX;
      const dz = z - geom.centerZ;
      const normCenter =
        (dx * dx) / Math.max(geom.innerRadiusX * geom.innerRadiusX, 1e-6) +
        (dz * dz) / Math.max(geom.innerRadiusZ * geom.innerRadiusZ, 1e-6);
      if (normCenter < 1.04) continue; // Inside center stone opening

      raycaster.set(new THREE.Vector3(x, startY, z), down);
      const hits = raycaster.intersectObjects(meshes, true);
      if (hits.length > 0 && hits[0]!.point.y >= minMetalY) {
        const idx = iz * gridSize + ix;
        heights[idx] = hits[0]!.point.y;
        hitsMetal[idx] = 1;
      }
    }
  }

  // Classify cavity cells: require genuine drilled recess depth (>= 1.2% of ring extent) so smooth rims fall back cleanly
  const isCavity = new Uint8Array(gridSize * gridSize);
  const depthThresh = Math.max(maxExtent * 0.012, 0.008);

  for (let iz = 2; iz < gridSize - 2; iz++) {
    for (let ix = 2; ix < gridSize - 2; ix++) {
      const idx = iz * gridSize + ix;
      let rimSum = 0;
      let rimCount = 0;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) < 2 && Math.abs(dz) < 2) continue;
          const nIdx = (iz + dz) * gridSize + (ix + dx);
          if (hitsMetal[nIdx]) {
            rimSum += heights[nIdx]!;
            rimCount++;
          }
        }
      }
      if (rimCount < 8) continue;
      const rimY = rimSum / rimCount;
      if (hitsMetal[idx]) {
        if (rimY - heights[idx]! >= depthThresh) {
          isCavity[idx] = 1;
        }
      } else if (rimCount >= 11) {
        // Enclosed through-hole surrounded on almost all sides by halo metal rim
        isCavity[idx] = 1;
        heights[idx] = rimY - depthThresh;
      }
    }
  }

  // Cluster connected cavity cells into distinct 3D hole centers
  const visited = new Uint8Array(gridSize * gridSize);
  const cavities: DetectedCavitySeat[] = [];

  for (let iz = 2; iz < gridSize - 2; iz++) {
    for (let ix = 2; ix < gridSize - 2; ix++) {
      const startIdx = iz * gridSize + ix;
      if (!isCavity[startIdx] || visited[startIdx]) continue;

      const queue = [startIdx];
      visited[startIdx] = 1;
      let sumX = 0, sumY = 0, sumZ = 0;
      let minCx = ix, maxCx = ix, minCz = iz, maxCz = iz;
      let count = 0;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cz = Math.floor(cur / gridSize);
        const cx = cur % gridSize;
        sumX += geom.centerX - spanX + cx * stepX;
        sumY += heights[cur]!;
        sumZ += geom.centerZ - spanZ + cz * stepZ;
        if (cx < minCx) minCx = cx;
        if (cx > maxCx) maxCx = cx;
        if (cz < minCz) minCz = cz;
        if (cz > maxCz) maxCz = cz;
        count++;

        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const nx = cx + dx, nz = cz + dz;
            if (nx < 1 || nx >= gridSize - 1 || nz < 1 || nz >= gridSize - 1) continue;
            const nIdx = nz * gridSize + nx;
            if (isCavity[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      // Filter out single-pixel noise, giant voids, or off-halo shoulder dimples
      if (count < 2 || count > 26) continue;
      const hx = sumX / count;
      const hy = sumY / count;
      const hz = sumZ / count;
      const radialDist = Math.hypot(hx - geom.centerX, hz - geom.centerZ);
      if (radialDist < geom.innerRadius * 1.05 || radialDist > geom.outerRadius * 1.85) continue;
      const diam = Math.max((maxCx - minCx + 1) * stepX, (maxCz - minCz + 1) * stepZ);
      if (diam > geom.outerRadius * 0.75) continue;

      cavities.push({
        x: hx,
        y: hy,
        z: hz,
        normal: geom.prongPlaneNormal,
        diameter: diam,
        angle: Math.atan2(hz - geom.centerZ, hx - geom.centerX),
      });
    }
  }

  cavities.sort((a, b) => a.angle - b.angle);
  return cavities;
}

/** Measure the actual 3D hollow prong basket, collar, and shank geometry from the canonical ring mesh. */
function measureRingAndBasket(meshes: THREE.Object3D[], R: number): BasketMeasurement {
  const tmp = new THREE.Vector3();
  const allPts: THREE.Vector3[] = [];
  for (const obj of meshes) {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) continue;
    const pos = obj.geometry.attributes.position;
    const stride = Math.max(1, Math.floor(pos.count / 14000));
    for (let i = 0; i < pos.count; i += stride) {
      tmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      allPts.push(tmp.clone());
    }
  }
  if (allPts.length < 16) {
    return {
      centerX: 0,
      centerZ: 0,
      prongTopY: R * 1.15,
      basketBaseY: R * 0.85,
      prongPlaneNormal: [0, 1, 0],
      centerYawRad: 0,
      innerRadius: R * 0.26,
      innerRadiusX: R * 0.26,
      innerRadiusZ: R * 0.26,
      outerRadius: R * 0.32,
      haloOuterRadiusX: R * 0.44,
      haloOuterRadiusZ: R * 0.44,
      shankCenterY: 0,
      shankOuterRadius: R,
      shankWidthZ: R * 0.22,
      crownHoles: [],
    };
  }

  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  const shoulderZs: number[] = [];
  for (const p of allPts) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (Math.abs(p.x) > R * 0.55 && p.y > -R * 0.3 && p.y < R * 0.7) {
      shoulderZs.push(Math.abs(p.z));
    }
  }

  const shankOuterRadius = Math.max((maxX - minX) / 2, R * 0.7);
  // True finger-hole center Y: bottom outer shank is at minY, so ring circle center is minY + shankOuterRadius
  const shankCenterY = minY + shankOuterRadius;
  shoulderZs.sort((a, b) => a - b);
  const shankWidthZ = shoulderZs.length > 10 ? shoulderZs[Math.floor(shoulderZs.length * 0.9)]! * 2 : R * 0.22;

  // Head/basket vertices: top 30% of ring height around the crown (captures tilted halos completely)
  const headCutY = maxY - (maxY - minY) * 0.30;
  const headPts = allPts.filter(p => p.y >= headCutY && Math.abs(p.x) < shankOuterRadius * 0.58);

  if (headPts.length < 12) {
    return {
      centerX: 0,
      centerZ: 0,
      prongTopY: maxY,
      basketBaseY: maxY - R * 0.25,
      prongPlaneNormal: [0, 1, 0],
      centerYawRad: 0,
      innerRadius: R * 0.26,
      innerRadiusX: R * 0.26,
      innerRadiusZ: R * 0.26,
      outerRadius: R * 0.32,
      haloOuterRadiusX: R * 0.44,
      haloOuterRadiusZ: R * 0.44,
      shankCenterY,
      shankOuterRadius,
      shankWidthZ,
      crownHoles: [],
    };
  }

  const ys = headPts.map(p => p.y).sort((a, b) => a - b);
  const prongTopY = ys[Math.floor(ys.length * 0.98)]!;
  const basketBaseY = ys[Math.floor(ys.length * 0.12)]!;

  // Fit the crown's true 3D bounding box (robust even when the halo/head is tilted 15-30 deg!)
  let hMinX = Infinity, hMaxX = -Infinity, hMinZ = Infinity, hMaxZ = -Infinity;
  for (const p of headPts) {
    if (p.x < hMinX) hMinX = p.x;
    if (p.x > hMaxX) hMaxX = p.x;
    if (p.z < hMinZ) hMinZ = p.z;
    if (p.z > hMaxZ) hMaxZ = p.z;
  }
  let cx = (hMinX + hMaxX) / 2;
  let cz = (hMinZ + hMaxZ) / 2;
  let avgTipY = (prongTopY + basketBaseY) * 0.5 + (prongTopY - basketBaseY) * 0.32;
  let prongPlaneNormal: [number, number, number] = [0, 1, 0];
  let innerRadiusX = Math.max(R * 0.14, ((hMaxX - hMinX) / 2) * 0.56);
  let innerRadiusZ = Math.max(R * 0.14, ((hMaxZ - hMinZ) / 2) * 0.56);
  let prongTipRadius = (innerRadiusX + innerRadiusZ) / 2;

  // Dynamic 3D Hollow Crown Basket Detector (41x41 fine grid):
  // Scan top-down over the crown bounding box to find ALL contiguous empty voids
  // surrounded by crown metal (index 0 = center basket, index 1.. = cluster/tiara baskets).
  const rc = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const grid = 41;
  const spanX = Math.max((hMaxX - hMinX) * 0.62, R * 0.40);
  const spanZ = Math.max((hMaxZ - hMinZ) * 0.62, R * 0.40);
  const stepX = (spanX * 2) / (grid - 1);
  const stepZ = (spanZ * 2) / (grid - 1);
  const startY = maxY + R * 0.6;
  const crownFloorY = Math.max(shankCenterY + shankOuterRadius * 0.45, basketBaseY - R * 0.12);
  const isMetal = new Uint8Array(grid * grid);
  const hitYs = new Float32Array(grid * grid).fill(NaN);
  const gridOriginX = cx - spanX;
  const gridOriginZ = cz - spanZ;

  for (let iz = 0; iz < grid; iz++) {
    const z = gridOriginZ + iz * stepZ;
    for (let ix = 0; ix < grid; ix++) {
      const x = gridOriginX + ix * stepX;
      rc.set(new THREE.Vector3(x, startY, z), down);
      const hits = rc.intersectObjects(meshes, true);
      if (hits.length > 0 && hits[0]!.point.y >= crownFloorY) {
        const idx = iz * grid + ix;
        isMetal[idx] = 1;
        hitYs[idx] = hits[0]!.point.y;
      }
    }
  }

  // Flood-fill exterior empty space from the grid border so only ENCLOSED hollow openings remain
  const exterior = new Uint8Array(grid * grid);
  const extQ: number[] = [];
  for (let i = 0; i < grid; i++) {
    for (const [ix, iz] of [[i, 0], [i, grid - 1], [0, i], [grid - 1, i]] as const) {
      const idx = iz * grid + ix;
      if (!isMetal[idx] && !exterior[idx]) {
        exterior[idx] = 1;
        extQ.push(idx);
      }
    }
  }
  while (extQ.length > 0) {
    const cur = extQ.pop()!;
    const ciz = Math.floor(cur / grid), cix = cur % grid;
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = cix + dx, nz = ciz + dz;
      if (nx < 0 || nx >= grid || nz < 0 || nz >= grid) continue;
      const nIdx = nz * grid + nx;
      if (!isMetal[nIdx] && !exterior[nIdx]) {
        exterior[nIdx] = 1;
        extQ.push(nIdx);
      }
    }
  }

  // Find ALL enclosed hollow basket openings (largest = center seat, others = cluster/tiara baskets)
  const seen = new Uint8Array(grid * grid);
  const allComponents: number[][] = [];
  for (let idx = 0; idx < grid * grid; idx++) {
    if (isMetal[idx] || exterior[idx] || seen[idx]) continue;
    const comp: number[] = [];
    const q = [idx];
    seen[idx] = 1;
    while (q.length > 0) {
      const cur = q.pop()!;
      comp.push(cur);
      const ciz = Math.floor(cur / grid), cix = cur % grid;
      for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = cix + dx, nz = ciz + dz;
        if (nx < 0 || nx >= grid || nz < 0 || nz >= grid) continue;
        const nIdx = nz * grid + nx;
        if (!isMetal[nIdx] && !exterior[nIdx] && !seen[nIdx]) {
          seen[nIdx] = 1;
          q.push(nIdx);
        }
      }
    }
    if (comp.length >= 3) allComponents.push(comp);
  }
  allComponents.sort((a, b) => b.length - a.length);
  const bestHole: number[] = allComponents[0] ?? [];
  const crownHoles: CrownBasketHole[] = allComponents.map(comp => {
    let sx = 0, sz = 0, mnX = Infinity, mxX = -Infinity, mnZ = Infinity, mxZ = -Infinity;
    let rimYSum = 0, rimYCnt = 0;
    for (const c of comp) {
      const ciz = Math.floor(c / grid), cix = c % grid;
      const x = gridOriginX + cix * stepX;
      const z = gridOriginZ + ciz * stepZ;
      sx += x; sz += z;
      if (x < mnX) mnX = x; if (x > mxX) mxX = x;
      if (z < mnZ) mnZ = z; if (z > mxZ) mxZ = z;
      for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = cix + dx, nz = ciz + dz;
        if (nx < 0 || nx >= grid || nz < 0 || nz >= grid) continue;
        const ni = nz * grid + nx;
        if (isMetal[ni] && Number.isFinite(hitYs[ni]!)) {
          rimYSum += hitYs[ni]!;
          rimYCnt++;
        }
      }
    }
    return {
      cx: (sx / comp.length) * 0.6 + ((mnX + mxX) / 2) * 0.4,
      cy: rimYCnt > 0 ? rimYSum / rimYCnt : avgTipY,
      cz: (sz / comp.length) * 0.6 + ((mnZ + mxZ) / 2) * 0.4,
      wx: mxX - mnX + stepX,
      wz: mxZ - mnZ + stepZ,
      cellCount: comp.length,
    };
  });

  let haloOuterRadiusX = Math.max((hMaxX - hMinX) / 2, innerRadiusX * 1.45);
  let haloOuterRadiusZ = Math.max((hMaxZ - hMinZ) / 2, innerRadiusZ * 1.45);
  let centerYawRad = 0;

  if (bestHole.length >= 6) {
    let minHx = Infinity, maxHx = -Infinity, minHz = Infinity, maxHz = -Infinity;
    let sumHx = 0, sumHz = 0;
    const rimPts: THREE.Vector3[] = [];
    const rimSeen = new Uint8Array(grid * grid);
    for (const idx of bestHole) {
      const iz = Math.floor(idx / grid), ix = idx % grid;
      const x = gridOriginX + ix * stepX;
      const z = gridOriginZ + iz * stepZ;
      sumHx += x;
      sumHz += z;
      if (x < minHx) minHx = x;
      if (x > maxHx) maxHx = x;
      if (z < minHz) minHz = z;
      if (z > maxHz) maxHz = z;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = ix + dx, nz = iz + dz;
          if (nx < 0 || nx >= grid || nz < 0 || nz >= grid) continue;
          const nIdx = nz * grid + nx;
          if (isMetal[nIdx] && !rimSeen[nIdx]) {
            rimSeen[nIdx] = 1;
            rimPts.push(new THREE.Vector3(gridOriginX + nx * stepX, hitYs[nIdx]!, gridOriginZ + nz * stepZ));
          }
        }
      }
    }
    const meanX = sumHx / bestHole.length;
    const meanZ = sumHz / bestHole.length;
    const bboxX = (minHx + maxHx) / 2;
    const bboxZ = (minHz + maxHz) / 2;
    cx = meanX * 0.6 + bboxX * 0.4;
    cz = meanZ * 0.6 + bboxZ * 0.4;
    innerRadiusX = Math.max(R * 0.14, (maxHx - minHx + stepX) / 2);
    innerRadiusZ = Math.max(R * 0.14, (maxHz - minHz + stepZ) / 2);

    // 2D PCA on the hollow center opening to align rectangular/oval/cushion stone yaw & true rotated span
    let cxx = 0, czz = 0, cxz = 0;
    for (const idx of bestHole) {
      const iz = Math.floor(idx / grid), ix = idx % grid;
      const dx = gridOriginX + ix * stepX - cx;
      const dz = gridOriginZ + iz * stepZ - cz;
      cxx += dx * dx;
      czz += dz * dz;
      cxz += dx * dz;
    }
    const tr = cxx + czz;
    const diff = cxx - czz;
    const disc = Math.sqrt(diff * diff + 4 * cxz * cxz);
    const l1 = (tr + disc) * 0.5;
    const l2 = Math.max(1e-9, (tr - disc) * 0.5);
    if (l1 / l2 > 1.15) {
      // Major eigenvector (ux, uz) aligns with gemstone local +Z (length)
      let ux = Math.abs(cxz) > 1e-8 ? l1 - czz : (cxx >= czz ? 1 : 0);
      let uz = Math.abs(cxz) > 1e-8 ? cxz : (cxx >= czz ? 0 : 1);
      const uLen = Math.hypot(ux, uz) || 1;
      ux /= uLen;
      uz /= uLen;
      if (uz < 0) { ux = -ux; uz = -uz; }
      centerYawRad = Math.atan2(ux, uz);
      // Minor axis is perpendicular: (vx, vz) = (uz, -ux)
      const vx = uz, vz = -ux;
      let minMaj = Infinity, maxMaj = -Infinity, minMin = Infinity, maxMin = -Infinity;
      for (const idx of bestHole) {
        const iz = Math.floor(idx / grid), ix = idx % grid;
        const dx = gridOriginX + ix * stepX - cx;
        const dz = gridOriginZ + iz * stepZ - cz;
        const pMaj = dx * ux + dz * uz;
        const pMin = dx * vx + dz * vz;
        if (pMaj < minMaj) minMaj = pMaj;
        if (pMaj > maxMaj) maxMaj = pMaj;
        if (pMin < minMin) minMin = pMin;
        if (pMin > maxMin) maxMin = pMin;
      }
      const rotHalfMin = Math.max(R * 0.14, (maxMin - minMin + Math.min(stepX, stepZ)) / 2);
      const rotHalfMaj = Math.max(R * 0.14, (maxMaj - minMaj + Math.max(stepX, stepZ)) / 2);
      innerRadiusX = rotHalfMin;
      innerRadiusZ = rotHalfMaj;
    }
    prongTipRadius = (innerRadiusX + innerRadiusZ) / 2;

    // Measure the true 3D outer halo metal rim radius radially from (cx, cz) across non-shank directions
    const sampleGridMetal = (x: number, z: number): boolean => {
      const ix = Math.round((x - gridOriginX) / stepX);
      const iz = Math.round((z - gridOriginZ) / stepZ);
      if (ix < 0 || ix >= grid || iz < 0 || iz >= grid) return false;
      return isMetal[iz * grid + ix] === 1;
    };
    const outerRadiiX: number[] = [];
    const outerRadiiZ: number[] = [];
    const radialStep = Math.min(stepX, stepZ) * 0.5;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const cosA = Math.cos(a), sinA = Math.sin(a);
      // Skip ±18° around the X shank axis where the band merges into the halo
      if (Math.abs(sinA) < 0.30) continue;
      let sawRim = false;
      let lastMetalR = prongTipRadius;
      for (let r = prongTipRadius * 0.6; r <= Math.max(spanX, spanZ); r += radialStep) {
        const hit = sampleGridMetal(cx + cosA * r, cz + sinA * r);
        if (hit) {
          sawRim = true;
          lastMetalR = r;
        } else if (sawRim) {
          break;
        }
      }
      if (sawRim && lastMetalR > prongTipRadius * 1.08) {
        if (Math.abs(cosA) >= Math.abs(sinA)) outerRadiiX.push(lastMetalR);
        else outerRadiiZ.push(lastMetalR);
      }
    }
    const medianOf = (arr: number[], fallback: number) => {
      if (arr.length === 0) return fallback;
      arr.sort((a, b) => a - b);
      return arr[Math.floor(arr.length / 2)]!;
    };
    const medZ = medianOf(outerRadiiZ, innerRadiusZ * 1.48);
    const medX = medianOf(outerRadiiX, medZ * (innerRadiusX / Math.max(innerRadiusZ, 1e-4)));
    haloOuterRadiusZ = Math.max(innerRadiusZ * 1.15, medZ);
    haloOuterRadiusX = Math.max(innerRadiusX * 1.15, medX);

    if (rimPts.length >= 6) {
      avgTipY = rimPts.reduce((s, p) => s + p.y, 0) / rimPts.length;
      // Fit least-squares plane y = a*(x-cx) + b*(z-cz) + avgTipY to the surrounding rim so center stone matches halo tilt!
      let sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0;
      for (const p of rimPts) {
        const dx = p.x - cx, dz = p.z - cz, dy = p.y - avgTipY;
        sxx += dx * dx; szz += dz * dz; sxz += dx * dz; sxy += dx * dy; szy += dz * dy;
      }
      const det = sxx * szz - sxz * sxz;
      if (Math.abs(det) > 1e-8) {
        const a = (szz * sxy - sxz * szy) / det;
        const b = (sxx * szy - sxz * sxy) / det;
        const n = new THREE.Vector3(-a, 1, -b).normalize();
        if (n.y > 0.72) {
          // Cap extreme local basket-wall tilt to <= 22 deg so cluster/tiara overhangs don't tip the center stone sideways
          const minNy = 0.927;
          if (n.y < minNy) {
            const horizLen = Math.hypot(n.x, n.z) || 1;
            const maxHoriz = Math.sqrt(1 - minNy * minNy);
            n.set((n.x / horizLen) * maxHoriz, minNy, (n.z / horizLen) * maxHoriz).normalize();
          }
          prongPlaneNormal = [n.x, n.y, n.z];
        }
      }
    }
  }
  const innerRadius = Math.max(R * 0.14, prongTipRadius);
  const outerRadius = Math.max(innerRadius * 1.08, prongTipRadius * 1.12);

  return {
    centerX: cx,
    centerZ: cz,
    prongTopY: avgTipY,
    basketBaseY,
    prongPlaneNormal,
    centerYawRad,
    innerRadius,
    innerRadiusX,
    innerRadiusZ,
    outerRadius,
    haloOuterRadiusX,
    haloOuterRadiusZ,
    shankCenterY,
    shankOuterRadius,
    shankWidthZ,
    crownHoles,
  };
}

/**
 * Detect actual 3D drilled pavé pocket centers along the upper shoulder shank
 * by finding radial surface depth dips below the smooth local shank profile.
 */
function detectShankPocketAngles(
  raycaster: THREE.Raycaster,
  meshes: THREE.Object3D[],
  geom: ReturnType<typeof measureRingAndBasket>,
  maxExtent: number,
  side: -1 | 1,
  startAngle: number,
  endAngle: number,
  minSepRad: number,
): Array<{ theta: number; smoothR: number }> {
  const step = 0.018;
  const origin = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ);
  const samples: Array<{ theta: number; r: number }> = [];
  for (let a = startAngle; a <= endAngle; a += step) {
    const theta = side * a;
    const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
    const snap = snapToSurfaceAt(raycaster, meshes, dir, origin, geom.shankOuterRadius, maxExtent, 0);
    if (!snap.snapped) continue;
    const r = snap.pos.distanceTo(origin);
    samples.push({ theta: a, r });
  }
  if (samples.length < 7) return [];

  const dips: Array<{ theta: number; dip: number; smoothR: number }> = [];
  for (let i = 2; i < samples.length - 2; i++) {
    const neighbors: number[] = [];
    for (let k = Math.max(0, i - 4); k <= Math.min(samples.length - 1, i + 4); k++) {
      if (k !== i) neighbors.push(samples[k]!.r);
    }
    neighbors.sort((a, b) => a - b);
    const smoothR = neighbors[Math.floor(neighbors.length * 0.85)]!;
    const dip = smoothR - samples[i]!.r;
    dips.push({ theta: samples[i]!.theta, dip, smoothR });
  }

  const threshold = Math.max(geom.shankOuterRadius * 0.010, maxExtent * 0.005);
  const peaks: Array<{ theta: number; dip: number; smoothR: number }> = [];
  for (let i = 1; i < dips.length - 1; i++) {
    const cur = dips[i]!;
    if (cur.dip >= threshold && cur.dip > dips[i - 1]!.dip && cur.dip >= dips[i + 1]!.dip) {
      peaks.push(cur);
    }
  }
  // Greedy non-maximum suppression by dip strength so each physical drilled hole gets 1 centered stone
  peaks.sort((a, b) => b.dip - a.dip);
  const chosen: Array<{ theta: number; smoothR: number }> = [];
  for (const p of peaks) {
    if (chosen.every(c => Math.abs(c.theta - p.theta) >= minSepRad)) {
      chosen.push({ theta: p.theta, smoothR: p.smoothR });
    }
  }
  chosen.sort((a, b) => a.theta - b.theta);
  return chosen;
}

/**
 * Scan the actual 3D shank along `side` (-1 left, +1 right) to detect the exact angle
 * where a recessed pavé channel ends (where center radius catches up to the outer side rails).
 */
function detectChannelEndAngle(
  raycaster: THREE.Raycaster,
  meshes: THREE.Object3D[],
  geom: BasketMeasurement,
  maxExtent: number,
  side: -1 | 1,
  startAngle: number,
  fallbackEndAngle: number,
): number {
  const railZ = geom.shankWidthZ * 0.34;
  let sawRecess = false;
  let lastRecessAngle = startAngle;

  for (let deg = Math.ceil((startAngle * 180) / Math.PI); deg <= 125; deg += 4) {
    const theta = side * ((deg * Math.PI) / 180);
    const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
    const cOrig = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ);
    const lOrig = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ - railZ);
    const rOrig = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ + railZ);

    const hc = snapToSurfaceAt(raycaster, meshes, dir, cOrig, geom.shankOuterRadius, maxExtent, 0);
    const hl = snapToSurfaceAt(raycaster, meshes, dir, lOrig, geom.shankOuterRadius, maxExtent, 0);
    const hr = snapToSurfaceAt(raycaster, meshes, dir, rOrig, geom.shankOuterRadius, maxExtent, 0);
    if (!hc.snapped || !hl.snapped || !hr.snapped) continue;

    const rc = hc.pos.clone().sub(cOrig).dot(dir);
    const rl = hl.pos.clone().sub(lOrig).dot(dir);
    const rr = hr.pos.clone().sub(rOrig).dot(dir);
    const recessDepth = Math.min(rl, rr) - rc;

    if (recessDepth > geom.shankOuterRadius * 0.012) {
      sawRecess = true;
      lastRecessAngle = (deg * Math.PI) / 180;
    } else if (sawRecess && (deg * Math.PI) / 180 - lastRecessAngle > 0.12) {
      return Math.max(startAngle + 0.35, Math.min(2.05, lastRecessAngle));
    }
  }
  return sawRecess ? Math.max(startAngle + 0.35, Math.min(2.05, lastRecessAngle)) : fallbackEndAngle;
}

/**
 * Automatically place all detected gemstones onto a canonically aligned 3D ring mesh
 * using raycast surface snapping and role-aware arrangement (center, shoulder, halo, pavé, eternity, inner accent).
 */
export function placeStonesOnRingMesh(
  canonicalMeshRoot: THREE.Object3D,
  frame: CanonicalRingFrame,
  analysis: Analysis,
  extractedColors?: ExtractedRingColors,
): { placed: PlacedStone3D[]; quality: AssemblyQualityReport } {
  canonicalMeshRoot.updateMatrixWorld(true);
  const meshes: THREE.Object3D[] = [];
  canonicalMeshRoot.traverse(o => { if (o instanceof THREE.Mesh) meshes.push(o); });

  const raycaster = new THREE.Raycaster();
  const R = frame.outerRadius;
  const placed: PlacedStone3D[] = [];

  const stones = analysis.stones;
  const emptyDecision: SymmetryDecision = { shouldMirror: false, meshSymmetryScore: 0, reason: 'No stones to mirror.' };
  if (stones.length === 0) {
    return {
      placed,
      quality: {
        placedCount: 0,
        surfaceSnappedCount: 0,
        mirroredCount: 0,
        detectedCavityCount: 0,
        gate3Pass: false,
        symmetryDecision: emptyDecision,
        overlapPairs: [],
        floatingStoneIds: [],
        physicalScaleKnown: false,
        manufacturingReady: false,
      },
    };
  }

  const colorFor = (s: Stone) => {
    // Small halo/pave melee stones reflect surrounding rose/yellow gold and dark backdrops;
    // keep them crisp white diamonds unless Vision explicitly labels them as colored gemstones.
    if (s.role === 'halo' || s.role === 'pave') {
      const explicitColor = guessGemColor(s, '');
      return explicitColor !== '#f4fbff' ? explicitColor : '#f4fbff';
    }
    const extracted = extractedColors?.stoneColors[s.id];
    if (extracted) {
      // Ignore muddy dark-brown reflection artifacts on colorless center diamonds
      const [r, g, b] = extracted.rgb;
      const maxC = Math.max(r, g, b), minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const looksLikeWhiteReflection = sat < 0.32 || (r > g && g > b && maxC < 165);
      if (!looksLikeWhiteReflection) return extracted.hex;
    }
    return guessGemColor(s, analysis.summary);
  };

  // Universal Category-Aware Gate 3 Dispatch across all 5 topology strategies:
  const cat = analysis.category;
  const sub = analysis.jewelry?.subType ?? '';
  if (cat === 'bangle' || (cat === 'bracelet' && !['tennis', 'link_bracelet', 'charm_bracelet'].includes(sub)) || (cat === 'earring' && (sub === 'hoop' || sub === 'huggie'))) {
    return placeStonesOnCurvedArcMesh(meshes, frame, analysis, stones, colorFor, raycaster, emptyDecision);
  }
  if (
    cat === 'necklace' ||
    cat === 'bracelet' ||
    (cat === 'earring' && (sub === 'drop' || sub === 'chandelier')) ||
    (cat === 'brooch' && sub === 'bar_pin')
  ) {
    return placeStonesOnLinearOrDropMesh(meshes, frame, analysis, stones, colorFor, raycaster, emptyDecision);
  }
  if (cat !== 'ring') {
    return placeStonesOnFrontalJewelryMesh(meshes, frame, analysis, stones, colorFor, raycaster, emptyDecision);
  }

  // Reference scale & exact 3D hollow basket measurements from the actual mesh
  const geom = measureRingAndBasket(meshes, R);
  const basketHeight = Math.max(geom.prongTopY - geom.basketBaseY, R * 0.16);
  const shankCenter = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ);

  // Special case: Eternity / Wedding Band (no dominant center stone — uniform stones around band arc)
  const hasExplicitCenter = stones.some(s => s.role === 'center');
  const isEternityBand =
    analysis.ring.shankStyle === 'eternity' ||
    (!hasExplicitCenter && stones.length >= 5);

  if (isEternityBand) {
    const isFull = /full\s*eternity|360/i.test(`${analysis.title} ${analysis.summary}`) || stones.length >= 16;
    const totalArc = isFull ? Math.PI * 2 : Math.PI * 1.15;
    const count = Math.min(stones.length, isFull ? 28 : 16);
    const meleeW = Math.min(geom.shankWidthZ * 0.72, ((totalArc * geom.shankOuterRadius) / Math.max(4, count)) * 0.86);
    const meleeD = meleeW * 0.62;
    for (let i = 0; i < count; i++) {
      const s = stones[i]!;
      const theta = isFull
        ? (i / count) * Math.PI * 2
        : -totalArc / 2 + (count > 1 ? (i / (count - 1)) * totalArc : 0);
      const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
      const snap = snapToSurfaceAt(raycaster, meshes, dir, shankCenter, geom.shankOuterRadius, frame.maxExtent, -meleeD * 0.04);
      placed.push({
        id: s.id,
        role: s.role,
        cut: s.cut === 'unknown' ? 'round' : s.cut,
        position: [snap.pos.x, snap.pos.y, snap.pos.z],
        normal: [snap.normal.x, snap.normal.y, snap.normal.z],
        width: meleeW,
        length: meleeW,
        depth: meleeD,
        surfaceSnapped: snap.snapped,
        color: colorFor(s),
        placementBasis: 'observed',
      });
    }
    const quality = checkAssemblyQuality(placed, emptyDecision);
    return { placed, quality };
  }

  const centerStone = stones.find(s => s.role === 'center') ?? stones.reduce((a, b) => {
    const sa = boxSpan(a), sb = boxSpan(b);
    return sa.w * sa.h >= sb.w * sb.h ? a : b;
  });
  const centerSpan = boxSpan(centerStone);

  // Size center diamond snugly inside the 4 prong tips (zero side gap, never covering the prongs!)
  const isFancyCut = centerStone.cut !== 'round' && centerStone.cut !== 'unknown';
  const centerAspect = centerSpan.h / Math.max(centerSpan.w, 1);
  const isNearCircular2D = centerAspect >= 0.84 && centerAspect <= 1.18;
  const maxInnerR = Math.max(geom.innerRadiusX, geom.innerRadiusZ, geom.innerRadius);
  let centerWidth: number;
  let centerLength: number;
  if (!isFancyCut || isNearCircular2D) {
    // Near-round center stones (round, cushion, near-round oval): anchor to full unobstructed basket diameter
    // so overhanging adjacent cluster/tiara baskets never squeeze the center stone into a skinny slit.
    const fullDiam = Math.min(Math.max(geom.outerRadius * 2.26, maxInnerR * 2.24), Math.max(maxInnerR * 2.18, R * 0.28));
    centerWidth = fullDiam;
    centerLength = isFancyCut ? fullDiam * Math.min(1.16, Math.max(0.88, centerAspect)) : fullDiam;
  } else {
    const measuredW = Math.min(geom.outerRadius * 2.18, Math.max(geom.innerRadiusX * 2.22, maxInnerR * 1.45, R * 0.28));
    const measuredL = Math.min(geom.outerRadius * 2.26, Math.max(geom.innerRadiusZ * 2.18, maxInnerR * 1.45, R * 0.28));
    centerWidth = measuredW;
    centerLength = measuredL;
  }
  const centerDepth = Math.min(centerWidth, centerLength) * 0.60;

  // 1. Seat center stone dead-center inside the 4 measured prong tips, tilted to the exact rim plane normal.
  //    Only apply yaw for genuinely elongated diagonal/angled settings (> 20°).
  const pNorm = new THREE.Vector3(...geom.prongPlaneNormal).normalize();
  const centerPos = new THREE.Vector3(geom.centerX, geom.prongTopY, geom.centerZ).addScaledVector(pNorm, -centerDepth * 0.06);
  const appliedYaw = isFancyCut && !isNearCircular2D && Math.abs(geom.centerYawRad) > 0.35 ? geom.centerYawRad : 0;
  placed.push({
    id: centerStone.id,
    role: centerStone.role,
    cut: centerStone.cut,
    position: [centerPos.x, centerPos.y, centerPos.z],
    normal: [pNorm.x, pNorm.y, pNorm.z],
    yawRad: appliedYaw,
    width: centerWidth,
    length: centerLength,
    depth: centerDepth,
    surfaceSnapped: true,
    color: colorFor(centerStone),
    placementBasis: 'observed',
  });

  // Deduplicate any extra Pass-2 center stones and separate true side stones from pavé shoulder rows
  const others = stones.filter(s => s.id !== centerStone.id && s.role !== 'center');
  const rawShoulders = others.filter(s => s.role === 'shoulder');
  const rawPaves = others.filter(s => s.role === 'pave');
  const isPaveLabel = (s: Stone) => /pav[eé]|channel|melee|band|shank/i.test(s.label);
  const shouldersArePave = rawShoulders.length > 2 || rawShoulders.some(isPaveLabel);
  const shoulders = shouldersArePave ? [] : rawShoulders;
  const paves = shouldersArePave ? [...rawPaves, ...rawShoulders] : rawPaves;
  const halos = others.filter(s => s.role === 'halo');
  const accents = others.filter(s => s.role === 'accent');

  // 2. Large side/shoulder stones (e.g. 3-stone ring pear/trillion sides)
  shoulders.forEach((s, idx) => {
    const sp = boxSpan(s);
    const side = sp.cx < centerSpan.cx ? -1 : sp.cx > centerSpan.cx ? 1 : (idx % 2 === 0 ? -1 : 1);
    const w = Math.min(centerWidth * 0.7, Math.max(centerWidth * 0.25, centerWidth * (sp.w / centerSpan.w)));
    const len = w * Math.min(1.65, Math.max(0.75, sp.h / sp.w));
    const angularOffset = (geom.outerRadius + w * 0.55) / Math.max(geom.shankOuterRadius, 1e-3);
    const theta = side * angularOffset;
    const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
    const snap = snapToSurfaceAt(raycaster, meshes, dir, shankCenter, geom.shankOuterRadius, frame.maxExtent, w * 0.22);
    placed.push({
      id: s.id,
      role: s.role,
      cut: s.cut,
      position: [snap.pos.x, snap.pos.y, snap.pos.z],
      normal: [snap.normal.x, snap.normal.y, snap.normal.z],
      width: w,
      length: len,
      depth: w * 0.58,
      surfaceSnapped: snap.snapped,
      color: guessGemColor(s, analysis.summary),
      placementBasis: 'observed',
    });
  });

  let detectedCavityCount = 0;

  // 3. Halo stones: distinguish HIDDEN HALO COLLAR vs OUTER TOP HALO (using real 3D cavity detection + raycast rim snapping)
  const haloZone = (analysis.stoneZones ?? []).find(z => z.zoneType === 'halo' || z.zoneType === 'hidden_halo');
  const haloPattern = (analysis.patterns ?? []).find(p => p.type === 'halo_ring');
  const targetHaloCount = Math.min(
    300,
    Math.max(halos.length, haloZone?.estimatedCount ?? 0, haloPattern?.repeatCount ?? 0),
  );
  if (targetHaloCount > 0) {
    const isHiddenHalo =
      haloZone?.zoneType === 'hidden_halo' ||
      halos.some(s => /hidden|collar|gallery|under/i.test(s.label)) ||
      /hidden\s*halo|collar|under-?gallery/i.test(`${analysis.title} ${analysis.summary}`);

    if (isHiddenHalo) {
      const collarY = geom.basketBaseY + basketHeight * 0.36;
      const collarOrigin = new THREE.Vector3(geom.centerX, collarY, geom.centerZ);
      const collarCount = Math.max(targetHaloCount, 10);
      const meleeW = Math.min(
        basketHeight * 0.32,
        ((2 * Math.PI * geom.outerRadius) / collarCount) * 0.82,
      );
      const meleeD = meleeW * 0.6;
      for (let i = 0; i < collarCount; i++) {
        const s = halos[i];
        const a = (i / collarCount) * 2 * Math.PI;
        const radDir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).normalize();
        const snap = snapToSurfaceAt(raycaster, meshes, radDir, collarOrigin, geom.outerRadius, frame.maxExtent, meleeD * 0.08);
        placed.push({
          id: s ? s.id : `H_${String(i + 1).padStart(2, '0')}`,
          role: 'halo',
          cut: s && s.cut !== 'unknown' ? s.cut : 'round',
          position: [snap.pos.x, snap.pos.y, snap.pos.z],
          normal: [radDir.x, radDir.y, radDir.z],
          width: meleeW,
          length: meleeW,
          depth: meleeD,
          surfaceSnapped: snap.snapped,
          color: s ? colorFor(s) : '#f4fbff',
          placementBasis: 'observed',
        });
      }
    } else {
      // Gate 3: scan the actual 3D crown/halo mesh for drilled seat cavities first
      const cavities = detectCrownCavitySeats(raycaster, meshes, geom, frame.maxExtent);
      detectedCavityCount = cavities.length;
      const isRectCut = ['emerald', 'radiant', 'princess', 'asscher', 'baguette', 'cushion'].includes(centerStone.cut);

      // Measure actual halo rim mid-radius & rim thickness directly from the 3D mesh
      const rxInner = geom.innerRadiusX;
      const rzInner = geom.innerRadiusZ;
      const rxOuter = Math.max(geom.haloOuterRadiusX, rxInner * 1.38);
      const rzOuter = Math.max(geom.haloOuterRadiusZ, rzInner * 1.38);
      const rxMid = (rxInner + rxOuter) * 0.49;
      const rzMid = (rzInner + rzOuter) * 0.49;
      const rimThickness = Math.max((rxOuter - rxInner + rzOuter - rzInner) * 0.5, centerWidth * 0.16);
      const midPerimeter = Math.PI * (rxMid + rzMid);
      // Size halo melee to fill ~82% of the halo rim width while packing tightly around the full 360° rim
      // (leaving ~8% gap between stones for tiny shared micro-prongs!)
      const countBasedW = (midPerimeter / Math.max(12, targetHaloCount)) * 0.90;
      const rimBasedW = rimThickness * 0.84;
      const defaultMeleeW = Math.min(
        centerWidth * 0.28,
        Math.max(centerWidth * 0.13, Math.min(countBasedW * 1.15, Math.max(countBasedW, rimBasedW))),
      );

      // Only use raw 3D cavity positions when they account for at least 75% of the expected halo stones;
      // otherwise use the raycast-snapped uniform halo ring so we never leave huge empty gaps on smooth rims.
      if (cavities.length >= Math.max(8, Math.ceil(targetHaloCount * 0.75))) {
        const slotCount = Math.min(targetHaloCount, cavities.length);
        for (let i = 0; i < slotCount; i++) {
          const s = halos[i];
          const cav = cavities[Math.floor((i * cavities.length) / slotCount)]!;
          const w = Math.min(defaultMeleeW * 1.12, Math.max(defaultMeleeW * 0.85, cav.diameter * 0.94));
          placed.push({
            id: s ? s.id : `H_${String(i + 1).padStart(2, '0')}`,
            role: 'halo',
            cut: s && s.cut !== 'unknown' ? s.cut : 'round',
            position: [cav.x, cav.y + w * 0.10, cav.z],
            normal: cav.normal,
            width: w,
            length: w,
            depth: w * 0.6,
            surfaceSnapped: true,
            color: s ? colorFor(s) : '#f4fbff',
            placementBasis: 'observed',
          });
        }
      } else {
        // Raycast-snapped tight 360° halo rim along the tilted halo plane normal (-pNorm)
        const rayDir = pNorm.clone().negate().normalize();
        const haloCount = Math.max(
          12,
          Math.min(targetHaloCount, Math.round(midPerimeter / (defaultMeleeW * 1.06))),
        );
        const finalMeleeW = Math.min(defaultMeleeW, (midPerimeter / haloCount) * 0.92);
        const haloOrigin = new THREE.Vector3(geom.centerX, geom.prongTopY, geom.centerZ);
        // Orthonormal basis (u, v) on the tilted halo plane
        const uAxis = new THREE.Vector3(1, 0, 0).addScaledVector(pNorm, -pNorm.x).normalize();
        const vAxis = new THREE.Vector3().crossVectors(pNorm, uAxis).normalize();
        const usedCavities = new Set<number>();
        for (let i = 0; i < haloCount; i++) {
          const s = halos[i];
          const a = (i / haloCount) * 2 * Math.PI;
          const cosA = Math.cos(a), sinA = Math.sin(a);
          const scale = isRectCut
            ? 1 / Math.pow(Math.pow(Math.abs(cosA), 4) + Math.pow(Math.abs(sinA), 4), 0.25)
            : 1;
          const planePt = haloOrigin
            .clone()
            .addScaledVector(uAxis, cosA * scale * rxMid)
            .addScaledVector(vAxis, sinA * scale * rzMid);
          const rayStart = planePt.clone().addScaledVector(pNorm, frame.maxExtent * 0.45);
          raycaster.set(rayStart, rayDir);
          const hits = raycaster.intersectObjects(meshes, true);
          // 1-to-1 snap onto any unclaimed nearby real 3D drilled halo cavity so stones never stack!
          let bestCavIdx = -1;
          let bestCavDist = finalMeleeW * 1.15;
          for (let ci = 0; ci < cavities.length; ci++) {
            if (usedCavities.has(ci)) continue;
            const cav = cavities[ci]!;
            const d = Math.hypot(cav.x - planePt.x, cav.z - planePt.z);
            if (d < bestCavDist) {
              bestCavDist = d;
              bestCavIdx = ci;
            }
          }
          const bestCav = bestCavIdx >= 0 ? cavities[bestCavIdx]! : null;
          if (bestCavIdx >= 0) usedCavities.add(bestCavIdx);
          if (!bestCav && hits.length === 0) continue;
          const seatPt = bestCav
            ? new THREE.Vector3(bestCav.x, bestCav.y, bestCav.z).addScaledVector(pNorm, finalMeleeW * 0.14)
            : hits[0]!.point.clone().addScaledVector(pNorm, finalMeleeW * 0.10);
          placed.push({
            id: s ? s.id : `H_${String(i + 1).padStart(2, '0')}`,
            role: 'halo',
            cut: s && s.cut !== 'unknown' ? s.cut : 'round',
            position: [seatPt.x, seatPt.y, seatPt.z],
            normal: [pNorm.x, pNorm.y, pNorm.z],
            width: finalMeleeW,
            length: finalMeleeW,
            depth: finalMeleeW * 0.62,
            surfaceSnapped: true,
            color: s ? colorFor(s) : '#f4fbff',
            placementBasis: 'observed',
          });
        }
      }
    }
  }

  // 4. Pavé shoulder channels: use BOTH detected individual pavé stones AND Vision stoneZones estimatedCount
  //    so shoulders are packed tightly edge-to-edge (never sparse 3-stone gaps!).
  const paveZones = (analysis.stoneZones ?? []).filter(z => z.zoneType === 'pave_row' || z.zoneType === 'channel');
  const leftZoneCount = paveZones
    .filter(z => /left/i.test(z.label) || (z.box[1] + z.box[3]) / 2 <= centerSpan.cx)
    .reduce((m, z) => Math.max(m, z.estimatedCount), 0);
  const rightZoneCount = paveZones
    .filter(z => /right/i.test(z.label) || (z.box[1] + z.box[3]) / 2 > centerSpan.cx)
    .reduce((m, z) => Math.max(m, z.estimatedCount), 0);

  if (paves.length > 0 || leftZoneCount > 0 || rightZoneCount > 0) {
    const leftPaves = paves.filter(s => boxSpan(s).cx <= centerSpan.cx);
    const rightPaves = paves.filter(s => boxSpan(s).cx > centerSpan.cx);
    const targetLeftCount = Math.min(300, Math.max(leftPaves.length, leftZoneCount));
    const targetRightCount = Math.min(300, Math.max(rightPaves.length, rightZoneCount));

    const startAngle = Math.min(0.56, Math.max(0.32, (geom.haloOuterRadiusX * 0.96) / Math.max(geom.shankOuterRadius, 1e-3)));
    const leftEndAngle = detectChannelEndAngle(raycaster, meshes, geom, frame.maxExtent, -1, startAngle, 1.55);
    const rightEndAngle = detectChannelEndAngle(raycaster, meshes, geom, frame.maxExtent, 1, startAngle, 1.55);
    const endAngle = Math.max(leftEndAngle, rightEndAngle);
    const maxPerSide = Math.max(1, targetLeftCount, targetRightCount);
    const arcLen = (endAngle - startAngle) * geom.shankOuterRadius;
    // Size pavé melee to span up to ~84% of the shoulder band width while fitting all shoulder stones tightly edge-to-edge
    const meleeW = Math.min(
      centerWidth * 0.28,
      geom.shankWidthZ * 0.84,
      Math.max(geom.shankOuterRadius * 0.055, (arcLen / maxPerSide) * 0.94),
    );
    const meleeD = meleeW * 0.62;

    const isSplitShank =
      analysis.ring.shankStyle === 'split' ||
      /split[\s-]*shank/i.test(`${analysis.title} ${analysis.summary}`);

    const placePaveSide = (group: Stone[], targetCount: number, side: -1 | 1) => {
      if (targetCount <= 0) return;
      const ordered = [...group].sort((a, b) => boxSpan(a).cy - boxSpan(b).cy);
      const sideTag = side < 0 ? 'PL' : 'PR';
      if (isSplitShank) {
        const perArm = Math.min(Math.ceil(targetCount / 2), Math.max(2, Math.floor(arcLen / (meleeW * 1.08))));
        const armW = meleeW * 0.84;
        const armD = armW * 0.62;
        let idx = 0;
        for (const zSign of [-1, 1] as const) {
          for (let slot = 0; slot < perArm && idx < targetCount; slot++, idx++) {
            const s = ordered[idx];
            const frac = perArm > 1 ? slot / (perArm - 1) : 0;
            const theta = side * (startAngle + frac * (endAngle - startAngle) * 0.85);
            const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
            const zOff = zSign * geom.shankWidthZ * (0.36 * (1 - frac) + 0.08 * frac);
            const rowOrigin = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ + zOff);
            const snap = snapToSurfaceAt(raycaster, meshes, dir, rowOrigin, geom.shankOuterRadius, frame.maxExtent, armD * 0.16);
            placed.push({
              id: s ? s.id : `${sideTag}_${String(idx + 1).padStart(2, '0')}`,
              role: 'pave',
              cut: s && s.cut !== 'unknown' ? s.cut : 'round',
              position: [snap.pos.x, snap.pos.y, snap.pos.z],
              normal: [snap.normal.x, snap.normal.y, snap.normal.z],
              width: armW,
              length: armW,
              depth: armD,
              surfaceSnapped: snap.snapped,
              color: '#f4fbff',
              placementBasis: 'observed',
            });
          }
        }
        return;
      }

      // Prefer real 3D drilled shoulder pockets detected on the shank; seat each diamond PROUD at the smooth rim height!
      const minSepRad = (meleeW * 0.90) / Math.max(geom.shankOuterRadius, 1e-3);
      const pockets = detectShankPocketAngles(
        raycaster,
        meshes,
        geom,
        frame.maxExtent,
        side,
        startAngle,
        Math.min(1.58, endAngle + 0.22),
        minSepRad,
      );
      if (pockets.length >= 2) {
        const usePockets = pockets.slice(0, Math.max(targetCount, pockets.length));
        const rowOrigin = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ);
        for (let slot = 0; slot < usePockets.length; slot++) {
          const s = ordered[slot];
          const pk = usePockets[slot]!;
          const theta = side * pk.theta;
          const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
          // Seat proud at the smooth outer shank rim (+10% depth) instead of buried at the bottom of the drilled hole
          const seatPos = rowOrigin.clone().addScaledVector(dir, pk.smoothR + meleeD * 0.10);
          placed.push({
            id: s ? s.id : `${sideTag}_${String(slot + 1).padStart(2, '0')}`,
            role: 'pave',
            cut: s && s.cut !== 'unknown' ? s.cut : 'round',
            position: [seatPos.x, seatPos.y, seatPos.z],
            normal: [dir.x, dir.y, dir.z],
            width: meleeW,
            length: meleeW,
            depth: meleeD,
            surfaceSnapped: true,
            color: '#f4fbff',
            placementBasis: 'observed',
          });
        }
        return;
      }

      // Smooth-shank fallback: pack shoulder pavé tightly edge-to-edge along the arc
      const fitCount = Math.min(targetCount, Math.max(1, Math.floor(arcLen / (meleeW * 1.02))));
      const actualArcSpan = fitCount > 1
        ? Math.min(endAngle - startAngle, ((fitCount - 1) * meleeW * 1.06) / Math.max(geom.shankOuterRadius, 1e-3))
        : 0;
      for (let slot = 0; slot < fitCount; slot++) {
        const s = ordered[slot];
        const frac = fitCount > 1 ? slot / (fitCount - 1) : 0;
        const theta = side * (startAngle + frac * actualArcSpan);
        const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
        const rowOrigin = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ);
        const snap = snapToSurfaceAt(raycaster, meshes, dir, rowOrigin, geom.shankOuterRadius, frame.maxExtent, meleeD * 0.07);
        placed.push({
          id: s ? s.id : `${sideTag}_${String(slot + 1).padStart(2, '0')}`,
          role: 'pave',
          cut: s && s.cut !== 'unknown' ? s.cut : 'round',
          position: [snap.pos.x, snap.pos.y, snap.pos.z],
          normal: [snap.normal.x, snap.normal.y, snap.normal.z],
          width: meleeW,
          length: meleeW,
          depth: meleeD,
          surfaceSnapped: snap.snapped,
          color: '#f4fbff',
          placementBasis: 'observed',
        });
      }
    };

    placePaveSide(leftPaves, targetLeftCount, -1);
    placePaveSide(rightPaves, targetRightCount, 1);
  }

  // 5. Accent & Crown-Cluster stones:
  //    - Inner-band secret diamonds sit on the bottom inner shank.
  //    - Crown/tiara cluster accent stones (e.g. pear/round crown motif above/around the center stone)
  //      project from their exact 2D photo layout onto the 3D crown plane, snap 1-to-1 into real
  //      enclosed 3D cluster prong baskets (`geom.crownHoles.slice(1)`), and rim-probe open outer prongs.
  const usedCrownHoles = new Set<number>([0]);
  const clusterU = new THREE.Vector3(1, 0, 0).addScaledVector(pNorm, -pNorm.x).normalize();
  const clusterV = new THREE.Vector3().crossVectors(pNorm, clusterU).normalize();
  // Ensure clusterV points toward +Z (photo DOWN -> +Z, photo UP -> -Z)
  if (clusterV.z < 0) clusterV.negate();
  const crownDownRay = pNorm.clone().negate().normalize();
  const refCenterDiam = (centerWidth + centerLength) * 0.5;
  const DIRECTIONAL_CUTS = new Set(['pear', 'marquise', 'heart', 'oval', 'baguette', 'kite', 'shield', 'trillion']);

  accents.forEach((s) => {
    const sp = boxSpan(s);
    const isInner = /inner|inside|secret|peekaboo|hidden\s*band/i.test(s.label);
    if (isInner) {
      const w = Math.min(centerWidth * 0.25, Math.max(R * 0.06, centerWidth * (sp.w / centerSpan.w)));
      const pos = new THREE.Vector3(0, -R * 0.78, 0);
      placed.push({
        id: s.id,
        role: s.role,
        cut: s.cut,
        position: [pos.x, pos.y, pos.z],
        normal: [0, 1, 0],
        width: w,
        length: w,
        depth: w * 0.55,
        surfaceSnapped: false,
        color: colorFor(s),
        placementBasis: 'observed',
      });
      return;
    }

    // 2D-guided crown cluster projection (photo UP has smaller cy -> negative relY -> canonical -Z!)
    const relX = (sp.cx - centerSpan.cx) / Math.max(centerSpan.w, 1);
    const relY = (sp.cy - centerSpan.cy) / Math.max(centerSpan.h, 1);
    let w = Math.min(centerWidth * 0.68, Math.max(R * 0.065, centerWidth * (sp.w / Math.max(centerSpan.w, 1)) * 1.06));
    let l = Math.min(centerLength * 0.78, Math.max(w * 0.85, centerLength * (sp.h / Math.max(centerSpan.h, 1)) * 1.06));
    if (s.cut === 'round' || s.cut === 'princess' || s.cut === 'asscher') {
      const dAvg = (w + l) * 0.5;
      w = dAvg;
      l = dAvg;
    }
    let d = Math.min(w, l) * 0.60;

    const predPos = centerPos
      .clone()
      .addScaledVector(clusterU, relX * refCenterDiam * 0.92)
      .addScaledVector(clusterV, relY * refCenterDiam * 0.92);

    // Try 1-to-1 snapping to an unclaimed real 3D enclosed cluster basket opening first
    let bestHoleIdx = -1;
    let bestHoleDist = Math.max(Math.max(w, l) * 1.35, R * 0.16);
    for (let hi = 1; hi < geom.crownHoles.length; hi++) {
      if (usedCrownHoles.has(hi)) continue;
      const hole = geom.crownHoles[hi]!;
      const dist = Math.hypot(hole.cx - predPos.x, hole.cz - predPos.z);
      if (dist < bestHoleDist) {
        bestHoleDist = dist;
        bestHoleIdx = hi;
      }
    }

    let seatPos: THREE.Vector3;
    let snapped = false;

    if (bestHoleIdx >= 1) {
      usedCrownHoles.add(bestHoleIdx);
      const hole = geom.crownHoles[bestHoleIdx]!;
      // Fit snugly to the real 3D prong basket opening without grazing neighboring baskets
      const holeW = hole.wx * 1.04;
      const holeL = hole.wz * 1.04;
      if (s.cut === 'round' || s.cut === 'princess') {
        const fitD = Math.min(centerWidth * 0.56, Math.max(w * 0.92, Math.min(holeW, holeL) * 1.15));
        w = fitD;
        l = fitD;
      } else {
        w = Math.min(centerWidth * 0.64, Math.max(w * 0.94, holeW));
        l = Math.min(centerLength * 0.74, Math.max(l * 0.94, holeL));
      }
      d = Math.min(w, l) * 0.60;
      seatPos = new THREE.Vector3(hole.cx, hole.cy, hole.cz).addScaledVector(pNorm, d * 0.04);
      snapped = true;
    } else {
      // Open outer prong basket (not flood-fill enclosed): probe 8-point rim ring + center along -pNorm
      const probeR = Math.max(w, l) * 0.48;
      const rimHits: THREE.Vector3[] = [];
      const offsets: Array<[number, number]> = [[0, 0]];
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        offsets.push([Math.cos(a) * probeR, Math.sin(a) * probeR]);
      }
      for (const [ox, oz] of offsets) {
        const samplePt = predPos.clone().addScaledVector(clusterU, ox).addScaledVector(clusterV, oz);
        const rayStart = samplePt.clone().addScaledVector(pNorm, frame.maxExtent * 0.55);
        raycaster.set(rayStart, crownDownRay);
        const hits = raycaster.intersectObjects(meshes, true);
        if (hits.length > 0 && hits[0]!.point.y >= geom.basketBaseY - R * 0.25) {
          rimHits.push(hits[0]!.point.clone());
        }
      }
      if (rimHits.length >= 2) {
        const ys = rimHits.map(pt => pt.y).sort((a, b) => a - b);
        const rawRimY = ys[Math.floor(ys.length * 0.58)]!;
        const rimY = Math.min(rawRimY, geom.prongTopY + R * 0.14);
        seatPos = new THREE.Vector3(predPos.x, rimY, predPos.z).addScaledVector(pNorm, d * 0.08);
        snapped = true;
      } else {
        // Fallback: gently snap to nearest surface along outward direction from ring center
        const fallbackDir = predPos.clone().sub(shankCenter).normalize();
        const snap = snapToSurfaceAt(raycaster, meshes, fallbackDir, shankCenter, geom.shankOuterRadius, frame.maxExtent, -d * 0.06);
        seatPos = snap.pos;
        snapped = snap.snapped;
      }
    }

    // Gently resolve grazing contact with already-placed cluster/center stones along the crown plane
    // instead of dropping genuine outer tiara/cluster stones!
    for (let pass = 0; pass < 3; pass++) {
      for (const existing of placed) {
        const dx = seatPos.x - existing.position[0];
        const dz = seatPos.z - existing.position[2];
        const horizDist = Math.hypot(dx, dz);
        const minHoriz = (Math.min(w, l) + Math.min(existing.width, existing.length)) * 0.50;
        if (horizDist < minHoriz && horizDist > 1e-5) {
          const push = (minHoriz - horizDist) + 0.002;
          seatPos.x += (dx / horizDist) * push;
          seatPos.z += (dz / horizDist) * push;
        }
      }
    }

    // Reject only if still severely overlapping on top of an existing stone
    const collides = placed.some(
      existing =>
        Math.hypot(existing.position[0] - seatPos.x, existing.position[1] - seatPos.y, existing.position[2] - seatPos.z) <
        (Math.min(w, l) + Math.min(existing.width, existing.length)) * 0.36,
    );
    if (collides) return;

    // Point directional cuts (pear/marquise/oval/heart) radially outward from the center stone (e.g., tiara pear pointing UP!)
    let yawRad = 0;
    if (DIRECTIONAL_CUTS.has(s.cut)) {
      const dx = seatPos.x - centerPos.x;
      const dz = seatPos.z - centerPos.z;
      if (Math.hypot(dx, dz) > 1e-4) {
        yawRad = Math.atan2(dx, dz);
      }
    }

    placed.push({
      id: s.id,
      role: s.role,
      cut: s.cut,
      position: [seatPos.x, seatPos.y, seatPos.z],
      normal: [pNorm.x, pNorm.y, pNorm.z],
      yawRad,
      width: w,
      length: l,
      depth: d,
      surfaceSnapped: snapped,
      color: colorFor(s),
      placementBasis: 'observed',
    });
  });

  // 6. 3-Gate 3D bilateral symmetry mirroring (Vision + Occlusion + 3D Metal Surface Verification).
  const symmetryDecision = evaluate3DSymmetryGate(meshes, frame, analysis);
  if (symmetryDecision.shouldMirror) {
    const originals = [...placed];
    const maxSnapDrift = Math.max(R * 0.35, 0.06);
    for (const s of originals) {
      if (s.role !== 'shoulder' && s.role !== 'pave' && s.role !== 'halo') continue;
      if (Math.abs(s.position[0]) <= R * 0.12) continue;

      const mx = -s.position[0];
      const my = s.position[1];
      const mz = s.position[2];
      const minClearance = Math.max(s.width, s.length) * 0.65;
      const alreadyPresent = placed.some(existing =>
        Math.hypot(existing.position[0] - mx, existing.position[1] - my, existing.position[2] - mz) < minClearance,
      );
      if (alreadyPresent) continue;

      // Per-stone 3D metal verification: require solid metal at the mirrored surface + zero post-snap overlap.
      const mirrorDir = new THREE.Vector3(-s.normal[0], s.normal[1], s.normal[2]);
      if (mirrorDir.lengthSq() < 1e-6) continue;
      mirrorDir.normalize();
      const snap = snapToSurface(raycaster, meshes, mirrorDir, R * 0.98, frame.maxExtent, s.width * 0.2);
      if (!snap.snapped) continue;
      const drift = Math.hypot(snap.pos.x - mx, snap.pos.y - my, snap.pos.z - mz);
      if (drift > maxSnapDrift) continue;
      const sr = Math.max(s.width, s.length) * 0.45;
      const collidesPostSnap = originals.some(existing => {
        if (existing.role === 'center') return false;
        const er = Math.max(existing.width, existing.length) * 0.45;
        return Math.hypot(
          existing.position[0] - snap.pos.x,
          existing.position[1] - snap.pos.y,
          existing.position[2] - snap.pos.z,
        ) < (sr + er) * 0.86;
      });
      if (collidesPostSnap) continue;

      placed.push({
        ...s,
        id: `M_${s.id}`,
        position: [snap.pos.x, snap.pos.y, snap.pos.z],
        normal: [mirrorDir.x, mirrorDir.y, mirrorDir.z],
        surfaceSnapped: true,
        placementBasis: 'inferred_3d_mirror',
      });
    }
  }

  // Gate 3: Auto-resolve minor melee overlaps before final quality report
  resolveMeleeOverlaps(placed);
  const quality = checkAssemblyQuality(placed, symmetryDecision, detectedCavityCount);
  return { placed, quality };
}

/**
 * Category-aware Gate 3 Frontal-Plane Seating Adapter for Pendants, Necklaces & Earrings:
 * Scans the flat frontal face (XY plane along ±Z) to isolate the enclosed front center opening,
 * seats the center gemstone facing straight forward (+Z), snaps halo diamonds into real 3D
 * front-facing drilled halo pockets, and places bail/drop pavé along the vertical bail axis.
 */
function placeStonesOnFrontalJewelryMesh(
  meshes: THREE.Object3D[],
  frame: CanonicalRingFrame,
  analysis: Analysis,
  stones: Stone[],
  colorFor: (s: Stone) => string,
  raycaster: THREE.Raycaster,
  emptyDecision: SymmetryDecision,
): { placed: PlacedStone3D[]; quality: AssemblyQualityReport } {
  const placed: PlacedStone3D[] = [];
  const bbox = new THREE.Box3();
  for (const m of meshes) bbox.expandByObject(m);
  const size = bbox.getSize(new THREE.Vector3());
  const mid = bbox.getCenter(new THREE.Vector3());
  const maxExt = Math.max(size.x, size.y, size.z, frame.maxExtent, 1e-3);

  // Determine which side (+Z vs -Z) is the front face (pick +Z default; measure frontal hit Z variance)
  const grid = 35;
  const spanX = Math.max(size.x * 0.52, maxExt * 0.25);
  const spanY = Math.max(size.y * 0.52, maxExt * 0.25);
  const stepX = (spanX * 2) / (grid - 1);
  const stepY = (spanY * 2) / (grid - 1);
  const ox = mid.x - spanX;
  const oy = mid.y - spanY;

  const scanFace = (frontSign: 1 | -1) => {
    const isMetal = new Uint8Array(grid * grid);
    const hitZs = new Float32Array(grid * grid).fill(NaN);
    const dir = new THREE.Vector3(0, 0, -frontSign);
    const startZ = mid.z + frontSign * (size.z * 0.65 + maxExt * 0.4);
    for (let iy = 0; iy < grid; iy++) {
      const y = oy + iy * stepY;
      for (let ix = 0; ix < grid; ix++) {
        const x = ox + ix * stepX;
        raycaster.set(new THREE.Vector3(x, y, startZ), dir);
        const hits = raycaster.intersectObjects(meshes, true);
        if (hits.length > 0) {
          const idx = iy * grid + ix;
          isMetal[idx] = 1;
          hitZs[idx] = hits[0]!.point.z;
        }
      }
    }
    // Count frontal relief variance (front face with prongs & drilled holes has higher relief than flat back)
    const zs: number[] = [];
    for (let i = 0; i < hitZs.length; i++) if (isMetal[i] && Number.isFinite(hitZs[i])) zs.push(hitZs[i]!);
    const meanZ = zs.length ? zs.reduce((a, b) => a + b, 0) / zs.length : mid.z;
    const relief = zs.length ? zs.reduce((s, z) => s + Math.abs(z - meanZ), 0) / zs.length : 0;
    return { isMetal, hitZs, meanZ, relief };
  };

  const posFace = scanFace(1);
  const negFace = scanFace(-1);
  const frontSign: 1 | -1 = posFace.relief >= negFace.relief ? 1 : -1;
  const { isMetal, hitZs, meanZ } = frontSign === 1 ? posFace : negFace;

  // Flood-fill exterior from grid border to find enclosed front hollow center opening
  const exterior = new Uint8Array(grid * grid);
  const q: number[] = [];
  for (let i = 0; i < grid; i++) {
    for (const [ix, iy] of [[i, 0], [i, grid - 1], [0, i], [grid - 1, i]] as const) {
      const idx = iy * grid + ix;
      if (!isMetal[idx] && !exterior[idx]) {
        exterior[idx] = 1;
        q.push(idx);
      }
    }
  }
  while (q.length > 0) {
    const cur = q.pop()!;
    const ciy = Math.floor(cur / grid), cix = cur % grid;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = cix + dx, ny = ciy + dy;
      if (nx < 0 || nx >= grid || ny < 0 || ny >= grid) continue;
      const nIdx = ny * grid + nx;
      if (!isMetal[nIdx] && !exterior[nIdx]) {
        exterior[nIdx] = 1;
        q.push(nIdx);
      }
    }
  }

  const seen = new Uint8Array(grid * grid);
  let bestHole: number[] = [];
  for (let idx = 0; idx < grid * grid; idx++) {
    if (isMetal[idx] || exterior[idx] || seen[idx]) continue;
    const comp: number[] = [];
    const cq = [idx];
    seen[idx] = 1;
    while (cq.length > 0) {
      const cur = cq.pop()!;
      comp.push(cur);
      const ciy = Math.floor(cur / grid), cix = cur % grid;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = cix + dx, ny = ciy + dy;
        if (nx < 0 || nx >= grid || ny < 0 || ny >= grid) continue;
        const nIdx = ny * grid + nx;
        if (!isMetal[nIdx] && !exterior[nIdx] && !seen[nIdx]) {
          seen[nIdx] = 1;
          cq.push(nIdx);
        }
      }
    }
    if (comp.length > bestHole.length) bestHole = comp;
  }

  let cx = mid.x, cy = mid.y, frontZ = meanZ;
  let innerRx = size.x * 0.24, innerRy = size.y * 0.22;
  if (bestHole.length >= 4) {
    let minHx = Infinity, maxHx = -Infinity, minHy = Infinity, maxHy = -Infinity;
    let sumX = 0, sumY = 0;
    const rimZs: number[] = [];
    for (const idx of bestHole) {
      const iy = Math.floor(idx / grid), ix = idx % grid;
      const x = ox + ix * stepX, y = oy + iy * stepY;
      sumX += x; sumY += y;
      if (x < minHx) minHx = x;
      if (x > maxHx) maxHx = x;
      if (y < minHy) minHy = y;
      if (y > maxHy) maxHy = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = ix + dx, ny = iy + dy;
          if (nx < 0 || nx >= grid || ny < 0 || ny >= grid) continue;
          const nIdx = ny * grid + nx;
          if (isMetal[nIdx] && Number.isFinite(hitZs[nIdx])) rimZs.push(hitZs[nIdx]!);
        }
      }
    }
    cx = (sumX / bestHole.length) * 0.6 + ((minHx + maxHx) / 2) * 0.4;
    cy = (sumY / bestHole.length) * 0.6 + ((minHy + maxHy) / 2) * 0.4;
    innerRx = Math.max(size.x * 0.14, (maxHx - minHx + stepX) / 2);
    innerRy = Math.max(size.y * 0.14, (maxHy - minHy + stepY) / 2);
    if (rimZs.length > 0) {
      rimZs.sort((a, b) => a - b);
      frontZ = rimZs[Math.floor(rimZs.length * (frontSign === 1 ? 0.75 : 0.25))]!;
    }
  }

  const centerStone = stones.find(s => s.role === 'center') ?? stones[0]!;
  const isRound = centerStone.cut === 'round' || centerStone.cut === 'unknown';
  const cw = isRound ? Math.max(innerRx, innerRy) * 2.22 : innerRx * 2.24;
  const cl = isRound ? cw : innerRy * 2.24;
  const cd = Math.min(cw, cl) * 0.60;
  const fNorm: [number, number, number] = [0, 0, frontSign];

  placed.push({
    id: centerStone.id,
    role: 'center',
    cut: centerStone.cut === 'unknown' ? 'round' : centerStone.cut,
    position: [cx, cy, frontZ + frontSign * cd * 0.04],
    normal: fNorm,
    width: cw,
    length: cl,
    depth: cd,
    surfaceSnapped: true,
    color: colorFor(centerStone),
    placementBasis: 'observed',
  });

  // Detect real front-facing drilled halo pockets around the center opening (XY ring band)
  const haloStones = stones.filter(s => s.id !== centerStone.id && (s.role === 'halo' || s.role === 'accent'));
  const haloZone = (analysis.stoneZones ?? []).find(z => z.zoneType === 'halo' || z.zoneType === 'cluster');
  const targetHaloCount = Math.min(32, Math.max(haloStones.length, haloZone?.estimatedCount ?? 0));
  const frontCavities: Array<{ x: number; y: number; z: number }> = [];
  if (targetHaloCount > 0) {
    const rMin = Math.min(innerRx, innerRy) * 1.05;
    const rMax = Math.max(innerRx, innerRy) * 2.05;
    const dipThresh = Math.max(size.z * 0.05, maxExt * 0.008);
    const cand: Array<{ x: number; y: number; z: number; dip: number }> = [];
    for (let iy = 1; iy < grid - 1; iy++) {
      for (let ix = 1; ix < grid - 1; ix++) {
        const idx = iy * grid + ix;
        if (!isMetal[idx] || !Number.isFinite(hitZs[idx])) continue;
        const x = ox + ix * stepX, y = oy + iy * stepY;
        const r = Math.hypot(x - cx, y - cy);
        if (r < rMin || r > rMax) continue;
        const nZs: number[] = [];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nIdx = (iy + dy) * grid + (ix + dx);
            if (isMetal[nIdx] && Number.isFinite(hitZs[nIdx])) nZs.push(hitZs[nIdx]!);
          }
        }
        if (nZs.length < 4) continue;
        nZs.sort((a, b) => a - b);
        const rimZ = nZs[Math.floor(nZs.length * (frontSign === 1 ? 0.85 : 0.15))]!;
        const dip = frontSign * (rimZ - hitZs[idx]!);
        if (dip >= dipThresh) cand.push({ x, y, z: rimZ, dip });
      }
    }
    cand.sort((a, b) => b.dip - a.dip);
    const minSep = Math.max(innerRx, innerRy) * 0.24;
    for (const c of cand) {
      if (frontCavities.every(k => Math.hypot(k.x - c.x, k.y - c.y) >= minSep)) {
        frontCavities.push({ x: c.x, y: c.y, z: c.z });
      }
    }

    const rxMid = innerRx * 1.42;
    const ryMid = innerRy * 1.42;
    const perim = Math.PI * (rxMid + ryMid);
    const meleeW = Math.min(cw * 0.26, Math.max(cw * 0.13, (perim / Math.max(10, targetHaloCount)) * 0.88));
    const meleeD = meleeW * 0.60;
    const useCount = Math.max(10, Math.min(targetHaloCount, frontCavities.length >= 8 ? frontCavities.length : targetHaloCount));
    const usedCav = new Set<number>();
    const rayDir = new THREE.Vector3(0, 0, -frontSign);
    const startZ = mid.z + frontSign * (size.z * 0.65 + maxExt * 0.4);
    const isCushion = /cushion|square|rect|emerald|radiant/i.test(`${analysis.title} ${analysis.summary}`);

    for (let i = 0; i < useCount; i++) {
      const s = haloStones[i];
      const a = (i / useCount) * Math.PI * 2;
      const cosA = Math.cos(a), sinA = Math.sin(a);
      const sq = isCushion ? 1 / Math.pow(Math.pow(Math.abs(cosA), 4) + Math.pow(Math.abs(sinA), 4), 0.25) : 1;
      const px = cx + cosA * sq * rxMid;
      const py = cy + sinA * sq * ryMid;
      let bestCi = -1;
      let bestD = meleeW * 1.3;
      for (let ci = 0; ci < frontCavities.length; ci++) {
        if (usedCav.has(ci)) continue;
        const d = Math.hypot(frontCavities[ci]!.x - px, frontCavities[ci]!.y - py);
        if (d < bestD) { bestD = d; bestCi = ci; }
      }
      if (bestCi >= 0) {
        usedCav.add(bestCi);
        const cav = frontCavities[bestCi]!;
        placed.push({
          id: s ? s.id : `PH_${String(i + 1).padStart(2, '0')}`,
          role: 'halo',
          cut: 'round',
          position: [cav.x, cav.y, cav.z + frontSign * meleeD * 0.10],
          normal: fNorm,
          width: meleeW,
          length: meleeW,
          depth: meleeD,
          surfaceSnapped: true,
          color: '#f4fbff',
          placementBasis: 'observed',
        });
      } else {
        raycaster.set(new THREE.Vector3(px, py, startZ), rayDir);
        const hits = raycaster.intersectObjects(meshes, true);
        if (hits.length === 0) continue;
        placed.push({
          id: s ? s.id : `PH_${String(i + 1).padStart(2, '0')}`,
          role: 'halo',
          cut: 'round',
          position: [hits[0]!.point.x, hits[0]!.point.y, hits[0]!.point.z + frontSign * meleeD * 0.10],
          normal: fNorm,
          width: meleeW,
          length: meleeW,
          depth: meleeD,
          surfaceSnapped: true,
          color: '#f4fbff',
          placementBasis: 'observed',
        });
      }
    }
  }

  // Bail pavé vertical row (for pendants with a stone-set bail above the halo)
  const bailZone = (analysis.stoneZones ?? []).find(z => z.zoneType === 'bail');
  const bailStones = stones.filter(
    s => s.id !== centerStone.id && (s.role === 'pave' || /bail/i.test(s.label)),
  );
  const bailTargetCount = Math.min(8, Math.max(bailStones.length, bailZone?.estimatedCount ?? 0));
  if (bailTargetCount > 0 && analysis.category === 'pendant') {
    const bailStartY = cy + innerRy * 1.65;
    const bailEndY = bbox.max.y - size.y * 0.06;
    if (bailEndY > bailStartY + size.y * 0.04) {
      const bailW = Math.min(cw * 0.16, (bailEndY - bailStartY) / Math.max(2, bailTargetCount) * 0.84);
      const bailD = bailW * 0.6;
      const rayDir = new THREE.Vector3(0, 0, -frontSign);
      const startZ = mid.z + frontSign * (size.z * 0.65 + maxExt * 0.4);
      for (let i = 0; i < bailTargetCount; i++) {
        const s = bailStones[i];
        const t = bailTargetCount === 1 ? 0.5 : i / (bailTargetCount - 1);
        const py = bailStartY + t * (bailEndY - bailStartY);
        raycaster.set(new THREE.Vector3(cx, py, startZ), rayDir);
        const hits = raycaster.intersectObjects(meshes, true);
        if (hits.length === 0) continue;
        placed.push({
          id: s ? s.id : `BL_${String(i + 1).padStart(2, '0')}`,
          role: 'pave',
          cut: s && s.cut !== 'unknown' ? s.cut : 'round',
          position: [hits[0]!.point.x, hits[0]!.point.y, hits[0]!.point.z + frontSign * bailD * 0.10],
          normal: fNorm,
          width: bailW,
          length: bailW,
          depth: bailD,
          surfaceSnapped: true,
          color: s ? colorFor(s) : '#f4fbff',
          placementBasis: 'observed',
        });
      }
    }
  }

  // General 2D-to-3D frontal surface projection for any remaining unplaced cluster/brooch/accent stones
  const placedIds = new Set(placed.map(p => p.id));
  const remaining = stones.filter(s => !placedIds.has(s.id) && s.role !== 'halo');
  if (remaining.length > 0 && placed.length < 48) {
    const refBox = analysis.photoContext?.ringBox ?? [50, 50, 950, 950];
    const refW = Math.max(10, refBox[3] - refBox[1]);
    const refH = Math.max(10, refBox[2] - refBox[0]);
    const rayDir = new THREE.Vector3(0, 0, -frontSign);
    const startZ = mid.z + frontSign * (size.z * 0.65 + maxExt * 0.4);
    for (const s of remaining.slice(0, 24)) {
      const sp = boxSpan(s);
      const nx = (sp.cx - refBox[1]) / refW - 0.5;
      const ny = 0.5 - (sp.cy - refBox[0]) / refH;
      const px = mid.x + nx * size.x * 0.92;
      const py = mid.y + ny * size.y * 0.92;
      raycaster.set(new THREE.Vector3(px, py, startZ), rayDir);
      const hits = raycaster.intersectObjects(meshes, true);
      if (hits.length === 0) continue;
      const w = Math.max(size.x * 0.05, Math.min(size.x * 0.28, (sp.w / refW) * size.x * 0.92));
      const l = Math.max(size.y * 0.05, Math.min(size.y * 0.28, (sp.h / refH) * size.y * 0.92));
      const d = Math.min(w, l) * 0.6;
      placed.push({
        id: s.id,
        role: s.role,
        cut: s.cut === 'unknown' ? 'round' : s.cut,
        position: [hits[0]!.point.x, hits[0]!.point.y, hits[0]!.point.z + frontSign * d * 0.08],
        normal: fNorm,
        width: w,
        length: l,
        depth: d,
        surfaceSnapped: true,
        color: colorFor(s),
        placementBasis: 'observed',
      });
    }
  }

  resolveMeleeOverlaps(placed);
  const quality = checkAssemblyQuality(placed, emptyDecision, frontCavities.length);
  return { placed, quality };
}

/**
 * Strategy 3: Curved-Arc Placement for Hoop/Huggie Earrings, Bangles & Cuff Bracelets.
 * Sweeps along the outer/front arc of the hoop/wrist band with radial raycast snapping.
 */
function placeStonesOnCurvedArcMesh(
  meshes: THREE.Object3D[],
  frame: CanonicalRingFrame,
  analysis: Analysis,
  stones: Stone[],
  colorFor: (s: Stone) => string,
  raycaster: THREE.Raycaster,
  emptyDecision: SymmetryDecision,
): { placed: PlacedStone3D[]; quality: AssemblyQualityReport } {
  const placed: PlacedStone3D[] = [];
  const bbox = new THREE.Box3();
  for (const m of meshes) bbox.expandByObject(m);
  const size = bbox.getSize(new THREE.Vector3());
  const mid = bbox.getCenter(new THREE.Vector3());
  const R = Math.max(frame.outerRadius, Math.max(size.x, size.y) * 0.42);
  const bandW = Math.max(size.z * 0.65, R * 0.14);

  const arcZone = (analysis.stoneZones ?? []).find(z => ['hoop_arc', 'eternity', 'pave_row', 'channel'].includes(z.zoneType));
  const targetCount = Math.min(300, Math.max(stones.length, arcZone?.estimatedCount ?? 0));
  const isFull = /full|360|eternity/i.test(`${analysis.title} ${analysis.summary}`) || targetCount >= 24;
  const totalArc = isFull ? Math.PI * 2 : Math.PI * 1.15;
  const meleeW = Math.min(bandW * 0.78, ((totalArc * R) / Math.max(4, targetCount)) * 0.86);
  const meleeD = meleeW * 0.6;

  for (let i = 0; i < targetCount; i++) {
    const s = stones[i];
    const theta = isFull
      ? (i / targetCount) * Math.PI * 2
      : -totalArc / 2 + (targetCount > 1 ? (i / (targetCount - 1)) * totalArc : 0);
    const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
    const snap = snapToSurfaceAt(raycaster, meshes, dir, mid, R, frame.maxExtent, -meleeD * 0.04);
    if (!snap.snapped) continue;
    placed.push({
      id: s ? s.id : `ARC_${String(i + 1).padStart(2, '0')}`,
      role: s ? s.role : 'pave',
      cut: s && s.cut !== 'unknown' ? s.cut : 'round',
      position: [snap.pos.x, snap.pos.y, snap.pos.z],
      normal: [snap.normal.x, snap.normal.y, snap.normal.z],
      width: meleeW,
      length: meleeW,
      depth: meleeD,
      surfaceSnapped: true,
      color: s ? colorFor(s) : '#f4fbff',
      placementBasis: 'observed',
    });
  }

  resolveMeleeOverlaps(placed);
  return { placed, quality: checkAssemblyQuality(placed, emptyDecision) };
}

/**
 * Strategy 4: Linear / Multi-Tier Placement for Drop/Chandelier Earrings,
 * Tennis Bracelets, Necklaces (Tennis/Collar/Station), and Bar Pins.
 * Uses 2D-to-3D frontal correspondence with raycast surface snapping.
 */
function placeStonesOnLinearOrDropMesh(
  meshes: THREE.Object3D[],
  frame: CanonicalRingFrame,
  analysis: Analysis,
  stones: Stone[],
  colorFor: (s: Stone) => string,
  raycaster: THREE.Raycaster,
  emptyDecision: SymmetryDecision,
): { placed: PlacedStone3D[]; quality: AssemblyQualityReport } {
  const placed: PlacedStone3D[] = [];
  const bbox = new THREE.Box3();
  for (const m of meshes) bbox.expandByObject(m);
  const size = bbox.getSize(new THREE.Vector3());
  const mid = bbox.getCenter(new THREE.Vector3());
  const maxExt = Math.max(size.x, size.y, size.z, frame.maxExtent, 1e-3);

  const fNorm: [number, number, number] = [0, 0, 1];
  const rayDir = new THREE.Vector3(0, 0, -1);
  const startZ = mid.z + size.z * 0.65 + maxExt * 0.4;

  const refBox = analysis.photoContext?.ringBox ?? [50, 50, 950, 950];
  const refW = Math.max(10, refBox[3] - refBox[1]);
  const refH = Math.max(10, refBox[2] - refBox[0]);

  const maxStoneSpan = stones.length >= 6 ? maxExt * 0.13 : maxExt * 0.24;

  // Snap each detected stone using normalized 2D->3D correspondence onto the front surface.
  // If a center ray passes straight through a HOLLOW empty stone basket (hits.length === 0),
  // probe the 4 surrounding rim points at radius ~0.48*w to find the metal basket rim Z and seat the stone dead-center inside it!
  for (const s of stones.slice(0, 300)) {
    const sp = boxSpan(s);
    const nx = (sp.cx - refBox[1]) / refW - 0.5;
    const ny = 0.5 - (sp.cy - refBox[0]) / refH;
    const px = mid.x + nx * size.x * 0.94;
    const py = mid.y + ny * size.y * 0.94;
    const w = Math.max(maxExt * 0.025, Math.min(maxStoneSpan, (sp.w / refW) * size.x * 0.92));
    const l = Math.max(maxExt * 0.025, Math.min(maxStoneSpan, (sp.h / refH) * size.y * 0.92));
    const d = Math.min(w, l) * 0.6;

    raycaster.set(new THREE.Vector3(px, py, startZ), rayDir);
    let hits = raycaster.intersectObjects(meshes, true);
    if (hits.length === 0) {
      raycaster.set(new THREE.Vector3(px, py, mid.z - size.z * 0.65 - maxExt * 0.4), new THREE.Vector3(0, 0, 1));
      hits = raycaster.intersectObjects(meshes, true);
    }

    let seatX = px;
    let seatY = py;
    let seatZ = mid.z;
    let sign = 1;
    let snapped = false;

    if (hits.length > 0) {
      seatX = hits[0]!.point.x;
      seatY = hits[0]!.point.y;
      seatZ = hits[0]!.point.z;
      sign = seatZ >= mid.z ? 1 : -1;
      snapped = true;
    } else {
      // Hollow basket rim probe: sample 4 cardinal points around the empty basket opening
      const rx = Math.max(w * 0.52, maxExt * 0.02);
      const ry = Math.max(l * 0.52, maxExt * 0.02);
      const rimZs: number[] = [];
      for (const [dx, dy] of [[rx, 0], [-rx, 0], [0, ry], [0, -ry]] as const) {
        raycaster.set(new THREE.Vector3(px + dx, py + dy, startZ), rayDir);
        const rh = raycaster.intersectObjects(meshes, true);
        if (rh.length > 0) rimZs.push(rh[0]!.point.z);
      }
      if (rimZs.length >= 2) {
        rimZs.sort((a, b) => a - b);
        seatZ = rimZs[Math.floor(rimZs.length / 2)]!;
        sign = seatZ >= mid.z ? 1 : -1;
        snapped = true;
      }
    }

    if (!snapped) continue;
    placed.push({
      id: s.id,
      role: s.role,
      cut: s.cut === 'unknown' ? 'round' : s.cut,
      position: [seatX, seatY, seatZ + sign * d * 0.08],
      normal: [0, 0, sign],
      width: w,
      length: l,
      depth: d,
      surfaceSnapped: true,
      color: colorFor(s),
      placementBasis: 'observed',
    });
  }

  // Fallback: if 2D bounding boxes missed thin links on a tennis/line piece, sweep along the primary axis
  if (placed.length === 0 && stones.length > 0) {
    const isHorizontal = size.x >= size.y;
    const count = Math.min(300, stones.length);
    const span = (isHorizontal ? size.x : size.y) * 0.84;
    const w = Math.min(maxExt * 0.14, (span / Math.max(2, count)) * 0.85);
    const d = w * 0.6;
    for (let i = 0; i < count; i++) {
      const s = stones[i]!;
      const t = count === 1 ? 0 : (i / (count - 1)) - 0.5;
      const px = isHorizontal ? mid.x + t * span : mid.x;
      const py = isHorizontal ? mid.y : mid.y - t * span;
      raycaster.set(new THREE.Vector3(px, py, startZ), rayDir);
      const hits = raycaster.intersectObjects(meshes, true);
      if (hits.length === 0) continue;
      placed.push({
        id: s.id,
        role: s.role,
        cut: s.cut === 'unknown' ? 'round' : s.cut,
        position: [hits[0]!.point.x, hits[0]!.point.y, hits[0]!.point.z + d * 0.08],
        normal: fNorm,
        width: w,
        length: w,
        depth: d,
        surfaceSnapped: true,
        color: colorFor(s),
        placementBasis: 'observed',
      });
    }
  }

  resolveMeleeOverlaps(placed);
  return { placed, quality: checkAssemblyQuality(placed, emptyDecision) };
}

/** Universal alias for placeStonesOnRingMesh (handles all jewelry categories). */
export const placeStonesOnJewelryMesh = placeStonesOnRingMesh;

/** Gently shrink colliding melee stones (halo/pave) so adjacent stones never intersect. */
export function resolveMeleeOverlaps(placed: PlacedStone3D[]): void {
  for (let pass = 0; pass < 3; pass++) {
    let adjusted = false;
    for (let i = 0; i < placed.length; i++) {
      const a = placed[i]!;
      for (let j = i + 1; j < placed.length; j++) {
        const b = placed[j]!;
        const ra = Math.max(a.width, a.length) * 0.45;
        const rb = Math.max(b.width, b.length) * 0.45;
        const dist = Math.hypot(
          a.position[0] - b.position[0],
          a.position[1] - b.position[1],
          a.position[2] - b.position[2],
        );
        const minAllowed = (ra + rb) * 0.86;
        if (dist < minAllowed && dist > 1e-6) {
          const factor = Math.max(0.72, (dist / minAllowed) * 0.96);
          if (a.role === 'halo' || a.role === 'pave') {
            a.width *= factor;
            a.length *= factor;
            a.depth *= factor;
            adjusted = true;
          }
          if (b.role === 'halo' || b.role === 'pave') {
            b.width *= factor;
            b.length *= factor;
            b.depth *= factor;
            adjusted = true;
          }
        }
      }
    }
    if (!adjusted) break;
  }
}

/** Check stone-to-stone overlap clearance and floating/unsnapped stones. */
export function checkAssemblyQuality(
  placed: PlacedStone3D[],
  symmetryDecision: SymmetryDecision = { shouldMirror: false, meshSymmetryScore: 0, reason: 'Not evaluated.' },
  detectedCavityCount = 0,
): AssemblyQualityReport {
  const overlapPairs: [string, string][] = [];
  const floatingStoneIds: string[] = [];

  for (let i = 0; i < placed.length; i++) {
    const a = placed[i]!;
    if (!a.surfaceSnapped) floatingStoneIds.push(a.id);
    const ra = Math.max(a.width, a.length) * 0.45;
    for (let j = i + 1; j < placed.length; j++) {
      const b = placed[j]!;
      const rb = Math.max(b.width, b.length) * 0.45;
      const dist = Math.hypot(
        a.position[0] - b.position[0],
        a.position[1] - b.position[1],
        a.position[2] - b.position[2],
      );
      if (dist < (ra + rb) * 0.85) {
        overlapPairs.push([a.id, b.id]);
      }
    }
  }

  return {
    placedCount: placed.length,
    surfaceSnappedCount: placed.filter(p => p.surfaceSnapped).length,
    mirroredCount: placed.filter(p => p.placementBasis === 'inferred_3d_mirror').length,
    detectedCavityCount,
    gate3Pass: placed.length > 0 && overlapPairs.length === 0 && floatingStoneIds.length === 0,
    symmetryDecision,
    overlapPairs,
    floatingStoneIds,
    physicalScaleKnown: false,
    manufacturingReady: false,
  };
}
