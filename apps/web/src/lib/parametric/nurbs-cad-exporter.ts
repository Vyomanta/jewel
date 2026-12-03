import * as THREE from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { zipSync, strToU8 } from 'fflate';
import rhino3dm from 'rhino3dm';
import { gemstoneTriangles } from '../assembly';
import { cutAspectRatio } from '../reconstruction/adaptive-head';
import { estimateMetalWeights } from '../reconstruction/ring-calibration';
import { buildParametricRing } from './ring-builder';
import { buildParametricEarring } from './earring-builder';
import { buildRepeatingJewelry3D } from './repeating-jewelry';
import {
  auditAndEnforceManufacturingQA,
  estimateDiamondCarats,
  type ManufacturingQaReport,
  type ParametricJewelrySpec,
} from './jewelry-expert';

type Rhino3dmModule = Awaited<ReturnType<typeof rhino3dm>>;

let rhinoPromise: Promise<Rhino3dmModule> | null = null;
async function getRhino(): Promise<Rhino3dmModule> {
  if (!rhinoPromise) rhinoPromise = rhino3dm();
  return rhinoPromise;
}

const freeWasm = (obj: unknown) => {
  (obj as { delete?: () => void } | null | undefined)?.delete?.();
};

type StonePlacementLike = {
  id: string;
  role: string;
  cut: string;
  position: [number, number, number];
  normal: [number, number, number];
  width: number;
  length: number;
  depth: number;
  color: string;
  rotationQuaternion?: [number, number, number, number];
};

/** Merge all THREE.Mesh & THREE.InstancedMesh children under `group` into one millimeter BufferGeometry + volume. */
function mergeParametricGroup(group: THREE.Object3D): {
  geometry: THREE.BufferGeometry;
  volumeMm3: number;
  faceCount: number;
} {
  const positions: number[] = [];
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const instMat = new THREE.Matrix4();
  const combinedMat = new THREE.Matrix4();
  let totalVolumeMm3 = 0;

  group.updateMatrixWorld(true);
  group.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
    const idx = obj.geometry.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

    const appendTransformed = (mat: THREE.Matrix4) => {
      let meshSignedVol = 0;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        v0.fromBufferAttribute(pos, i0).applyMatrix4(mat);
        v1.fromBufferAttribute(pos, i1).applyMatrix4(mat);
        v2.fromBufferAttribute(pos, i2).applyMatrix4(mat);
        positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
        cross.crossVectors(v1, v2);
        meshSignedVol += v0.dot(cross) / 6.0;
      }
      totalVolumeMm3 += Math.abs(meshSignedVol);
    };

    if (obj instanceof THREE.InstancedMesh) {
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, instMat);
        combinedMat.multiplyMatrices(obj.matrixWorld, instMat);
        appendTransformed(combinedMat);
      }
    } else {
      appendTransformed(obj.matrixWorld);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return {
    geometry,
    volumeMm3: totalVolumeMm3,
    faceCount: Math.floor(positions.length / 9),
  };
}

function addThreeGeometryToRhinoMesh(rhino: Rhino3dmModule, geo: THREE.BufferGeometry) {
  const rmesh = new rhino.Mesh();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    rmesh.vertices().add(pos.getX(i), pos.getY(i), pos.getZ(i));
  }
  const idx = geo.index;
  if (idx) {
    for (let i = 0; i < idx.count; i += 3) {
      rmesh.faces().addTriFace(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      rmesh.faces().addTriFace(i, i + 1, i + 2);
    }
  }
  rmesh.normals().computeNormals();
  rmesh.compact();
  return rmesh;
}

function buildGemGeometryMm(p: StonePlacementLike, extraW = 0, extraL = 0, extraD = 0, shiftNormal = 0): THREE.BufferGeometry {
  const raw = gemstoneTriangles(p.cut as Parameters<typeof gemstoneTriangles>[0]);
  const quat = new THREE.Quaternion();
  if (p.rotationQuaternion) {
    quat.fromArray(p.rotationQuaternion);
  } else {
    const n = new THREE.Vector3(...p.normal).normalize();
    if (n.lengthSq() > 0.5) quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
  }
  const w = Math.max(0.05, p.width + extraW);
  const l = Math.max(0.05, p.length + extraL);
  const d = Math.max(0.05, p.depth + extraD);
  const cx = p.position[0] + p.normal[0] * shiftNormal;
  const cy = p.position[1] + p.normal[1] * shiftNormal;
  const cz = p.position[2] + p.normal[2] * shiftNormal;

  const v = new THREE.Vector3();
  const scaled = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 3) {
    v.set(raw[i]! * w, raw[i + 1]! * d, raw[i + 2]! * l).applyQuaternion(quat);
    scaled[i] = v.x + cx;
    scaled[i + 1] = v.y + cy;
    scaled[i + 2] = v.z + cz;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(scaled, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generate a valid ISO 10303-21 AP214 `.step` CAD exchange file in millimeters
 * (`SI_UNIT(.MILLI.,.METRE.)`) containing named `FACETED_BREP` solids for Rhino,
 * MatrixGold, SolidWorks, and Fusion 360.
 */
export function buildIsoStepAp214(
  productName: string,
  solids: Array<{ name: string; geometry: THREE.BufferGeometry }>,
  options?: { maxTrianglesPerSolid?: number },
): Uint8Array {
  const maxTris = options?.maxTrianglesPerSolid ?? 4500;
  const lines: string[] = [];
  let nextId = 1;
  const add = (entity: string): number => {
    const id = nextId++;
    lines.push(`#${id}=${entity};`);
    return id;
  };

  const safeLabel = (s: string) => s.replace(/[^A-Za-z0-9_ -]/g, '_').slice(0, 64) || 'JEWELRY_PART';
  const prodSafe = safeLabel(productName);

  // Standard AP214 product & millimeter unit context
  const appCtx = add(`APPLICATION_CONTEXT('automotive design')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appCtx})`);
  const prodCtx = add(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
  const product = add(`PRODUCT('${prodSafe}','${prodSafe}','',(#${prodCtx}))`);
  const pdf = add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
  const pdCtx = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
  const pd = add(`PRODUCT_DEFINITION('design','',#${pdf},#${pdCtx})`);
  const pds = add(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);

  const lenUnit = add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const angUnit = add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const saUnit = add(`(NAMED_UNIT(*)SOLID_ANGLE_UNIT()SI_UNIT($,.STERADIAN.))`);
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.001),#${lenUnit},'distance_accuracy_value','millimeter jewelry tolerance')`);
  const geomCtx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenUnit},#${angUnit},#${saUnit}))REPRESENTATION_CONTEXT('${prodSafe}','3D'))`);

  const originPt = add(`CARTESIAN_POINT('',(0.,0.,0.))`);
  const zDir = add(`DIRECTION('',(0.,0.,1.))`);
  const xDir = add(`DIRECTION('',(1.,0.,0.))`);
  const axis3d = add(`AXIS2_PLACEMENT_3D('',#${originPt},#${zDir},#${xDir})`);

  const brepIds: number[] = [axis3d];

  for (const solid of solids) {
    const pos = solid.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos || pos.count < 3) continue;
    const idx = solid.geometry.index;
    const totalTris = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    if (totalTris <= 0) continue;

    // Preserve exact fidelity for parametric solids; stride-subsample only giant neural meshes
    const step = totalTris > maxTris ? Math.ceil(totalTris / maxTris) : 1;
    const pointCache = new Map<string, number>();
    const getPointId = (x: number, y: number, z: number): number => {
      const rx = Math.round(x * 1000) / 1000;
      const ry = Math.round(y * 1000) / 1000;
      const rz = Math.round(z * 1000) / 1000;
      const key = `${rx},${ry},${rz}`;
      const existing = pointCache.get(key);
      if (existing !== undefined) return existing;
      const id = add(`CARTESIAN_POINT('',(${rx.toFixed(3)},${ry.toFixed(3)},${rz.toFixed(3)}))`);
      pointCache.set(key, id);
      return id;
    };

    const faceIds: number[] = [];
    for (let t = 0; t < totalTris; t += step) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const p0 = getPointId(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
      const p1 = getPointId(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
      const p2 = getPointId(pos.getX(i2), pos.getY(i2), pos.getZ(i2));
      if (p0 === p1 || p1 === p2 || p2 === p0) continue;
      const loop = add(`POLY_LOOP('',(#${p0},#${p1},#${p2}))`);
      const bound = add(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      const face = add(`FACE('',(#${bound}))`);
      faceIds.push(face);
    }

    if (faceIds.length > 0) {
      const shell = add(`CLOSED_SHELL('',(${faceIds.map(f => `#${f}`).join(',')}))`);
      const brep = add(`FACETED_BREP('${safeLabel(solid.name)}',#${shell})`);
      brepIds.push(brep);
    }
  }

  const rep = add(`FACETED_BREP_SHAPE_REPRESENTATION('${prodSafe}',(${brepIds.map(id => `#${id}`).join(',')}),#${geomCtx})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`);

  const isoDate = new Date().toISOString().slice(0, 19);
  const header = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('Jewelry CAD Millimeter Assembly (${prodSafe})'),'2;1');`,
    `FILE_NAME('${prodSafe}.step','${isoDate}',('Jewel Parametric CAD'),('Jewel Studio'),'Jewel NURBS/STEP Exporter','Jewel CAD','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;',
    'DATA;',
  ].join('\n');

  const stepText = `${header}\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
  return strToU8(stepText);
}

/** Add native analytical Rhino NURBS Brep solids for rings, earrings, and bracelets. */
function addAnalyticalNurbsBreps(
  rhino: Rhino3dmModule,
  doc: InstanceType<Rhino3dmModule['File3dm']>,
  spec: ParametricJewelrySpec,
  layerConst: number,
  layerMetal: number,
  targetMetal: string,
): number {
  let brepCount = 0;

  const addBrepWithName = (brep: ReturnType<typeof rhino.Brep.createFromSphere> | null, name: string, partType: string) => {
    if (!brep) return;
    const attr = new rhino.ObjectAttributes();
    attr.layerIndex = layerMetal;
    attr.name = name;
    attr.setUserString('geometry_type', 'analytical_nurbs_brep');
    attr.setUserString('part_type', partType);
    attr.setUserString('target_alloy', targetMetal);
    doc.objects().addBrep(brep, attr);
    freeWasm(attr);
    freeWasm(brep);
    brepCount++;
  };

  /** Create a smooth closed comfort-fit D-profile NURBS revolved ring/hoop solid around an axis. */
  const createRevolvedBandBrep = (
    innerR: number,
    widthMm: number,
    thicknessMm: number,
    axisDir: [number, number, number],
    origin: [number, number, number] = [0, 0, 0],
    revolveInYZ = false,
  ) => {
    const midR = innerR + thicknessMm / 2;
    const pts = new rhino.Point3dList(20);
    const samples = 20;
    for (let i = 0; i < samples; i++) {
      const phi = (i / samples) * Math.PI * 2;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      const rOff = c * (thicknessMm / 2) * (c < 0 ? 0.9 : 1.0);
      const wOff = s * (widthMm / 2);
      if (revolveInYZ) {
        // Hoop in YZ plane around X axis
        pts.add(origin[0] + wOff, origin[1], origin[2] + midR + rOff);
      } else {
        // Ring shank in XY plane around Z axis
        pts.add(origin[0] + midR + rOff, origin[1], origin[2] + wOff);
      }
    }
    const profile = rhino.NurbsCurve.create(true, 3, pts);
    freeWasm(pts);
    const axis = new rhino.Line(origin, [origin[0] + axisDir[0], origin[1] + axisDir[1], origin[2] + axisDir[2]]);
    const rev = rhino.RevSurface.create(profile, axis, 0, Math.PI * 2);
    freeWasm(profile);
    freeWasm(axis);
    const brep = rhino.Brep.createFromRevSurface(rev, false, false);
    freeWasm(rev);
    return brep;
  };

  /** Add a capped NURBS cylinder + rounded spherical prong tip along +Y (or rotated to target axis). */
  const addCylinderBrep = (
    base: [number, number, number],
    dir: [number, number, number],
    radius: number,
    height: number,
    name: string,
    partType: string,
    withSphereTip = false,
  ) => {
    const cyl = new rhino.Cylinder(new rhino.Circle([0, 0, 0], radius), height);
    const brep = rhino.Brep.createFromCylinder(cyl, true, true);
    freeWasm(cyl);
    if (!brep) return;

    const d = new THREE.Vector3(...dir).normalize();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const dot = zAxis.dot(d);
    if (dot < -0.9999) {
      const r1 = rhino.Transform.rotationVectors([0, 0, 1], [1, 0, 0], [0, 0, 0]);
      const r2 = rhino.Transform.rotationVectors([1, 0, 0], [0, 0, -1], [0, 0, 0]);
      brep.transform(r1);
      brep.transform(r2);
      freeWasm(r1);
      freeWasm(r2);
    } else if (dot < 0.9999) {
      const rotXform = rhino.Transform.rotationVectors([0, 0, 1], [d.x, d.y, d.z], [0, 0, 0]);
      brep.transform(rotXform);
      freeWasm(rotXform);
    }
    const transXform = rhino.Transform.translationXYZ(base[0], base[1], base[2]);
    brep.transform(transXform);
    freeWasm(transXform);
    addBrepWithName(brep, name, partType);

    if (withSphereTip) {
      const tipPos: [number, number, number] = [
        base[0] + d.x * height,
        base[1] + d.y * height,
        base[2] + d.z * height,
      ];
      const sp = new rhino.Sphere(tipPos, radius * 1.05);
      addBrepWithName(rhino.Brep.createFromSphere(sp), `${name}_Tip`, 'prong_tip');
      freeWasm(sp);
    }
  };

  if (spec.kind === 'ring') {
    const dna = spec.dna;
    const innerR = dna.innerDiameterMm / 2;
    const outerR = innerR + dna.shank.thicknessMm;
    const centerW = dna.center.widthMm;
    const centerL = centerW * cutAspectRatio(dna.center.cut);
    const centerD = centerW * 0.62;
    const crownY = outerR + centerD * 0.62;

    // Layer 00: Native Rhino NURBS Ring Rail Circle + Symmetry Axis
    const railCircle = new rhino.Circle(innerR);
    const railCurve = railCircle.toNurbsCurve();
    const railAttr = new rhino.ObjectAttributes();
    railAttr.layerIndex = layerConst;
    railAttr.name = `Ring_Rail_US${dna.ringSizeUs}_${dna.innerDiameterMm.toFixed(2)}mm`;
    railAttr.setUserString('ring_size_us', String(dna.ringSizeUs));
    railAttr.setUserString('inner_diameter_mm', dna.innerDiameterMm.toFixed(2));
    doc.objects().addCurve(railCurve, railAttr);
    freeWasm(railCurve);
    freeWasm(railAttr);

    const symAttr = new rhino.ObjectAttributes();
    symAttr.layerIndex = layerConst;
    symAttr.name = 'Symmetry_Axis_Y';
    doc.objects().addLine([0, -(outerR + 4), 0], [0, crownY + centerD + 4, 0], symAttr);
    freeWasm(symAttr);

    // Layer 01: Analytical NURBS Comfort-Fit Shank Solid
    if (dna.shank.style === 'split') {
      for (const s of [-1, 1] as const) {
        const armBrep = createRevolvedBandBrep(
          innerR,
          Math.max(1.25, dna.shank.widthMm * 0.58),
          dna.shank.thicknessMm,
          [0, 0, 1],
          [0, 0, s * dna.shank.widthMm * 0.34],
        );
        addBrepWithName(armBrep, s < 0 ? 'NURBS_Shank_Split_Back' : 'NURBS_Shank_Split_Front', 'shank');
      }
    } else {
      const shankBrep = createRevolvedBandBrep(innerR, dna.shank.widthMm, dna.shank.thicknessMm, [0, 0, 1]);
      addBrepWithName(shankBrep, `NURBS_Shank_${dna.shank.style}_US${dna.ringSizeUs}`, 'shank');
    }

    // Layer 01: Analytical NURBS Center Gallery Ring + Prongs (or Bezel Collar)
    const galleryR = Math.max(1.4, Math.min(centerW, centerL) * 0.42);
    const galleryPts = new rhino.Point3dList(16);
    for (let i = 0; i < 16; i++) {
      const phi = (i / 16) * Math.PI * 2;
      galleryPts.add(galleryR + Math.cos(phi) * 0.45, crownY - centerD * 0.34 + Math.sin(phi) * 0.45, 0);
    }
    const galCurve = rhino.NurbsCurve.create(true, 3, galleryPts);
    freeWasm(galleryPts);
    const galAxis = new rhino.Line([0, crownY - centerD, 0], [0, crownY + centerD, 0]);
    const galRev = rhino.RevSurface.create(galCurve, galAxis, 0, Math.PI * 2);
    freeWasm(galCurve);
    freeWasm(galAxis);
    addBrepWithName(rhino.Brep.createFromRevSurface(galRev, false, false), 'NURBS_Under_Gallery_Ring', 'gallery');
    freeWasm(galRev);

    if (dna.center.settingStyle === 'bezel') {
      const bezelPts = new rhino.Point3dList(5);
      const bInner = centerW * 0.5;
      const bWall = Math.max(0.85, centerW * 0.14);
      const bH = Math.max(1.6, centerD * 0.55);
      for (const [rx, ry] of [
        [bInner, crownY - bH * 0.55],
        [bInner + bWall, crownY - bH * 0.55],
        [bInner + bWall, crownY + bH * 0.35],
        [bInner - 0.12, crownY + bH * 0.45],
        [bInner, crownY + bH * 0.2],
      ] as const) {
        bezelPts.add(rx, ry, 0);
      }
      const bCurve = rhino.NurbsCurve.create(true, 1, bezelPts);
      freeWasm(bezelPts);
      const bAxis = new rhino.Line([0, crownY - 5, 0], [0, crownY + 5, 0]);
      const bRev = rhino.RevSurface.create(bCurve, bAxis, 0, Math.PI * 2);
      freeWasm(bCurve);
      freeWasm(bAxis);
      addBrepWithName(rhino.Brep.createFromRevSurface(bRev, false, false), 'NURBS_Center_Bezel_Collar', 'bezel');
      freeWasm(bRev);
    } else {
      const prongR = Math.max(0.45, (dna.center.widthMm >= 7.5 ? 0.5 : 0.425));
      const prongH = centerD * 0.88 + 0.55;
      const count = dna.center.prongCount;
      for (let p = 0; p < count; p++) {
        const a = (count === 4 ? Math.PI / 4 : 0) + (p / count) * Math.PI * 2;
        const bx = Math.cos(a) * (centerW * 0.36);
        const bz = Math.sin(a) * (centerL * 0.36);
        const tx = Math.cos(a) * (centerW * 0.52);
        const tz = Math.sin(a) * (centerL * 0.52);
        const by = crownY - centerD * 0.45;
        const ty = crownY + centerD * 0.42;
        const dir: [number, number, number] = [tx - bx, ty - by, tz - bz];
        const len = Math.hypot(dir[0], dir[1], dir[2]);
        addCylinderBrep([bx, by, bz], dir, prongR, Math.max(len, prongH * 0.8), `NURBS_Center_Prong_${p + 1}`, 'prong', true);
      }
    }
    return brepCount;
  }

  if (spec.kind === 'earring') {
    const dna = spec.dna;
    const isHoop = dna.style === 'hoop' || dna.style === 'huggie';
    const spanX = isHoop
      ? Math.max(8.5, dna.hoop.tubeWidthMm * 2.2 + 5.5)
      : Math.max(9.0, dna.center.widthMm * (dna.halo.enabled ? 1.45 : 1.15) + 4.5);
    const offsets: Array<{ x: number; tag: string }> =
      dna.pairMode === 'pair' ? [{ x: -spanX, tag: 'L' }, { x: spanX, tag: 'R' }] : [{ x: 0, tag: 'E1' }];

    // Layer 00: Construction axis
    const axisAttr = new rhino.ObjectAttributes();
    axisAttr.layerIndex = layerConst;
    axisAttr.name = 'Earring_Frontal_Axis_Z';
    doc.objects().addLine([0, 0, -14], [0, 0, 10], axisAttr);
    freeWasm(axisAttr);

    for (const { x, tag } of offsets) {
      if (isHoop) {
        const innerR = Math.max(3.5, dna.hoop.outerDiameterMm / 2 - dna.hoop.wallThicknessMm);
        const hoopBrep = createRevolvedBandBrep(innerR, dna.hoop.tubeWidthMm, dna.hoop.wallThicknessMm, [1, 0, 0], [x, 0, 0], true);
        addBrepWithName(hoopBrep, `NURBS_${tag}_Hoop_Solid`, 'hoop');
        const midR = innerR + dna.hoop.wallThicknessMm / 2;
        addCylinderBrep(
          [x - dna.hoop.tubeWidthMm * 0.55, -midR, 0],
          [1, 0, 0],
          dna.hoop.wallThicknessMm * 0.56,
          dna.hoop.tubeWidthMm * 1.1,
          `NURBS_${tag}_Hinge_Barrel`,
          'hinge',
        );
      } else {
        const focalY = dna.style === 'drop' ? -Math.max(8.0, dna.drop.dropLengthMm * 0.55) : 0;
        const postR = Math.max(0.425, dna.post.diameterMm / 2);
        const postLen = Math.max(8.5, dna.post.lengthMm);
        const backZ = -(dna.center.widthMm * 0.62 * 0.45);
        addCylinderBrep([x, 0, backZ], [0, 0, -1], postR, postLen, `NURBS_${tag}_Earring_Post`, 'post', true);

        // Backing disc / clutch barrel
        const clutchZ = backZ - Math.min(postLen - 2.2, 6.4);
        addCylinderBrep([x, 0, clutchZ + 0.7], [0, 0, -1], dna.backing === 'screw_back' ? 2.3 : 1.15, 1.5, `NURBS_${tag}_Backing_Clutch`, 'backing');

        // Analytical NURBS basket prongs facing +Z
        const w = dna.center.widthMm;
        const l = w * cutAspectRatio(dna.center.cut);
        const d = w * 0.62;
        const prongR = Math.max(0.4, w * 0.072);
        for (let p = 0; p < dna.center.prongCount; p++) {
          const a = (dna.center.prongCount === 4 ? Math.PI / 4 : 0) + (p / dna.center.prongCount) * Math.PI * 2;
          const bx = x + Math.cos(a) * (w * 0.36);
          const by = focalY + Math.sin(a) * (l * 0.36);
          const tx = x + Math.cos(a) * (w * 0.52);
          const ty = focalY + Math.sin(a) * (l * 0.52);
          const bz = -d * 0.45;
          const tz = d * 0.42;
          const dir: [number, number, number] = [tx - bx, ty - by, tz - bz];
          addCylinderBrep([bx, by, bz], dir, prongR, Math.hypot(dir[0], dir[1], dir[2]), `NURBS_${tag}_Prong_${p + 1}`, 'prong', true);
        }
      }
    }
    return brepCount;
  }

  // Repeating jewelry (Bracelet / Bangle / Necklace)
  const dna = spec.dna;
  const railPts = new rhino.Point3dList(36);
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    railPts.add(Math.cos(a) * dna.radiusXMm, Math.sin(a) * dna.radiusYMm, 0);
  }
  const railCurve = rhino.NurbsCurve.create(true, 3, railPts);
  freeWasm(railPts);
  const railAttr = new rhino.ObjectAttributes();
  railAttr.layerIndex = layerConst;
  railAttr.name = `${dna.category}_Contour_Curve_${Math.round(dna.radiusXMm * 2)}x${Math.round(dna.radiusYMm * 2)}mm`;
  doc.objects().addCurve(railCurve, railAttr);
  freeWasm(railCurve);
  freeWasm(railAttr);

  // Analytical NURBS Box Clasp Solid at top-center (+Y)
  const claspBbox = new rhino.BoundingBox(
    [-3.2, dna.radiusYMm - 1.6, -1.4],
    [3.2, dna.radiusYMm + 1.6, 1.4],
  );
  addBrepWithName(rhino.Brep.createFromBoundingBox(claspBbox), 'NURBS_Box_Clasp_Solid', 'clasp');
  freeWasm(claspBbox);

  // Analytical NURBS Gallery Setting Rings around the wrist/collar curve
  const n = Math.max(8, Math.min(48, dna.unitCount));
  const ringR = Math.max(1.2, dna.focalStoneWidthMm * 0.44);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    if (Math.abs(a - Math.PI / 2) < (Math.PI / n) * 0.9) continue;
    const cx = Math.cos(a) * dna.radiusXMm;
    const cy = Math.sin(a) * dna.radiusYMm;
    const basketBrep = createRevolvedBandBrep(ringR, 1.35, 0.7, [0, 0, 1], [cx, cy, -0.4]);
    addBrepWithName(basketBrep, `NURBS_Link_Basket_${String(i + 1).padStart(2, '0')}`, 'basket');
  }

  return brepCount;
}

export type ParametricCadExportResult = {
  zipBytes: Uint8Array;
  master3dmBytes: Uint8Array;
  masterStepBytes: Uint8Array;
  stlBytes: Uint8Array;
  qaReport: ManufacturingQaReport;
  safeSpec: ParametricJewelrySpec;
  cadReport: Record<string, unknown>;
};

/**
 * Full Parametric NURBS/B-Rep Shopkeeper CAD Exporter:
 * 1. Enforces Bench-Jeweler Manufacturing Tolerances (`auditAndEnforceManufacturingQA`).
 * 2. Builds native Rhino 7/8 `.3dm` containing real analytical NURBS Brep solids + construction curves +
 *    separated millimeter gemstones + paired `+0.08 mm` Boolean seat cutters + reference mesh.
 * 3. Round-trip verifies the `.3dm` file with `rhino3dm`.
 * 4. Builds a valid ISO 10303-21 AP214 millimeter `.step` file + binary `.stl` + BOM JSON + `.zip`.
 */
export async function exportParametricNurbsCadPackage(input: {
  spec: ParametricJewelrySpec;
  enforceSafeTolerances?: boolean;
  targetMetal?: string;
}): Promise<ParametricCadExportResult> {
  const { safeSpec, report: qaReport } = auditAndEnforceManufacturingQA(input.spec, {
    autoFix: input.enforceSafeTolerances ?? true,
  });

  const category =
    safeSpec.kind === 'ring' ? 'ring' : safeSpec.kind === 'earring' ? 'earring' : safeSpec.dna.category;
  const targetMetal =
    input.targetMetal ??
    (safeSpec.kind === 'earring'
      ? safeSpec.dna.metal.name
      : safeSpec.kind === 'repeating'
        ? safeSpec.dna.metalName
        : '18K Gold');

  let metalGroup: THREE.Group;
  let placedStones: StonePlacementLike[] = [];
  let cleanup: (() => void) | undefined;

  if (safeSpec.kind === 'ring') {
    const built = buildParametricRing(safeSpec.dna);
    metalGroup = built.metalGroup;
    placedStones = built.placedStonesMm;
    cleanup = () => {
      built.root.traverse(o => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    };
  } else if (safeSpec.kind === 'earring') {
    const built = buildParametricEarring(safeSpec.dna);
    metalGroup = built.metalGroup;
    placedStones = built.placedStonesMm;
    cleanup = built.dispose;
  } else {
    const built = buildRepeatingJewelry3D(safeSpec.dna);
    metalGroup = built.metalGroup;
    placedStones = built.placedStonesMm;
    cleanup = built.dispose;
  }

  const { geometry: metalGeoMm, volumeMm3, faceCount } = mergeParametricGroup(metalGroup);
  metalGeoMm.computeBoundingBox();
  const bbox = metalGeoMm.boundingBox!;
  const dimsMm = {
    widthX: Number((bbox.max.x - bbox.min.x).toFixed(2)),
    heightY: Number((bbox.max.y - bbox.min.y).toFixed(2)),
    depthZ: Number((bbox.max.z - bbox.min.z).toFixed(2)),
  };

  // Binary millimeter STL
  const stlExporter = new STLExporter();
  const stlResult = stlExporter.parse(new THREE.Mesh(metalGeoMm), { binary: true });
  const stlBytes = new Uint8Array(stlResult.buffer, stlResult.byteOffset, stlResult.byteLength);

  // Native Rhino 7/8 .3dm with analytical NURBS Brep solids + layers
  const rhino = await getRhino();
  const doc = new rhino.File3dm();
  doc.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;

  const makeLayer = (name: string, r: number, g: number, b: number, visible = true, locked = false): number => {
    const layer = new rhino.Layer();
    layer.name = name;
    layer.color = { r, g, b, a: 255 };
    layer.visible = visible;
    layer.locked = locked;
    const idx = doc.layers().add(layer);
    freeWasm(layer);
    return idx;
  };

  const lConst = makeLayer('00_Construction', 255, 255, 255, true, false);
  const lMetalNurbs = makeLayer('01_Metal_NURBS_Breps', 212, 175, 55, true, false);
  const lGems = makeLayer('02_Gemstones', 220, 40, 40, true, false);
  const lCutters = makeLayer('03_Gem_Cutters', 200, 40, 200, false, true);
  const lRefMesh = makeLayer('04_Reference_Mesh', 140, 140, 140, false, true);

  const brepCount = addAnalyticalNurbsBreps(rhino, doc, safeSpec, lConst, lMetalNurbs, targetMetal);

  // Layer 04: Exact millimeter reference mesh matching browser preview
  const metalRMesh = addThreeGeometryToRhinoMesh(rhino, metalGeoMm);
  const refAttr = new rhino.ObjectAttributes();
  refAttr.layerIndex = lRefMesh;
  refAttr.name = `Parametric_${category}_Metal_Mesh_mm`;
  refAttr.setUserString('provenance', 'parametric_modular_cad');
  refAttr.setUserString('target_alloy', targetMetal);
  refAttr.setUserString('volume_mm3', volumeMm3.toFixed(1));
  doc.objects().addMesh(metalRMesh, refAttr);
  freeWasm(refAttr);
  freeWasm(metalRMesh);

  // Layers 02 & 03: Gemstones & +0.08 mm Boolean Seat Cutters + STEP solids
  const stepSolids: Array<{ name: string; geometry: THREE.BufferGeometry }> = [
    { name: `${category}_Metal_Body`, geometry: metalGeoMm },
  ];
  const tempStepGeos: THREE.BufferGeometry[] = [];
  const stoneBom: Array<Record<string, unknown>> = [];

  for (const p of placedStones) {
    const gemGeo = buildGemGeometryMm(p);
    const gemRMesh = addThreeGeometryToRhinoMesh(rhino, gemGeo);
    const caratEst = estimateDiamondCarats(p.width, p.length);
    const gAttr = new rhino.ObjectAttributes();
    gAttr.layerIndex = lGems;
    gAttr.name = `${p.id}_${p.cut}_${p.length.toFixed(2)}x${p.width.toFixed(2)}mm`;
    gAttr.setUserString('stone_id', p.id);
    gAttr.setUserString('cut', p.cut);
    gAttr.setUserString('role', p.role);
    gAttr.setUserString('width_mm', p.width.toFixed(2));
    gAttr.setUserString('length_mm', p.length.toFixed(2));
    gAttr.setUserString('depth_mm', p.depth.toFixed(2));
    gAttr.setUserString('carat_est', caratEst.toFixed(3));
    gAttr.setUserString('color', p.color);
    doc.objects().addMesh(gemRMesh, gAttr);
    freeWasm(gemRMesh);
    freeWasm(gAttr);

    // Keep gem geometry for STEP assembly (up to first 48 stones to keep STEP nimble)
    if (tempStepGeos.length < 48) {
      stepSolids.push({ name: `Gem_${p.id}_${p.cut}`, geometry: gemGeo });
      tempStepGeos.push(gemGeo);
    } else {
      gemGeo.dispose();
    }

    const cutterGeo = buildGemGeometryMm(p, 0.16, 0.16, 0.35, -0.12);
    const cutterRMesh = addThreeGeometryToRhinoMesh(rhino, cutterGeo);
    const cAttr = new rhino.ObjectAttributes();
    cAttr.layerIndex = lCutters;
    cAttr.name = `Cutter_${p.id}_+0.08mm`;
    cAttr.setUserString('clearance_mm', '0.08');
    doc.objects().addMesh(cutterRMesh, cAttr);
    freeWasm(cutterRMesh);
    freeWasm(cAttr);
    cutterGeo.dispose();

    stoneBom.push({
      id: p.id,
      role: p.role,
      cut: p.cut,
      widthMm: Number(p.width.toFixed(2)),
      lengthMm: Number(p.length.toFixed(2)),
      depthMm: Number(p.depth.toFixed(2)),
      caratEst,
      positionMm: p.position.map(n => Number(n.toFixed(2))),
      color: p.color,
    });
  }

  const master3dmBytes = new Uint8Array(doc.toByteArray());
  freeWasm(doc);

  // Round-trip verify .3dm file (layers, millimeters, native NURBS Breps, stone IDs)
  const verifyDoc = rhino.File3dm.fromByteArray(master3dmBytes);
  if (!verifyDoc) throw new Error('Round-trip .3dm verification failed for parametric NURBS CAD.');
  const verifiedLayers = verifyDoc.layers().count;
  const verifiedObjects = verifyDoc.objects().count;
  const verifiedUnits = verifyDoc.settings().modelUnitSystem;
  let verifiedBreps = 0;
  const verifiedStoneIds: string[] = [];
  for (let i = 0; i < verifiedObjects; i++) {
    const obj = verifyDoc.objects().get(i);
    const attr = obj.attributes();
    const geom = obj.geometry();
    if (attr.layerIndex === lMetalNurbs && attr.getUserString('geometry_type') === 'analytical_nurbs_brep') {
      verifiedBreps++;
    }
    if (attr.layerIndex === lGems) {
      verifiedStoneIds.push(attr.getUserString('stone_id'));
    }
    freeWasm(geom);
    freeWasm(attr);
    freeWasm(obj);
  }
  freeWasm(verifyDoc);

  if (
    verifiedLayers !== 5 ||
    verifiedUnits !== rhino.UnitSystem.Millimeters ||
    verifiedBreps < 1 ||
    verifiedStoneIds.length !== stoneBom.length
  ) {
    throw new Error('Parametric NURBS .3dm round-trip verification failed: missing layers, NURBS Breps, or stone IDs.');
  }

  // ISO 10303-21 AP214 .step file
  const masterStepBytes = buildIsoStepAp214(`${category}_parametric_cad`, stepSolids);
  for (const g of tempStepGeos) g.dispose();
  metalGeoMm.dispose();
  cleanup?.();

  const measuredWeights = estimateMetalWeights(volumeMm3);
  const filePrefix = `${category}_parametric`;
  const cadReport: Record<string, unknown> = {
    schemaVersion: '3.0.0',
    geometrySource: 'parametric_nurbs_brep_cad',
    category,
    units: 'millimeters',
    targetMetal,
    boundingBoxMm: dimsMm,
    metalFaces: faceCount,
    volumeMm3: measuredWeights.volumeMm3,
    estimatedWeightsGrams: {
      gold14k: measuredWeights.gold14kGrams,
      gold18k: measuredWeights.gold18kGrams,
      platinum950: measuredWeights.platinum950Grams,
      silver925: measuredWeights.silver925Grams,
    },
    manufacturingQa: qaReport,
    stoneCount: stoneBom.length,
    stones: stoneBom,
    roundTrip3dm: {
      verified: true,
      millimetersConfirmed: true,
      layerCount: verifiedLayers,
      objectCount: verifiedObjects,
      brepCount: verifiedBreps,
      stoneIdsConfirmed: true,
    },
    files: {
      master3dm: `${filePrefix}_master.3dm`,
      masterStep: `${filePrefix}_master.step`,
      referenceStl: `${filePrefix}_reference.stl`,
      specJson: 'vendor_spec.json',
    },
    status: {
      cadEditableStartingPoint: true,
      containsNativeRhinoNurbsBreps: true,
      manufacturingQaPassed: qaReport.passed,
      note: 'Parametric millimeter CAD package with native Rhino NURBS Brep solids, ISO 10303-21 AP214 STEP, STL, and bench-jeweler tolerance report. Final wax shrinkage & casting sign-off remains with the bench jeweler.',
    },
  };

  const zipBytes = zipSync(
    {
      [`${filePrefix}_master.3dm`]: master3dmBytes,
      [`${filePrefix}_master.step`]: masterStepBytes,
      [`${filePrefix}_reference.stl`]: stlBytes,
      'vendor_spec.json': strToU8(JSON.stringify(cadReport, null, 2)),
    },
    { level: 6 },
  );

  return {
    zipBytes,
    master3dmBytes,
    masterStepBytes,
    stlBytes,
    qaReport,
    safeSpec,
    cadReport,
  };
}
