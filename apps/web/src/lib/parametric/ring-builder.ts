import * as THREE from 'three';
import { gemstoneTriangles } from '../assembly';
import { cutProfile } from '../cut-profile';
import {
  buildAdaptiveHeadGroup,
  cutAspectRatio,
  type CustomizableCut,
} from '../reconstruction/adaptive-head';
import {
  bindDiamondTracerRenderHook,
  createDiamondTracerMaterial,
} from '../shaders/diamond-tracer';
import type { ParametricRingDNA, SideStoneCut } from './ring-dna';

export type RingPlacedStoneMm = {
  id: string;
  role: 'center' | 'halo' | 'pave' | 'shoulder';
  cut: CustomizableCut | SideStoneCut;
  position: [number, number, number];
  normal: [number, number, number];
  width: number;
  length: number;
  depth: number;
  color: string;
  rotationQuaternion?: [number, number, number, number];
};

export type BuiltParametricRing = {
  root: THREE.Group;
  metalGroup: THREE.Group;
  gemGroup: THREE.Group;
  placedStonesMm: RingPlacedStoneMm[];
  stoneIds: {
    center: string;
    halo: string[];
    side: string[];
  };
  stats: {
    totalStones: number;
    haloStones: number;
    sideStones: number;
    innerDiameterMm: number;
    centerWidthMm: number;
    centerLengthMm: number;
  };
};

function makeMetalMat(hex: string, roughness = 0.08): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    metalness: 1.0,
    roughness,
    envMapIntensity: 2.3,
  });
}

function makeGemMesh(
  id: string,
  role: 'center' | 'halo' | 'pave',
  cut: CustomizableCut | SideStoneCut,
  widthMm: number,
  depthMm: number,
  lengthMm: number,
  colorHex: string,
  diamondEnv?: THREE.Texture,
): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(gemstoneTriangles(cut), 3));
  geo.scale(widthMm, depthMm, lengthMm);
  geo.computeVertexNormals();

  const exportMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colorHex),
    metalness: 0.04,
    roughness: 0.04,
    transmission: 0.78,
    ior: 2.417,
    thickness: depthMm * 2.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.4,
  });

  const mat: THREE.Material = diamondEnv
    ? createDiamondTracerMaterial(geo, diamondEnv, { color: colorHex })
    : exportMat;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `Gemstone ${id} — ${cut}`;
  mesh.userData = {
    stoneId: id,
    stoneRole: role,
    cut,
    exportMaterial: exportMat,
    auditColor: colorHex,
    physicalScaleKnown: true,
    units: 'mm',
  };
  if (mat instanceof THREE.ShaderMaterial) {
    bindDiamondTracerRenderHook(mesh, mat);
  }
  return mesh;
}

/** Sample `count` evenly arc-length spaced points & outward tangents along a closed 2D contour `[x, z]`. */
function sampleClosedContour(
  pts: Array<[number, number]>,
  count: number,
): Array<{ x: number; z: number; tx: number; tz: number; nx: number; nz: number }> {
  if (pts.length < 3 || count <= 0) return [];
  const cumLen: number[] = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i % pts.length]!;
    cumLen.push(cumLen[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cumLen[cumLen.length - 1]!;
  if (total < 1e-6) return [];

  const result: Array<{ x: number; z: number; tx: number; tz: number; nx: number; nz: number }> = [];
  for (let k = 0; k < count; k++) {
    const target = (k / count) * total;
    let seg = 0;
    while (seg < pts.length - 1 && cumLen[seg + 1]! < target) seg++;
    const a = pts[seg]!;
    const b = pts[(seg + 1) % pts.length]!;
    const segLen = Math.max(1e-6, cumLen[seg + 1]! - cumLen[seg]!);
    const t = (target - cumLen[seg]!) / segLen;
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[1] + (b[1] - a[1]) * t;
    const tx = (b[0] - a[0]) / segLen;
    const tz = (b[1] - a[1]) / segLen;
    // Outward normal in XZ plane (point away from origin)
    let nx = tz;
    let nz = -tx;
    if (nx * x + nz * z < 0) {
      nx = -nx;
      nz = -nz;
    }
    result.push({ x, z, tx, tz, nx, nz });
  }
  return result;
}

/** Build a smooth closed comfort-fit shank sweep in millimeters around the Z finger axis. */
function buildShankGeometry(
  innerR: number,
  widthMm: number,
  thicknessMm: number,
  style: ParametricRingDNA['shank']['style'],
  headHalfX: number,
  armSign: -1 | 0 | 1 = 0,
): THREE.BufferGeometry {
  const segs = 128;
  const profSegs = 20;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2; // 0 = top (+Y), PI = bottom (-Y)
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    // Distance from top crown (0 at top, 1 at bottom)
    const topProximity = Math.max(0, cosT);

    // Style-driven radial rise & width taper
    let radialBoost = 0;
    let localW = widthMm;
    let localT = thicknessMm;
    let zShift = 0;

    if (style === 'tapered') {
      localW = widthMm * (1 - 0.16 * topProximity);
    } else if (style === 'cathedral') {
      const shoulderFactor = Math.exp(-Math.pow((Math.abs(sinT) - 0.36) / 0.22, 2)) * (cosT > 0 ? 1 : 0);
      radialBoost = shoulderFactor * thicknessMm * 0.72;
    } else if (style === 'split' && armSign !== 0) {
      // Twin arms diverge cleanly in ±Z near the top crown and merge smoothly below mid-ring
      const splitWeight = Math.pow(Math.max(0, cosT), 1.6);
      zShift = armSign * splitWeight * Math.max(widthMm * 0.65, headHalfX * 0.42);
      localW = widthMm * (0.58 + 0.42 * (1 - splitWeight));
    }

    const rCenter = innerR + localT * 0.5 + radialBoost;
    const cx = sinT * rCenter;
    const cy = cosT * rCenter;

    for (let j = 0; j <= profSegs; j++) {
      const phi = (j / profSegs) * Math.PI * 2;
      // Comfort-fit D-profile: gently curved inner bore, fuller outer dome
      const cPhi = Math.cos(phi);
      const sPhi = Math.sin(phi);
      const radOff = cPhi * (localT * 0.5) * (cPhi < 0 ? 0.88 : 1.0);
      const zOff = sPhi * (localW * 0.5) + zShift;

      const px = cx + sinT * radOff;
      const py = cy + cosT * radOff;
      const pz = zOff;
      positions.push(px, py, pz);
    }
  }

  const ringStride = profSegs + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < profSegs; j++) {
      const a = i * ringStride + j;
      const b = (i + 1) * ringStride + j;
      const c = (i + 1) * ringStride + (j + 1);
      const d = i * ringStride + (j + 1);
      // Outward-facing CCW winding (positive signed volume for STL/Rhino/casting)
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Add shape-fitted prongs around an individual halo or side smaller diamond. */
export function addFittedMeleeProngs(
  cut: SideStoneCut,
  stoneCenter: THREE.Vector3,
  normal: THREE.Vector3,
  tangent: THREE.Vector3,
  sideVec: THREE.Vector3,
  widthMm: number,
  lengthMm: number,
  depthMm: number,
  beadsOut: Array<{ pos: THREE.Vector3; sx: number; sy: number; sz: number; quat: THREE.Quaternion }>,
  isFirstInOpenRow = false,
  isLastInOpenRow = false,
) {
  const up = new THREE.Vector3(0, 1, 0);
  const basisMat = new THREE.Matrix4().makeBasis(tangent, normal, sideVec);
  const quat = new THREE.Quaternion().setFromRotationMatrix(basisMat);
  const lift = depthMm * 0.24;

  if (cut === 'marquise' || cut === 'pear') {
    // Protective tip V-prongs along tangent ends + 2 flanking side beads
    const tipR = widthMm * 0.16;
    const tipOff = lengthMm * 0.48;
    const sideOff = widthMm * 0.46;
    beadsOut.push(
      { pos: stoneCenter.clone().addScaledVector(tangent, tipOff).addScaledVector(normal, lift), sx: tipR * 1.15, sy: tipR * 1.3, sz: tipR * 1.15, quat },
      { pos: stoneCenter.clone().addScaledVector(tangent, -tipOff).addScaledVector(normal, lift), sx: tipR * 1.15, sy: tipR * 1.3, sz: tipR * 1.15, quat },
      { pos: stoneCenter.clone().addScaledVector(sideVec, sideOff).addScaledVector(normal, lift * 0.85), sx: tipR * 0.85, sy: tipR * 1.0, sz: tipR * 0.85, quat },
      { pos: stoneCenter.clone().addScaledVector(sideVec, -sideOff).addScaledVector(normal, lift * 0.85), sx: tipR * 0.85, sy: tipR * 1.0, sz: tipR * 0.85, quat },
    );
    return;
  }

  if (cut === 'princess' || cut === 'baguette') {
    // Crisp rectangular corner prongs / shared bar prongs hugging all 4 corners cleanly
    const barR = widthMm * 0.135;
    const tOff = lengthMm * 0.49;
    const sOff = widthMm * 0.47;
    const addCornerPair = (dirSign: number) => {
      beadsOut.push(
        {
          pos: stoneCenter.clone().addScaledVector(tangent, dirSign * tOff).addScaledVector(sideVec, sOff).addScaledVector(normal, lift),
          sx: barR * 0.9, sy: barR * 1.35, sz: barR * 1.25, quat,
        },
        {
          pos: stoneCenter.clone().addScaledVector(tangent, dirSign * tOff).addScaledVector(sideVec, -sOff).addScaledVector(normal, lift),
          sx: barR * 0.9, sy: barR * 1.35, sz: barR * 1.25, quat,
        },
      );
    };
    addCornerPair(1);
    if (isFirstInOpenRow || isLastInOpenRow) addCornerPair(-1);
    return;
  }

  // Round & Oval: classic 4-corner shared-prong beads
  const beadR = widthMm * 0.145;
  const tOff = lengthMm * 0.48;
  const sOff = widthMm * 0.45;
  const qUp = new THREE.Quaternion().setFromUnitVectors(up, normal);
  beadsOut.push(
    { pos: stoneCenter.clone().addScaledVector(tangent, tOff).addScaledVector(sideVec, sOff).addScaledVector(normal, lift), sx: beadR, sy: beadR * 1.2, sz: beadR, quat: qUp },
    { pos: stoneCenter.clone().addScaledVector(tangent, tOff).addScaledVector(sideVec, -sOff).addScaledVector(normal, lift), sx: beadR, sy: beadR * 1.2, sz: beadR, quat: qUp },
  );
  if (isFirstInOpenRow) {
    beadsOut.push(
      { pos: stoneCenter.clone().addScaledVector(tangent, -tOff).addScaledVector(sideVec, sOff).addScaledVector(normal, lift), sx: beadR, sy: beadR * 1.2, sz: beadR, quat: qUp },
      { pos: stoneCenter.clone().addScaledVector(tangent, -tOff).addScaledVector(sideVec, -sOff).addScaledVector(normal, lift), sx: beadR, sy: beadR * 1.2, sz: beadR, quat: qUp },
    );
  }
}

/**
 * Build a complete, millimeter-accurate Modular Parametric Ring where:
 * - Changing Center Cut morphs the Center Diamond, Prongs/V-Prongs/Bezel, Gallery Basket,
 *   AND the entire Halo Metal Rim + Halo Diamond Path seamlessly together!
 * - Changing Halo or Side Stone Cut morphs their diamonds AND auto-fits their prongs!
 */
export function buildParametricRing(
  dna: ParametricRingDNA,
  options?: { diamondEnv?: THREE.Texture; roughness?: number; selectedStoneIds?: string[] },
): BuiltParametricRing {
  const root = new THREE.Group();
  root.name = 'Parametric Modular Ring';

  const metalGroup = new THREE.Group();
  metalGroup.name = 'Parametric_Metal_Assembly';

  const gemGroup = new THREE.Group();
  gemGroup.name = 'Parametric_Gemstones';

  const roughness = options?.roughness ?? 0.08;
  const selectedIds = new Set(options?.selectedStoneIds ?? []);
  const shankMat = makeMetalMat(dna.metal.shankHex, roughness);
  const headMat = makeMetalMat(dna.metal.headHex, roughness);
  const haloMat = makeMetalMat(dna.metal.haloHex, roughness);

  const innerR = dna.innerDiameterMm / 2;
  const outerR = innerR + dna.shank.thicknessMm;
  const centerW = dna.center.widthMm;
  const centerL = centerW * cutAspectRatio(dna.center.cut);
  const centerD = centerW * 0.62;

  // Crown elevation: comfortably clears the inner bore so the pavilion sits cleanly in the gallery
  const crownY = outerR + centerD * 0.62;

  // 1. SHANK / BAND
  if (dna.shank.style === 'split') {
    for (const arm of [-1, 1] as const) {
      const armMesh = new THREE.Mesh(
        buildShankGeometry(innerR, dna.shank.widthMm, dna.shank.thicknessMm, 'split', centerW * 0.5, arm),
        shankMat,
      );
      armMesh.name = arm < 0 ? 'Shank_Split_Arm_Back' : 'Shank_Split_Arm_Front';
      metalGroup.add(armMesh);
    }
  } else {
    const shankMesh = new THREE.Mesh(
      buildShankGeometry(innerR, dna.shank.widthMm, dna.shank.thicknessMm, dna.shank.style, centerW * 0.5, 0),
      shankMat,
    );
    shankMesh.name = `Shank_${dna.shank.style}`;
    metalGroup.add(shankMesh);
  }

  // 2. ADAPTIVE CENTER HEAD (Center Diamond + Shape-Matched Prongs/V-Prongs/Bezel + Gallery Basket)
  const centerHead = buildAdaptiveHeadGroup({
    cut: dna.center.cut,
    settingStyle: dna.center.settingStyle,
    prongCount: dna.center.prongCount,
    size: centerW,
    stoneColor: dna.center.color,
    metalColor: dna.metal.headHex,
    ...(options?.diamondEnv ? { diamondEnvTexture: options.diamondEnv } : {}),
  });
  centerHead.position.set(0, crownY, 0);
  // Split center head children cleanly into metalGroup vs gemGroup for CAD layer separation
  const headMetal = centerHead.getObjectByName('Adaptive setting metal');
  if (headMetal) {
    headMetal.position.set(0, crownY, 0);
    headMetal.traverse(o => {
      if (o instanceof THREE.Mesh) o.material = headMat;
    });
    metalGroup.add(headMetal);
  }
  const centerGem = centerHead.children.find(c => c.name.startsWith('Adaptive center gemstone'));
  if (centerGem) {
    centerGem.position.set(0, crownY, 0);
    centerGem.userData.stoneId = 'C_01';
    centerGem.userData.stoneRole = 'center';
    centerGem.userData.physicalScaleKnown = true;
    centerGem.userData.units = 'mm';
    gemGroup.add(centerGem);
  }

  // Under-gallery bridge posts connecting the center basket cleanly into the shank shoulders
  const bridgeR = Math.max(0.45, dna.shank.thicknessMm * 0.28);
  for (const xSign of [-1, 1] as const) {
    const bridgeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(xSign * (centerW * 0.34), crownY - centerD * 0.55, 0),
      new THREE.Vector3(xSign * (centerW * 0.56), outerR + centerD * 0.12, 0),
      new THREE.Vector3(xSign * (centerW * 0.68), outerR - dna.shank.thicknessMm * 0.25, 0),
    ]);
    const bridgeMesh = new THREE.Mesh(new THREE.TubeGeometry(bridgeCurve, 14, bridgeR, 10, false), headMat);
    bridgeMesh.name = xSign < 0 ? 'Gallery_Bridge_Left' : 'Gallery_Bridge_Right';
    metalGroup.add(bridgeMesh);
  }

  const haloIds: string[] = [];
  const sideIds: string[] = [];
  const placedStonesMm: RingPlacedStoneMm[] = [
    {
      id: 'C_01',
      role: 'center',
      cut: dna.center.cut,
      position: [0, crownY, 0],
      normal: [0, 1, 0],
      width: centerW,
      length: centerL,
      depth: centerD,
      color: dna.center.color,
    },
  ];
  const haloProngBeads: Array<{ pos: THREE.Vector3; sx: number; sy: number; sz: number; quat: THREE.Quaternion }> = [];
  const sideProngBeads: Array<{ pos: THREE.Vector3; sx: number; sy: number; sz: number; quat: THREE.Quaternion }> = [];

  // 3. MORPHING CONTOURED HALO RIM + HALO DIAMONDS + SHAPE-FITTED MICRO-PRONGS
  //    Bound directly to `cutProfile(dna.center.cut)` so Round -> Heart/Pear/Emerald/Marquise morphs the ENTIRE halo!
  let haloOuterHalfX = centerW * 0.55;
  if (dna.halo.enabled) {
    const rawContour = cutProfile(dna.center.cut);
    const rx = centerW * 0.5;
    const rz = centerL * 0.5;
    const meleeW = dna.halo.meleeMm;
    const innerGap = Math.max(0.32, meleeW * 0.25);
    const rimWidth = Math.max(meleeW * 1.22, 1.55);
    const rimHeight = Math.max(meleeW * 0.92, 1.25);

    const offsetContour = (padMm: number): Array<[number, number]> =>
      rawContour.map(([px, pz]) => {
        const bx = px * rx;
        const bz = pz * rz;
        const len = Math.hypot(bx, bz) || 1;
        return [bx + (bx / len) * padMm, bz + (bz / len) * padMm];
      });

    const innerPts = offsetContour(innerGap);
    const midPts = offsetContour(innerGap + rimWidth * 0.5);
    const outerPts = offsetContour(innerGap + rimWidth);
    haloOuterHalfX = Math.max(...outerPts.map(([x]) => Math.abs(x)));

    // Build hollow contoured Halo Metal Rim matching the EXACT center cut shape (Heart, Pear, Emerald, Marquise, etc.!)
    const outerShape = new THREE.Shape();
    outerPts.forEach(([x, z], idx) => (idx === 0 ? outerShape.moveTo(x, z) : outerShape.lineTo(x, z)));
    outerShape.closePath();

    const innerHole = new THREE.Path();
    innerPts.forEach(([x, z], idx) => (idx === 0 ? innerHole.moveTo(x, z) : innerHole.lineTo(x, z)));
    innerHole.closePath();
    outerShape.holes.push(innerHole);

    const haloGeo = new THREE.ExtrudeGeometry(outerShape, {
      depth: rimHeight,
      bevelEnabled: true,
      bevelThickness: 0.22,
      bevelSize: 0.16,
      bevelSegments: 3,
      curveSegments: 24,
    });
    haloGeo.rotateX(Math.PI / 2);
    const haloTopY = crownY - centerD * 0.04;
    haloGeo.translate(0, haloTopY, 0);

    const haloRimMesh = new THREE.Mesh(haloGeo, haloMat);
    haloRimMesh.name = `Halo_Rim_${dna.center.cut}`;
    metalGroup.add(haloRimMesh);

    // Place tightly packed halo stones around the morphed contour + shape-fitted micro-prongs
    const midPerimeter = midPts.reduce((acc, p, idx) => {
      const nxt = midPts[(idx + 1) % midPts.length]!;
      return acc + Math.hypot(nxt[0] - p[0], nxt[1] - p[1]);
    }, 0);
    const haloStoneAspect = dna.halo.stoneCut === 'marquise' ? 1.55 : dna.halo.stoneCut === 'pear' || dna.halo.stoneCut === 'oval' || dna.halo.stoneCut === 'baguette' ? 1.32 : 1.0;
    const fittedCount = Math.max(10, Math.min(dna.halo.stoneCount, Math.floor(midPerimeter / (meleeW * 1.04))));
    const actualMeleeW = Math.min(meleeW * 1.15, (midPerimeter / fittedCount) * 0.90);
    const actualMeleeL = actualMeleeW * haloStoneAspect;
    const actualMeleeD = actualMeleeW * 0.62;

    const samples = sampleClosedContour(midPts, fittedCount);
    const up = new THREE.Vector3(0, 1, 0);

    samples.forEach((sp, idx) => {
      const id = `H_${String(idx + 1).padStart(2, '0')}`;
      haloIds.push(id);
      const col = dna.stoneColorOverrides[id] ?? dna.halo.color;
      const stoneMesh = makeGemMesh(id, 'halo', dna.halo.stoneCut, actualMeleeW, actualMeleeD, actualMeleeL, col, options?.diamondEnv);
      const pos = new THREE.Vector3(sp.x, haloTopY + actualMeleeD * 0.28, sp.z);
      const tangent = new THREE.Vector3(sp.tx, 0, sp.tz).normalize();
      const sideVec = new THREE.Vector3(sp.nx, 0, sp.nz).normalize();
      // Align elongated cuts tangentially around the halo contour
      const rotMat = new THREE.Matrix4().makeBasis(sideVec, up, tangent);
      stoneMesh.position.copy(pos);
      stoneMesh.quaternion.setFromRotationMatrix(rotMat);
      gemGroup.add(stoneMesh);
      placedStonesMm.push({
        id,
        role: 'halo',
        cut: dna.halo.stoneCut,
        position: [pos.x, pos.y, pos.z],
        normal: [0, 1, 0],
        width: actualMeleeW,
        length: actualMeleeL,
        depth: actualMeleeD,
        color: col,
        rotationQuaternion: [stoneMesh.quaternion.x, stoneMesh.quaternion.y, stoneMesh.quaternion.z, stoneMesh.quaternion.w],
      });

      if (selectedIds.has(id)) {
        const ringGeo = new THREE.RingGeometry(actualMeleeW * 0.56, actualMeleeW * 0.78, 20);
        ringGeo.rotateX(-Math.PI / 2);
        const selRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x38e8ff, side: THREE.DoubleSide }));
        selRing.position.set(pos.x, pos.y + actualMeleeD * 0.44, pos.z);
        gemGroup.add(selRing);
      }

      addFittedMeleeProngs(
        dna.halo.stoneCut,
        pos,
        up,
        tangent,
        sideVec,
        actualMeleeW,
        actualMeleeL,
        actualMeleeD,
        haloProngBeads,
        false,
        false,
      );
    });
  }

  // 4. SIDE DIAMONDS: THREE-STONE FLANKING BASKETS OR SHOULDER PAVÉ + SHAPE-FITTED PRONGS
  if (dna.sideStones.enabled && dna.sideStones.mode === 'three_stone') {
    const flankW = Math.max(2.6, Math.min(centerW * 0.72, dna.sideStones.stoneMm));
    const flankCut: CustomizableCut =
      dna.sideStones.cut === 'baguette' ? 'emerald' : (dna.sideStones.cut as CustomizableCut);
    const flankL = flankW * cutAspectRatio(flankCut);
    const flankD = flankW * 0.62;
    const xDist = haloOuterHalfX + flankW * 0.56 + 0.45;
    const tiltRad = 0.28;

    for (const sideSign of [-1, 1] as const) {
      const id = sideSign < 0 ? 'S_L01' : 'S_R01';
      sideIds.push(id);
      const col = dna.stoneColorOverrides[id] ?? dna.sideStones.color;
      const sideHead = buildAdaptiveHeadGroup({
        cut: flankCut,
        settingStyle: dna.center.settingStyle,
        prongCount: 4,
        size: flankW,
        stoneColor: col,
        metalColor: dna.metal.headHex,
        ...(options?.diamondEnv ? { diamondEnvTexture: options.diamondEnv } : {}),
      });
      const yPos = crownY - centerD * 0.16;
      const sideQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, flankCut === 'pear' || flankCut === 'marquise' ? (sideSign > 0 ? -Math.PI / 2 : Math.PI / 2) : 0, -sideSign * tiltRad),
      );
      const sideHolder = new THREE.Group();
      sideHolder.position.set(sideSign * xDist, yPos, 0);
      sideHolder.quaternion.copy(sideQuat);
      sideHolder.add(sideHead);
      sideHolder.updateMatrixWorld(true);

      sideHolder.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        const isGem = obj.name.startsWith('Adaptive center gemstone');
        const geo = obj.geometry.clone();
        geo.applyMatrix4(obj.matrixWorld);
        const mesh = new THREE.Mesh(geo, isGem ? obj.material : headMat);
        if (isGem) {
          mesh.name = `Gemstone_${id}_${dna.sideStones.cut}`;
          mesh.userData = { ...obj.userData, stoneId: id, stoneRole: 'shoulder', cut: dna.sideStones.cut, physicalScaleKnown: true, units: 'mm' };
          gemGroup.add(mesh);
        } else {
          mesh.name = `ThreeStone_Basket_${id}_${obj.name}`;
          metalGroup.add(mesh);
        }
      });
      sideHolder.traverse(obj => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });

      const norm = new THREE.Vector3(0, 1, 0).applyQuaternion(sideQuat).normalize();
      placedStonesMm.push({
        id,
        role: 'shoulder',
        cut: dna.sideStones.cut,
        position: [sideSign * xDist, yPos, 0],
        normal: [norm.x, norm.y, norm.z],
        width: flankW,
        length: flankL,
        depth: flankD,
        color: col,
        rotationQuaternion: [sideQuat.x, sideQuat.y, sideQuat.z, sideQuat.w],
      });
    }
  } else if (dna.sideStones.enabled && dna.sideStones.countPerSide > 0) {
    const startAngle = Math.min(0.68, Math.max(0.28, (haloOuterHalfX + 0.55) / outerR));
    const stoneW = Math.min(dna.sideStones.stoneMm, dna.shank.widthMm * 0.84);
    const sideAspect =
      dna.sideStones.cut === 'marquise'
        ? 1.65
        : dna.sideStones.cut === 'baguette'
          ? 1.55
          : dna.sideStones.cut === 'pear' || dna.sideStones.cut === 'oval'
            ? 1.35
            : 1.0;
    const stoneL = stoneW * sideAspect;
    const stoneD = stoneW * 0.62;
    const pitchMm = stoneL * 1.12; // Tight edge-to-edge packing with clean room for fitted prongs
    const maxAngle = 1.65;
    const maxFit = Math.max(1, Math.floor(((maxAngle - startAngle) * outerR) / pitchMm) + 1);
    const perSide = Math.min(dna.sideStones.countPerSide, maxFit);

    const arms: Array<-1 | 0 | 1> = dna.shank.style === 'split' ? [-1, 1] : [0];
    for (const sideSign of [-1, 1] as const) {
      const sideTag = sideSign < 0 ? 'PL' : 'PR';
      let sideCounter = 0;
      for (const armSign of arms) {
        const armCount = dna.shank.style === 'split' ? Math.max(2, Math.ceil(perSide / 2)) : perSide;
        const armW = dna.shank.style === 'split' ? stoneW * 0.78 : stoneW;
        const armL = dna.shank.style === 'split' ? stoneL * 0.78 : stoneL;
        const armD = armW * 0.62;
        const armPitch = armL * 1.12;

        for (let k = 0; k < armCount; k++) {
          sideCounter++;
          const id = `${sideTag}_${String(sideCounter).padStart(2, '0')}`;
          sideIds.push(id);
          const theta = sideSign * (startAngle + (k * armPitch) / outerR);
          const sinT = Math.sin(theta);
          const cosT = Math.cos(theta);

          const cathedralBoost =
            dna.shank.style === 'cathedral'
              ? Math.exp(-Math.pow((Math.abs(sinT) - 0.36) / 0.22, 2)) * (cosT > 0 ? 1 : 0) * dna.shank.thicknessMm * 0.72
              : 0;
          const splitZ =
            dna.shank.style === 'split' && armSign !== 0
              ? armSign * Math.pow(Math.max(0, cosT), 1.6) * Math.max(dna.shank.widthMm * 0.65, centerW * 0.21)
              : 0;

          const surfaceR = outerR + cathedralBoost + armD * 0.22;
          const pos = new THREE.Vector3(sinT * surfaceR, cosT * surfaceR, splitZ);
          const normal = new THREE.Vector3(sinT, cosT, 0).normalize();
          // Tangent runs down the shoulder away from crown
          const tangent = new THREE.Vector3(sideSign * cosT, -sideSign * sinT, 0).normalize();
          const sideVec = new THREE.Vector3(0, 0, 1);

          const col = dna.stoneColorOverrides[id] ?? dna.sideStones.color;
          const stoneMesh = makeGemMesh(id, 'pave', dna.sideStones.cut, armW, armD, armL, col, options?.diamondEnv);
          const rotMat = new THREE.Matrix4().makeBasis(sideVec, normal, tangent);
          stoneMesh.position.copy(pos);
          stoneMesh.quaternion.setFromRotationMatrix(rotMat);
          gemGroup.add(stoneMesh);
          placedStonesMm.push({
            id,
            role: 'pave',
            cut: dna.sideStones.cut,
            position: [pos.x, pos.y, pos.z],
            normal: [normal.x, normal.y, normal.z],
            width: armW,
            length: armL,
            depth: armD,
            color: col,
            rotationQuaternion: [stoneMesh.quaternion.x, stoneMesh.quaternion.y, stoneMesh.quaternion.z, stoneMesh.quaternion.w],
          });

          if (selectedIds.has(id)) {
            const ringGeo = new THREE.RingGeometry(armW * 0.56, armW * 0.78, 20);
            ringGeo.rotateX(-Math.PI / 2);
            const selRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x38e8ff, side: THREE.DoubleSide }));
            selRing.position.copy(pos).addScaledVector(normal, armD * 0.44);
            selRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
            gemGroup.add(selRing);
          }

          addFittedMeleeProngs(
            dna.sideStones.cut,
            pos,
            normal,
            tangent,
            sideVec,
            armW,
            armL,
            armD,
            sideProngBeads,
            k === 0,
            k === armCount - 1,
          );
        }
      }
    }
  }

  // Instantiate halo & side shape-fitted micro-prongs cleanly as instanced meshes
  const addBeadInstances = (
    beads: typeof haloProngBeads,
    mat: THREE.Material,
    name: string,
  ) => {
    if (beads.length === 0) return;
    const geo = new THREE.SphereGeometry(1, 10, 8);
    const inst = new THREE.InstancedMesh(geo, mat, beads.length);
    inst.name = name;
    const dummy = new THREE.Object3D();
    beads.forEach((b, idx) => {
      dummy.position.copy(b.pos);
      dummy.quaternion.copy(b.quat);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    metalGroup.add(inst);
  };

  addBeadInstances(haloProngBeads, haloMat, 'Halo_Shape_Fitted_Prongs');
  addBeadInstances(sideProngBeads, shankMat, 'Side_Shape_Fitted_Prongs');

  root.add(metalGroup, gemGroup);
  root.userData = {
    provenance: dna.provenance,
    physicalScaleKnown: true,
    units: 'mm',
    ringSizeUs: dna.ringSizeUs,
    innerDiameterMm: dna.innerDiameterMm,
  };

  return {
    root,
    metalGroup,
    gemGroup,
    placedStonesMm,
    stoneIds: {
      center: 'C_01',
      halo: haloIds,
      side: sideIds,
    },
    stats: {
      totalStones: 1 + haloIds.length + sideIds.length,
      haloStones: haloIds.length,
      sideStones: sideIds.length,
      innerDiameterMm: dna.innerDiameterMm,
      centerWidthMm: Number(centerW.toFixed(2)),
      centerLengthMm: Number(centerL.toFixed(2)),
    },
  };
}

/**
 * Build a standalone morphing contoured Halo Metal Rim + Halo Diamonds + Shape-Fitted Micro-Prongs
 * in local units matching `centerWidth` (for Hybrid surgical crown-swap on a real TRELLIS.2 ring!).
 */
export function buildContouredHaloGroup(params: {
  centerCut: CustomizableCut;
  centerWidth: number;
  haloStoneCut: SideStoneCut;
  haloStoneCount: number;
  metalMaterial: THREE.Material;
  stoneColor: string;
  stoneColorOverrides?: Record<string, string>;
  selectedStoneIds?: string[];
  diamondEnv?: THREE.Texture;
}): THREE.Group {
  const group = new THREE.Group();
  group.name = `MorphingHalo_${params.centerCut}`;

  const rawContour = cutProfile(params.centerCut);
  const centerW = Math.max(0.05, params.centerWidth);
  const centerL = centerW * cutAspectRatio(params.centerCut);
  const centerD = centerW * 0.62;
  const rx = centerW * 0.5;
  const rz = centerL * 0.5;

  const meleeW = centerW * 0.21;
  const innerGap = centerW * 0.055;
  const rimWidth = meleeW * 1.24;
  const rimHeight = meleeW * 0.92;

  const offsetContour = (pad: number): Array<[number, number]> =>
    rawContour.map(([px, pz]) => {
      const bx = px * rx;
      const bz = pz * rz;
      const len = Math.hypot(bx, bz) || 1;
      return [bx + (bx / len) * pad, bz + (bz / len) * pad];
    });

  const innerPts = offsetContour(innerGap);
  const midPts = offsetContour(innerGap + rimWidth * 0.5);
  const outerPts = offsetContour(innerGap + rimWidth);

  const outerShape = new THREE.Shape();
  outerPts.forEach(([x, z], idx) => (idx === 0 ? outerShape.moveTo(x, z) : outerShape.lineTo(x, z)));
  outerShape.closePath();

  const innerHole = new THREE.Path();
  innerPts.forEach(([x, z], idx) => (idx === 0 ? innerHole.moveTo(x, z) : innerHole.lineTo(x, z)));
  innerHole.closePath();
  outerShape.holes.push(innerHole);

  const haloGeo = new THREE.ExtrudeGeometry(outerShape, {
    depth: rimHeight,
    bevelEnabled: true,
    bevelThickness: rimHeight * 0.16,
    bevelSize: rimWidth * 0.10,
    bevelSegments: 3,
    curveSegments: 24,
  });
  haloGeo.rotateX(Math.PI / 2);
  const haloTopY = -centerD * 0.04;
  haloGeo.translate(0, haloTopY, 0);

  const rimMesh = new THREE.Mesh(haloGeo, params.metalMaterial);
  rimMesh.name = `Hybrid_Halo_Rim_${params.centerCut}`;
  group.add(rimMesh);

  const midPerimeter = midPts.reduce((acc, p, idx) => {
    const nxt = midPts[(idx + 1) % midPts.length]!;
    return acc + Math.hypot(nxt[0] - p[0], nxt[1] - p[1]);
  }, 0);
  const haloAspect =
    params.haloStoneCut === 'marquise'
      ? 1.55
      : params.haloStoneCut === 'pear' || params.haloStoneCut === 'oval' || params.haloStoneCut === 'baguette'
        ? 1.32
        : 1.0;
  const count = Math.max(12, Math.min(params.haloStoneCount, Math.floor(midPerimeter / (meleeW * 1.04))));
  const actualW = Math.min(meleeW * 1.15, (midPerimeter / count) * 0.90);
  const actualL = actualW * haloAspect;
  const actualD = actualW * 0.62;

  const samples = sampleClosedContour(midPts, count);
  const up = new THREE.Vector3(0, 1, 0);
  const selected = new Set(params.selectedStoneIds ?? []);
  const beads: Array<{ pos: THREE.Vector3; sx: number; sy: number; sz: number; quat: THREE.Quaternion }> = [];

  samples.forEach((sp, idx) => {
    const id = `H_${String(idx + 1).padStart(2, '0')}`;
    const col = params.stoneColorOverrides?.[id] ?? params.stoneColor;
    const gem = makeGemMesh(id, 'halo', params.haloStoneCut, actualW, actualD, actualL, col, params.diamondEnv);
    const pos = new THREE.Vector3(sp.x, haloTopY + actualD * 0.28, sp.z);
    const tangent = new THREE.Vector3(sp.tx, 0, sp.tz).normalize();
    const sideVec = new THREE.Vector3(sp.nx, 0, sp.nz).normalize();
    const rotMat = new THREE.Matrix4().makeBasis(sideVec, up, tangent);
    gem.position.copy(pos);
    gem.quaternion.setFromRotationMatrix(rotMat);
    group.add(gem);

    if (selected.has(id)) {
      const ringGeo = new THREE.RingGeometry(actualW * 0.56, actualW * 0.78, 20);
      ringGeo.rotateX(-Math.PI / 2);
      const selRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x38e8ff, side: THREE.DoubleSide }));
      selRing.position.set(pos.x, pos.y + actualD * 0.44, pos.z);
      group.add(selRing);
    }

    addFittedMeleeProngs(params.haloStoneCut, pos, up, tangent, sideVec, actualW, actualL, actualD, beads, false, false);
  });

  if (beads.length > 0) {
    const beadGeo = new THREE.SphereGeometry(1, 10, 8);
    const inst = new THREE.InstancedMesh(beadGeo, params.metalMaterial, beads.length);
    inst.name = 'Hybrid_Halo_Prongs';
    const dummy = new THREE.Object3D();
    beads.forEach((b, idx) => {
      dummy.position.copy(b.pos);
      dummy.quaternion.copy(b.quat);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  return group;
}
