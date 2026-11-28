import * as THREE from 'three';
import type { Analysis, Stone } from '../lab-schema';
import type { CanonicalRingFrame } from './ring-frame';
import type { ExtractedRingColors } from '../vision/color-extractor';

export type PlacedStone3D = {
  id: string;
  role: Stone['role'];
  cut: Stone['cut'];
  /** Position in canonical ring coordinates (center=0,0,0; X=shoulder, Y=crown, Z=hole). */
  position: [number, number, number];
  /** Outward surface normal (+Y of the gemstone aligns with this). */
  normal: [number, number, number];
  /** Width, length, depth in canonical mesh units. */
  width: number;
  length: number;
  depth: number;
  /** Whether a raycast hit the reconstructed 3D metal surface at this location. */
  surfaceSnapped: boolean;
  /** Visual color hint (white diamond default, or colored gem hex if known). */
  color: string;
  /** Provenance: directly observed from photo or inferred via 3-gate 3D symmetry mirroring. */
  placementBasis: 'observed' | 'inferred_3d_mirror';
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

type BasketMeasurement = {
  centerX: number;
  centerZ: number;
  prongTopY: number;
  basketBaseY: number;
  prongPlaneNormal: [number, number, number];
  innerRadius: number;
  innerRadiusX: number;
  innerRadiusZ: number;
  outerRadius: number;
  shankCenterY: number;
  shankOuterRadius: number;
  shankWidthZ: number;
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
      innerRadius: R * 0.26,
      innerRadiusX: R * 0.26,
      innerRadiusZ: R * 0.26,
      outerRadius: R * 0.32,
      shankCenterY: 0,
      shankOuterRadius: R,
      shankWidthZ: R * 0.22,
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
      innerRadius: R * 0.26,
      innerRadiusX: R * 0.26,
      innerRadiusZ: R * 0.26,
      outerRadius: R * 0.32,
      shankCenterY,
      shankOuterRadius,
      shankWidthZ,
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

  // Dynamic 3D Hollow Center Opening Detector:
  // Scan top-down over the crown bounding box to find the largest contiguous empty void
  // surrounded by crown metal. Gives exact center, width, length, and rim tilt for ANY
  // flat or tilted hollow semi-mount (round, oval, rectangular, cushion, or bezel).
  const rc = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const grid = 29;
  const spanX = Math.max((hMaxX - hMinX) * 0.55, R * 0.32);
  const spanZ = Math.max((hMaxZ - hMinZ) * 0.55, R * 0.32);
  const stepX = (spanX * 2) / (grid - 1);
  const stepZ = (spanZ * 2) / (grid - 1);
  const startY = maxY + R * 0.6;
  const crownFloorY = Math.max(shankCenterY + shankOuterRadius * 0.55, basketBaseY - R * 0.08);
  const isMetal = new Uint8Array(grid * grid);
  const hitYs = new Float32Array(grid * grid).fill(NaN);

  for (let iz = 0; iz < grid; iz++) {
    const z = cz - spanZ + iz * stepZ;
    for (let ix = 0; ix < grid; ix++) {
      const x = cx - spanX + ix * stepX;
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

  // Find the largest enclosed empty opening (the center gemstone seat!)
  const seen = new Uint8Array(grid * grid);
  let bestHole: number[] = [];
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
    if (comp.length > bestHole.length) bestHole = comp;
  }

  if (bestHole.length >= 6) {
    let minHx = Infinity, maxHx = -Infinity, minHz = Infinity, maxHz = -Infinity;
    const rimPts: THREE.Vector3[] = [];
    const rimSeen = new Uint8Array(grid * grid);
    for (const idx of bestHole) {
      const iz = Math.floor(idx / grid), ix = idx % grid;
      const x = cx - spanX + ix * stepX;
      const z = cz - spanZ + iz * stepZ;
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
            rimPts.push(new THREE.Vector3(cx - spanX + nx * stepX, hitYs[nIdx]!, cz - spanZ + nz * stepZ));
          }
        }
      }
    }
    cx = (minHx + maxHx) / 2;
    cz = (minHz + maxHz) / 2;
    innerRadiusX = Math.max(R * 0.14, (maxHx - minHx + stepX) / 2);
    innerRadiusZ = Math.max(R * 0.14, (maxHz - minHz + stepZ) / 2);
    prongTipRadius = (innerRadiusX + innerRadiusZ) / 2;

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
        if (n.y > 0.72) prongPlaneNormal = [n.x, n.y, n.z];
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
    innerRadius,
    innerRadiusX,
    innerRadiusZ,
    outerRadius,
    shankCenterY,
    shankOuterRadius,
    shankWidthZ,
  };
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

  // Size center diamond strictly to the measured 3D inner basket opening (independent X & Z spans)
  const isFancyCut = centerStone.cut !== 'round' && centerStone.cut !== 'unknown';
  const measuredW = Math.min(geom.outerRadius * 2.04, Math.max(geom.innerRadiusX * 2.02, R * 0.26));
  const measuredL = Math.min(geom.outerRadius * 2.25, Math.max(geom.innerRadiusZ * 2.02, R * 0.26));
  const centerWidth = isFancyCut ? measuredW : Math.min(geom.outerRadius * 2.08, Math.max(geom.innerRadius * 2.06, R * 0.26));
  const centerLength = isFancyCut ? measuredL : centerWidth;
  const centerDepth = Math.min(centerWidth, centerLength) * 0.6;

  // 1. Seat center stone directly inside the 4 measured prong tips, tilted to the exact 4-prong plane normal
  const pNorm = new THREE.Vector3(...geom.prongPlaneNormal).normalize();
  const centerPos = new THREE.Vector3(geom.centerX, geom.prongTopY, geom.centerZ).addScaledVector(pNorm, -centerDepth * 0.28);
  placed.push({
    id: centerStone.id,
    role: centerStone.role,
    cut: centerStone.cut,
    position: [centerPos.x, centerPos.y, centerPos.z],
    normal: [pNorm.x, pNorm.y, pNorm.z],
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
  if (halos.length > 0) {
    const isHiddenHalo =
      halos.some(s => /hidden|collar|gallery|under/i.test(s.label)) ||
      /hidden\s*halo|collar|under-?gallery/i.test(`${analysis.title} ${analysis.summary}`);

    if (isHiddenHalo) {
      const collarY = geom.basketBaseY + basketHeight * 0.36;
      const collarOrigin = new THREE.Vector3(geom.centerX, collarY, geom.centerZ);
      const collarCount = Math.max(halos.length, 10);
      const meleeW = Math.min(
        basketHeight * 0.32,
        ((2 * Math.PI * geom.outerRadius) / collarCount) * 0.72,
      );
      const meleeD = meleeW * 0.6;
      halos.forEach((s, i) => {
        const a = (i / halos.length) * 2 * Math.PI;
        const radDir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).normalize();
        const snap = snapToSurfaceAt(raycaster, meshes, radDir, collarOrigin, geom.outerRadius, frame.maxExtent, meleeD * 0.08);
        placed.push({
          id: s.id,
          role: s.role,
          cut: s.cut,
          position: [snap.pos.x, snap.pos.y, snap.pos.z],
          normal: [radDir.x, radDir.y, radDir.z],
          width: meleeW,
          length: meleeW,
          depth: meleeD,
          surfaceSnapped: snap.snapped,
          color: colorFor(s),
          placementBasis: 'observed',
        });
      });
    } else {
      // Gate 3: scan the actual 3D crown/halo mesh for drilled seat cavities first
      const cavities = detectCrownCavitySeats(raycaster, meshes, geom, frame.maxExtent);
      detectedCavityCount = cavities.length;
      const defaultMeleeW = Math.min(
        centerWidth * 0.22,
        Math.max(centerWidth * 0.1, ((2 * Math.PI * (centerWidth * 0.65)) / Math.max(8, halos.length)) * 0.78),
      );

      if (cavities.length >= Math.min(4, Math.max(2, Math.floor(halos.length * 0.4)))) {
        // Snap halo diamonds directly into the real 3D drilled seat cavities on the mesh
        const slotCount = Math.min(halos.length, cavities.length);
        for (let i = 0; i < slotCount; i++) {
          const s = halos[i]!;
          const cav = cavities[Math.floor((i * cavities.length) / slotCount)]!;
          const w = Math.min(defaultMeleeW * 1.15, Math.max(defaultMeleeW * 0.78, cav.diameter * 0.96));
          placed.push({
            id: s.id,
            role: s.role,
            cut: s.cut === 'unknown' ? 'round' : s.cut,
            position: [cav.x, cav.y + w * 0.24, cav.z],
            normal: cav.normal,
            width: w,
            length: w,
            depth: w * 0.6,
            surfaceSnapped: true,
            color: colorFor(s),
            placementBasis: 'observed',
          });
        }
      } else {
        // Raycast-snapped halo rim fallback (supports rectangular/emerald AND elliptical/round halos)
        const isRectCut = ['emerald', 'radiant', 'princess', 'asscher', 'baguette', 'cushion'].includes(centerStone.cut);
        const rx = Math.max(geom.innerRadiusX, centerWidth * 0.56) + defaultMeleeW * 0.55;
        const rz = Math.max(geom.innerRadiusZ, centerLength * 0.56) + defaultMeleeW * 0.55;
        const down = new THREE.Vector3(0, -1, 0);
        const rayTopY = geom.prongTopY + frame.maxExtent * 0.5;
        const haloCount = Math.min(halos.length, Math.max(12, Math.floor((2 * Math.PI * ((rx + rz) / 2)) / (defaultMeleeW * 1.08))));
        halos.slice(0, haloCount).forEach((s, i) => {
          const a = (i / haloCount) * 2 * Math.PI;
          const cosA = Math.cos(a), sinA = Math.sin(a);
          // Superellipse (p=4) hugs rectangular halos cleanly; standard ellipse (p=2) hugs round/oval halos
          const scale = isRectCut
            ? 1 / Math.pow(Math.pow(Math.abs(cosA), 4) + Math.pow(Math.abs(sinA), 4), 0.25)
            : 1;
          const hx = geom.centerX + cosA * scale * rx;
          const hz = geom.centerZ + sinA * scale * rz;
          raycaster.set(new THREE.Vector3(hx, rayTopY, hz), down);
          const hits = raycaster.intersectObjects(meshes, true);
          const hitY = hits.length > 0 ? hits[0]!.point.y : centerPos.y - centerDepth * 0.08;
          placed.push({
            id: s.id,
            role: s.role,
            cut: s.cut === 'unknown' ? 'round' : s.cut,
            position: [hx, hitY + defaultMeleeW * 0.22, hz],
            normal: geom.prongPlaneNormal,
            width: defaultMeleeW,
            length: defaultMeleeW,
            depth: defaultMeleeW * 0.6,
            surfaceSnapped: hits.length > 0,
            color: colorFor(s),
            placementBasis: 'observed',
          });
        });
      }
    }
  }

  // 4. Pavé shoulder channels: single crisp center-channel row per shoulder (no doubled/overlapping rows),
  //    elevated slightly (embed = 0.16 * depth) so the open-side pavé girdle/side facets remain visible.
  if (paves.length > 0) {
    const leftPaves = paves.filter(s => boxSpan(s).cx <= centerSpan.cx);
    const rightPaves = paves.filter(s => boxSpan(s).cx > centerSpan.cx);

    const startAngle = Math.min(0.58, Math.max(0.32, (geom.outerRadius * 1.25) / Math.max(geom.shankOuterRadius, 1e-3)));
    const leftEndAngle = detectChannelEndAngle(raycaster, meshes, geom, frame.maxExtent, -1, startAngle, 1.68);
    const rightEndAngle = detectChannelEndAngle(raycaster, meshes, geom, frame.maxExtent, 1, startAngle, 1.68);
    const endAngle = Math.max(leftEndAngle, rightEndAngle);
    const maxPerSide = Math.min(14, Math.max(6, leftPaves.length, rightPaves.length));
    const arcLen = (endAngle - startAngle) * geom.shankOuterRadius;
    const meleeW = Math.min(
      geom.shankWidthZ * 0.68,
      Math.max(geom.shankOuterRadius * 0.062, (arcLen / maxPerSide) * 0.90),
    );
    const meleeD = meleeW * 0.62;

    const isSplitShank =
      analysis.ring.shankStyle === 'split' ||
      /split[\s-]*shank/i.test(`${analysis.title} ${analysis.summary}`);

    const placePaveSide = (group: Stone[], side: -1 | 1) => {
      if (group.length === 0) return;
      const ordered = [...group].sort((a, b) => boxSpan(a).cy - boxSpan(b).cy);
      if (isSplitShank) {
        // Split-shank V-arms: place two diverging rows along +/-Z tapering together toward the solid shank
        const perArm = Math.min(Math.ceil(ordered.length / 2), Math.max(2, Math.floor(arcLen / (meleeW * 1.15))));
        const armW = meleeW * 0.84;
        const armD = armW * 0.62;
        let idx = 0;
        for (const zSign of [-1, 1] as const) {
          for (let slot = 0; slot < perArm && idx < ordered.length; slot++, idx++) {
            const s = ordered[idx]!;
            const frac = perArm > 1 ? slot / (perArm - 1) : 0;
            const theta = side * (startAngle + frac * (endAngle - startAngle) * 0.85);
            const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
            // V-taper: wide near halo (0.36 * shankWidthZ), converging toward solid shank (0.08 * shankWidthZ)
            const zOff = zSign * geom.shankWidthZ * (0.36 * (1 - frac) + 0.08 * frac);
            const rowOrigin = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ + zOff);
            const snap = snapToSurfaceAt(raycaster, meshes, dir, rowOrigin, geom.shankOuterRadius, frame.maxExtent, -armD * 0.22);
            placed.push({
              id: s.id,
              role: 'pave',
              cut: s.cut === 'unknown' ? 'round' : s.cut,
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

      // Single-row shoulder channel: cap stones per shoulder to what physically fits without overlapping
      const fitCount = Math.min(ordered.length, Math.max(1, Math.floor(arcLen / (meleeW * 1.04))));
      const picked = ordered.slice(0, fitCount);
      picked.forEach((s, slot) => {
        const frac = picked.length > 1 ? slot / (picked.length - 1) : 0;
        const theta = side * (startAngle + frac * (endAngle - startAngle));
        const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
        const rowOrigin = new THREE.Vector3(geom.centerX, geom.shankCenterY, geom.centerZ);
        // Seat girdle cleanly proud of the channel ridge (-0.18 * depth) so full crown + facets sparkle
        const snap = snapToSurfaceAt(raycaster, meshes, dir, rowOrigin, geom.shankOuterRadius, frame.maxExtent, -meleeD * 0.18);
        placed.push({
          id: s.id,
          role: 'pave',
          cut: s.cut === 'unknown' ? 'round' : s.cut,
          position: [snap.pos.x, snap.pos.y, snap.pos.z],
          normal: [snap.normal.x, snap.normal.y, snap.normal.z],
          width: meleeW,
          length: meleeW,
          depth: meleeD,
          surfaceSnapped: snap.snapped,
          color: '#f4fbff',
          placementBasis: 'observed',
        });
      });
    };

    placePaveSide(leftPaves, -1);
    placePaveSide(rightPaves, 1);
  }

  // 5. Accent stones (e.g. inner-band secret diamond or gallery accent).
  accents.forEach((s, i) => {
    const sp = boxSpan(s);
    const w = Math.min(centerWidth * 0.25, Math.max(R * 0.06, centerWidth * (sp.w / centerSpan.w)));
    const isInner = s.label.toLowerCase().includes('inner') || s.label.toLowerCase().includes('inside');
    const dir = isInner ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(i % 2 === 0 ? -0.4 : 0.4, 0.9, 0).normalize();
    const pos = isInner
      ? new THREE.Vector3(0, -R * 0.78, 0)
      : snapToSurface(raycaster, meshes, dir, R, frame.maxExtent, w * 0.2).pos;
    placed.push({
      id: s.id,
      role: s.role,
      cut: s.cut,
      position: [pos.x, pos.y, pos.z],
      normal: isInner ? [0, 1, 0] : [dir.x, dir.y, dir.z],
      width: w,
      length: w,
      depth: w * 0.55,
      surfaceSnapped: !isInner,
      color: guessGemColor(s, analysis.summary),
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
      const minClearance = Math.max(s.width, s.length) * 1.15;
      const alreadyPresent = placed.some(existing =>
        Math.hypot(existing.position[0] - mx, existing.position[1] - my, existing.position[2] - mz) < minClearance,
      );
      if (alreadyPresent) continue;

      // Per-stone 3D metal verification: require solid metal at the mirrored surface.
      const mirrorDir = new THREE.Vector3(-s.normal[0], s.normal[1], s.normal[2]);
      if (mirrorDir.lengthSq() < 1e-6) continue;
      mirrorDir.normalize();
      const snap = snapToSurface(raycaster, meshes, mirrorDir, R * 0.98, frame.maxExtent, s.width * 0.2);
      if (!snap.snapped) continue;
      const drift = Math.hypot(snap.pos.x - mx, snap.pos.y - my, snap.pos.z - mz);
      if (drift > maxSnapDrift) continue;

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

/** Gently shrink colliding melee stones (halo/pave) so adjacent stones never intersect. */
function resolveMeleeOverlaps(placed: PlacedStone3D[]): void {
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
