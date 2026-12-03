import * as THREE from 'three';

export type CanonicalRingFrame = {
  /** Center of the ring's bounding volume in mesh coordinates. */
  center: THREE.Vector3;
  /** Unit axis passing through the finger hole (perpendicular to the ring plane). */
  holeAxis: THREE.Vector3;
  /** Unit axis pointing from the ring center toward the main stone head/crown. */
  crownAxis: THREE.Vector3;
  /** Unit axis completing the right-handed basis (left-right across the shoulders). */
  shoulderAxis: THREE.Vector3;
  /** Estimated outer radius of the ring shank in mesh units. */
  outerRadius: number;
  /** Largest bounding-box dimension of the mesh. */
  maxExtent: number;
  /** World-to-canonical rotation matrix (maps mesh axes -> X=shoulder, Y=crown, Z=hole). */
  toCanonical: THREE.Matrix4;
};

/**
 * Sample mesh vertices (bounded for speed on 1M+ vertex meshes) to estimate
 * the ring's hole axis (minimum variance direction) and crown axis (thickest/farthest head).
 */
export function estimateRingFrame(meshRoot: THREE.Object3D): CanonicalRingFrame {
  meshRoot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(meshRoot);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxExtent = Math.max(size.x, size.y, size.z, 1e-4);

  // Collect up to ~12,000 evenly sampled world-space vertices.
  const pts: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();
  let totalVerts = 0;
  meshRoot.traverse(obj => {
    if (obj instanceof THREE.Mesh && obj.geometry?.attributes?.position) {
      totalVerts += obj.geometry.attributes.position.count;
    }
  });
  const stride = Math.max(1, Math.floor(totalVerts / 12000));

  meshRoot.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += stride) {
      tmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld).sub(center);
      pts.push(tmp.clone());
    }
  });

  if (pts.length < 16) {
    return {
      center,
      holeAxis: new THREE.Vector3(0, 0, 1),
      crownAxis: new THREE.Vector3(0, 1, 0),
      shoulderAxis: new THREE.Vector3(1, 0, 0),
      outerRadius: maxExtent * 0.45,
      maxExtent,
      toCanonical: new THREE.Matrix4(),
    };
  }

  // 1. Compute 3x3 covariance matrix to find the ring plane normal (smallest eigenvector).
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of pts) {
    xx += p.x * p.x; xy += p.x * p.y; xz += p.x * p.z;
    yy += p.y * p.y; yz += p.y * p.z; zz += p.z * p.z;
  }
  const n = pts.length;
  xx /= n; xy /= n; xz /= n; yy /= n; yz /= n; zz /= n;

  const { minVec: holeAxis } = symmetricEigen3x3(xx, xy, xz, yy, yz, zz);

  // Enforce deterministic sign for `holeAxis` (mapped to canonical +Z):
  // - For flat-lay ring photos (finger hole roughly vertical in raw GLB, |holeAxis.y| >= 0.5):
  //   photo-UP is raw +Y, which must map to canonical -Z (top of screen when viewed from +Y/+Z),
  //   so ensure holeAxis.y < 0 (prevents tiara / chevron / cluster crowns from flipping upside down!).
  // - For upright standing ring photos (|holeAxis.y| < 0.5):
  //   keep the photo's front (+Z or +X) facing canonical +Z toward the viewer camera.
  if (Math.abs(holeAxis.y) >= 0.5) {
    if (holeAxis.y > 0) holeAxis.negate();
  } else if (Math.abs(holeAxis.z) >= 0.25) {
    if (holeAxis.z < 0) holeAxis.negate();
  } else if (holeAxis.x < 0) {
    holeAxis.negate();
  }

  // Build two orthonormal basis vectors (u, v) spanning the ring plane.
  const ref = Math.abs(holeAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, holeAxis).normalize();
  const v = new THREE.Vector3().crossVectors(holeAxis, u).normalize();

  // 2. Find the crown/head direction by binning radial extent + local vertex density across 36 angular sectors.
  const bins = 36;
  const maxR = new Float64Array(bins);
  const count = new Float64Array(bins);
  const allR: number[] = [];

  for (const p of pts) {
    const pu = p.dot(u);
    const pv = p.dot(v);
    const r = Math.hypot(pu, pv);
    if (r < maxExtent * 0.15) continue;
    allR.push(r);
    const angle = Math.atan2(pv, pu); // -pi..pi
    const idx = Math.floor(((angle + Math.PI) / (2 * Math.PI)) * bins) % bins;
    if (r > maxR[idx]!) maxR[idx] = r;
    count[idx] = count[idx]! + 1;
  }

  // Head/crown sector has the highest combination of radial protrusion + mass density.
  let bestBin = 0;
  let bestScore = -1;
  const maxCount = Math.max(1, ...count);
  for (let i = 0; i < bins; i++) {
    const prev = (i + bins - 1) % bins;
    const next = (i + 1) % bins;
    const smoothR = (maxR[prev]! + 2 * maxR[i]! + maxR[next]!) / 4;
    const smoothC = (count[prev]! + 2 * count[i]! + count[next]!) / (4 * maxCount);
    const score = smoothR * (0.7 + 0.3 * smoothC);
    if (score > bestScore) {
      bestScore = score;
      bestBin = i;
    }
  }

  const bestAngle = ((bestBin + 0.5) / bins) * 2 * Math.PI - Math.PI;
  let crownAxis = new THREE.Vector3()
    .addScaledVector(u, Math.cos(bestAngle))
    .addScaledVector(v, Math.sin(bestAngle))
    .normalize();

  // Median radial distance approximates the shank outer radius.
  allR.sort((a, b) => a - b);
  const outerRadius = allR.length > 0 ? allR[Math.floor(allR.length * 0.72)]! : maxExtent * 0.45;

  // Refine crownAxis using the exact centroid of the protruding head/basket cluster
  // (vertices protruding cleanly beyond the shank outer radius within ±45° of the rough crown direction).
  let headU = 0, headV = 0, headCount = 0;
  const rThreshold = outerRadius * 1.12;
  const cosRough = Math.cos(bestAngle);
  const sinRough = Math.sin(bestAngle);
  for (const p of pts) {
    const pu = p.dot(u);
    const pv = p.dot(v);
    const r = Math.hypot(pu, pv);
    if (r < rThreshold) continue;
    const dotRough = (pu * cosRough + pv * sinRough) / Math.max(r, 1e-6);
    if (dotRough > 0.7) {
      headU += pu;
      headV += pv;
      headCount++;
    }
  }
  if (headCount >= 12) {
    const refinedAngle = Math.atan2(headV / headCount, headU / headCount);
    crownAxis = new THREE.Vector3()
      .addScaledVector(u, Math.cos(refinedAngle))
      .addScaledVector(v, Math.sin(refinedAngle))
      .normalize();
  }

  const shoulderAxis = new THREE.Vector3().crossVectors(crownAxis, holeAxis).normalize();

  // Orthonormal rotation matrix mapping mesh frame -> canonical (X=shoulder, Y=crown, Z=hole).
  const basis = new THREE.Matrix4().makeBasis(shoulderAxis, crownAxis, holeAxis);
  const toCanonical = basis.clone().transpose();

  return {
    center,
    holeAxis,
    crownAxis,
    shoulderAxis,
    outerRadius,
    maxExtent,
    toCanonical,
  };
}

/**
 * Category-aware canonical 3D frame estimator for ANY jewelry item:
 * - `ring`: X=shoulder, Y=crown up, Z=finger hole (delegates to estimateRingFrame).
 * - `bangle` / cuff `bracelet`: wrist-bore axis along Z, focal/clasp up along +Y.
 * - `pendant` / `earring` / `brooch` / `cufflink` / `necklace` / `tennis` / `other`:
 *   frontal-plane alignment with thickness along Z, upright/vertical along +Y, width along X.
 */
export function estimateJewelryFrame(
  meshRoot: THREE.Object3D,
  category: string = 'ring',
  subType: string = '',
): CanonicalRingFrame {
  const cat = (category || 'ring').toLowerCase();
  const sub = (subType || '').toLowerCase();

  if (cat === 'ring') {
    return estimateRingFrame(meshRoot);
  }
  if (cat === 'bangle' || (cat === 'bracelet' && !['tennis', 'link_bracelet', 'charm_bracelet'].includes(sub))) {
    return estimateRingFrame(meshRoot);
  }
  if (cat === 'earring' && (sub === 'hoop' || sub === 'huggie')) {
    return estimateRingFrame(meshRoot);
  }

  // Frontal / Linear jewelry (pendants, studs, drops, chandeliers, brooches, cufflinks, necklaces, tennis bracelets)
  meshRoot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(meshRoot);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxExtent = Math.max(size.x, size.y, size.z, 1e-4);

  const pts: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();
  let totalVerts = 0;
  meshRoot.traverse(obj => {
    if (obj instanceof THREE.Mesh && obj.geometry?.attributes?.position) {
      totalVerts += obj.geometry.attributes.position.count;
    }
  });
  const stride = Math.max(1, Math.floor(totalVerts / 12000));
  meshRoot.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += stride) {
      tmp.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld).sub(center);
      pts.push(tmp.clone());
    }
  });

  if (pts.length < 16) {
    return {
      center,
      holeAxis: new THREE.Vector3(0, 0, 1),
      crownAxis: new THREE.Vector3(0, 1, 0),
      shoulderAxis: new THREE.Vector3(1, 0, 0),
      outerRadius: maxExtent * 0.45,
      maxExtent,
      toCanonical: new THREE.Matrix4(),
    };
  }

  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of pts) {
    xx += p.x * p.x; xy += p.x * p.y; xz += p.x * p.z;
    yy += p.y * p.y; yz += p.y * p.z; zz += p.z * p.z;
  }
  const n = pts.length;
  xx /= n; xy /= n; xz /= n; yy /= n; yz /= n; zz /= n;

  const { minVec, midVec, maxVec } = symmetricEigen3x3(xx, xy, xz, yy, yz, zz);
  // Thickness axis -> Z (prefer +Z alignment)
  const holeAxis = minVec.z < 0 ? minVec.clone().negate() : minVec.clone();

  // Wide horizontal pieces (tennis bracelets, collar necklaces, bar pins) keep longest axis on X;
  // tall pieces (pendants, drops, earrings, brooches) keep longest axis on Y (aligned with world +Y).
  const isHorizontalLinear =
    cat === 'necklace' ||
    cat === 'bracelet' ||
    sub === 'bar_pin' ||
    sub === 'tennis' ||
    sub === 'collar_or_choker';

  const worldUp = new THREE.Vector3(0, 1, 0);
  let crownAxis: THREE.Vector3;
  if (isHorizontalLinear) {
    // Pick whichever of (midVec, maxVec) is closer to world Y as up
    crownAxis = Math.abs(midVec.dot(worldUp)) >= Math.abs(maxVec.dot(worldUp))
      ? midVec.clone()
      : maxVec.clone();
  } else {
    // Vertical frontal pieces: pick tallest axis (maxVec) if reasonably vertical, else whichever aligns with world Y
    crownAxis = Math.abs(maxVec.dot(worldUp)) >= 0.35
      ? maxVec.clone()
      : (Math.abs(midVec.dot(worldUp)) >= Math.abs(maxVec.dot(worldUp)) ? midVec.clone() : maxVec.clone());
  }
  if (crownAxis.dot(worldUp) < 0) crownAxis.negate();

  // Re-orthogonalize right-handed basis (X=shoulder, Y=crown, Z=front)
  const shoulderAxis = new THREE.Vector3().crossVectors(crownAxis, holeAxis).normalize();
  crownAxis = new THREE.Vector3().crossVectors(holeAxis, shoulderAxis).normalize();

  const basis = new THREE.Matrix4().makeBasis(shoulderAxis, crownAxis, holeAxis);
  const toCanonical = basis.clone().transpose();

  return {
    center,
    holeAxis,
    crownAxis,
    shoulderAxis,
    outerRadius: maxExtent * 0.45,
    maxExtent,
    toCanonical,
  };
}

/** Jacobi eigenvalue solver for a 3x3 symmetric matrix; returns unit eigenvectors sorted ascending (min, mid, max). */
function symmetricEigen3x3(
  a00: number, a01: number, a02: number,
  a11: number, a12: number, a22: number,
): { minVec: THREE.Vector3; midVec: THREE.Vector3; maxVec: THREE.Vector3 } {
  const A = [
    [a00, a01, a02],
    [a01, a11, a12],
    [a02, a12, a22],
  ];
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 24; iter++) {
    // Pick largest off-diagonal element
    let p = 0, q = 1;
    let maxOff = Math.abs(A[0]![1]!);
    if (Math.abs(A[0]![2]!) > maxOff) { p = 0; q = 2; maxOff = Math.abs(A[0]![2]!); }
    if (Math.abs(A[1]![2]!) > maxOff) { p = 1; q = 2; maxOff = Math.abs(A[1]![2]!); }
    if (maxOff < 1e-12) break;

    const app = A[p]![p]!, aqq = A[q]![q]!, apq = A[p]![q]!;
    const tau = (aqq - app) / (2 * apq);
    const t = Math.sign(tau || 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    A[p]![p] = app - t * apq;
    A[q]![q] = aqq + t * apq;
    A[p]![q] = A[q]![p] = 0;

    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const arp = A[r]![p]!, arq = A[r]![q]!;
        A[r]![p] = A[p]![r] = c * arp - s * arq;
        A[r]![q] = A[q]![r] = s * arp + c * arq;
      }
      const vrp = V[r]![p]!, vrq = V[r]![q]!;
      V[r]![p] = c * vrp - s * vrq;
      V[r]![q] = s * vrp + c * vrq;
    }
  }

  const order = [0, 1, 2].sort((i, j) => A[i]![i]! - A[j]![j]!);
  const vecAt = (idx: number) => new THREE.Vector3(V[0]![idx]!, V[1]![idx]!, V[2]![idx]!).normalize();
  return {
    minVec: vecAt(order[0]!),
    midVec: vecAt(order[1]!),
    maxVec: vecAt(order[2]!),
  };
}
