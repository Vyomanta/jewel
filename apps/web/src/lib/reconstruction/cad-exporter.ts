import {appendGemstonesToGlb} from './glb-assembly';
import * as THREE from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { zipSync, strToU8 } from 'fflate';
import rhino3dm from 'rhino3dm';
import type { Analysis, Stone } from '../lab-schema';
import { gemstoneTriangles } from '../assembly';
import { estimateJewelryFrame } from './ring-frame';
import {
  calibrateJewelryToMillimeters,
  estimateMetalWeights,
} from './ring-calibration';
import type { PlacedStone3D } from './stone-placement';
import type { PipelineGates } from '../pipeline';
import { placeStonesOnJewelryMesh } from './stone-placement';
import { buildIsoStepAp214 } from '../parametric/nurbs-cad-exporter';

type Rhino3dmModule = Awaited<ReturnType<typeof rhino3dm>>;

let rhinoPromise: Promise<Rhino3dmModule> | null = null;
async function getRhino(): Promise<Rhino3dmModule> {
  if (!rhinoPromise) {
    rhinoPromise = rhino3dm();
  }
  return rhinoPromise;
}

/** Parse a binary GLB buffer (glTF 2.0) into a Three.js Group (Node-safe, no DOM required). */
export function parseGlbToThreeGroup(glbBytes: Uint8Array): THREE.Group {
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  if (glbBytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB header.');
  }
  const jsonLen = view.getUint32(12, true);
  const jsonStr = new TextDecoder().decode(glbBytes.subarray(20, 20 + jsonLen));
  const gltf = JSON.parse(jsonStr) as {
    accessors: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }>;
    bufferViews: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }>;
    meshes: Array<{ name?: string; primitives: Array<{ attributes: { POSITION?: number }; indices?: number }> }>;
  };

  const binHeaderOffset = 20 + jsonLen;
  const binLen = view.getUint32(binHeaderOffset, true);
  const binStart = binHeaderOffset + 8;
  const bin = glbBytes.subarray(binStart, binStart + binLen);
  const binView = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  const readAccessorFloat3 = (idx: number): Float32Array => {
    const acc = gltf.accessors[idx]!;
    const bv = gltf.bufferViews[acc.bufferView]!;
    const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = bv.byteStride ?? 12;
    const out = new Float32Array(acc.count * 3);
    for (let i = 0; i < acc.count; i++) {
      const off = base + i * stride;
      out[i * 3] = binView.getFloat32(off, true);
      out[i * 3 + 1] = binView.getFloat32(off + 4, true);
      out[i * 3 + 2] = binView.getFloat32(off + 8, true);
    }
    return out;
  };

  const readIndices = (idx: number): Uint32Array => {
    const acc = gltf.accessors[idx]!;
    const bv = gltf.bufferViews[acc.bufferView]!;
    const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const out = new Uint32Array(acc.count);
    for (let i = 0; i < acc.count; i++) {
      if (acc.componentType === 5123) out[i] = binView.getUint16(base + i * 2, true);
      else if (acc.componentType === 5125) out[i] = binView.getUint32(base + i * 4, true);
      else out[i] = binView.getUint8(base + i);
    }
    return out;
  };

  const group = new THREE.Group();
  for (const m of gltf.meshes ?? []) {
    for (const prim of m.primitives ?? []) {
      if (prim.attributes.POSITION === undefined) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(readAccessorFloat3(prim.attributes.POSITION), 3));
      if (prim.indices !== undefined) {
        geo.setIndex(new THREE.BufferAttribute(readIndices(prim.indices), 1));
      }
      geo.computeVertexNormals();
      group.add(new THREE.Mesh(geo));
    }
  }
  return group;
}

const freeWasm = (obj: unknown) => {
  (obj as { delete?: () => void } | null | undefined)?.delete?.();
};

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

function mergeGroupGeometries(group: THREE.Object3D, transform: THREE.Matrix4): {
  geometry: THREE.BufferGeometry;
  volumeMm3: number;
  faceCount: number;
} {
  const positions: number[] = [];
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  let signedVolume = 0;

  group.updateMatrixWorld(true);
  group.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
    const idx = obj.geometry.index;
    const mat = new THREE.Matrix4().multiplyMatrices(transform, obj.matrixWorld);
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
      cross.crossVectors(v1, v2);
      signedVolume += v0.dot(cross) / 6.0;
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return {
    geometry,
    volumeMm3: Math.abs(signedVolume),
    faceCount: Math.floor(positions.length / 9),
  };
}

function buildScaledGemGeometry(
  cut: Stone['cut'],
  widthMm: number,
  lengthMm: number,
  depthMm: number,
  positionMm: [number, number, number],
  normalVec?: [number, number, number],
  rotationQuaternion?: [number,number,number,number],
): THREE.BufferGeometry {
  const raw = gemstoneTriangles(cut);
  const quat = new THREE.Quaternion();
  if (normalVec) {
    const n = new THREE.Vector3(...normalVec).normalize();
    if (n.lengthSq() > 0.5) quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
  }
  if(rotationQuaternion)quat.fromArray(rotationQuaternion);
  const v = new THREE.Vector3();
  const scaled = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 3) {
    v.set(raw[i]! * widthMm, raw[i + 1]! * depthMm, raw[i + 2]! * lengthMm);
    if (normalVec||rotationQuaternion) v.applyQuaternion(quat);
    scaled[i] = v.x + positionMm[0];
    scaled[i + 1] = v.y + positionMm[1];
    scaled[i + 2] = v.z + positionMm[2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(scaled, 3));
  geo.computeVertexNormals();
  return geo;
}

export type VendorCadExportInput = {
  verifiedPlaced?: PlacedStone3D[];
  verification?: PipelineGates | undefined;
  metalGroup: THREE.Object3D;
  originalGlbBytes?: Uint8Array;
  analysis?: Analysis;
  stones: Stone[];
  ringSizeUs: number;
  innerDiameterMm: number;
  targetDimensionMm?: number;
  targetMetal: string;
};

export type VendorCadExportResult = {
  zipBytes: Uint8Array;
  master3dmBytes: Uint8Array;
  stlBytes: Uint8Array;
  report: Record<string, unknown>;
};

/**
 * Build a complete, verified millimeter Vendor CAD Package (.3dm + .stl + BOM JSON + ZIP)
 * using rhino3dm WASM (zero native DLL dependencies).
 */
export async function exportVendorCadPackage(input: VendorCadExportInput): Promise<VendorCadExportResult> {
  const rhino = await getRhino();

  // 1. Category-aware canonical alignment + millimeter calibration
  const itemCategory = input.analysis?.category ?? 'ring';
  const itemSubType = input.analysis?.jewelry?.subType ?? '';
  const frame = estimateJewelryFrame(input.metalGroup, itemCategory, itemSubType);
  const cal = calibrateJewelryToMillimeters(input.metalGroup, frame, {
    category: itemCategory,
    targetInnerDiameterMm: input.innerDiameterMm,
    ...(input.targetDimensionMm ? { targetDimensionMm: input.targetDimensionMm } : {}),
  });
  const { geometry: metalGeoMm, volumeMm3, faceCount } = mergeGroupGeometries(
    input.metalGroup,
    cal.meshToMillimeters,
  );
  metalGeoMm.computeBoundingBox();
  const bbox = metalGeoMm.boundingBox!;
  const crownTopY = bbox.max.y;

  // 2. Millimeter reference STL export; casting acceptance requires separate engineering review.
  const stlExporter = new STLExporter();
  const stlMesh = new THREE.Mesh(metalGeoMm);
  const stlResult = stlExporter.parse(stlMesh, { binary: true });
  const stlBytes = new Uint8Array(stlResult.buffer, stlResult.byteOffset, stlResult.byteLength);

  // 3. Multi-layer Rhino 7/8 .3dm master document (Millimeters, Origin 0,0,0)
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
  const lMetal = makeLayer('01_Metal_Editable', 212, 175, 55, true, false);
  const lGems = makeLayer('02_Gemstones', 220, 40, 40, true, false);
  const lCutters = makeLayer('03_Gem_Cutters', 200, 40, 200, false, true);
  const lRef = makeLayer('04_Reference_Mesh', 140, 140, 140, false, true);

  // Layer 00: Category-appropriate NURBS construction reference geometry
  if (itemCategory === 'ring' || itemCategory === 'bangle') {
    const boreMm = itemCategory === 'ring' ? input.innerDiameterMm : cal.targetInnerDiameterMm;
    const railCircle = new rhino.Circle(boreMm / 2);
    const railCurve = railCircle.toNurbsCurve();
    const railAttr = new rhino.ObjectAttributes();
    railAttr.layerIndex = lConst;
    railAttr.name = itemCategory === 'ring'
      ? `Ring_Rail_US${input.ringSizeUs}_${boreMm.toFixed(2)}mm`
      : `Wrist_Bore_${boreMm.toFixed(2)}mm`;
    if (itemCategory === 'ring') railAttr.setUserString('ring_size_us', String(input.ringSizeUs));
    railAttr.setUserString('inner_diameter_mm', boreMm.toFixed(2));
    doc.objects().addCurve(railCurve, railAttr);
    freeWasm(railCurve);
    freeWasm(railAttr);
  } else {
    const refAxisAttr = new rhino.ObjectAttributes();
    refAxisAttr.layerIndex = lConst;
    refAxisAttr.name = `${itemCategory}_Frontal_Axis_Z`;
    doc.objects().addLine([0, 0, -Math.max(10, cal.estimatedDimensionsMm.depthZ)], [0, 0, Math.max(10, cal.estimatedDimensionsMm.depthZ)], refAxisAttr);
    freeWasm(refAxisAttr);
  }

  // Layer 00: Symmetry Axis Line
  const symAttr = new rhino.ObjectAttributes();
  symAttr.layerIndex = lConst;
  symAttr.name = 'Symmetry_Axis_Y';
  const ySpan = Math.max(18, cal.estimatedDimensionsMm.heightY * 0.75);
  doc.objects().addLine([0, -ySpan, 0], [0, ySpan, 0], symAttr);
  freeWasm(symAttr);

  // Layer 01: Editable Metal Body (mm)
  const metalRMesh = addThreeGeometryToRhinoMesh(rhino, metalGeoMm);
  const metalAttr = new rhino.ObjectAttributes();
  metalAttr.layerIndex = lMetal;
  metalAttr.name = `${itemCategory}_Metal_Body_mm`;
  metalAttr.setUserString('category', itemCategory);
  metalAttr.setUserString('target_alloy', input.targetMetal);
  metalAttr.setUserString('volume_mm3', volumeMm3.toFixed(1));
  metalAttr.setUserString('rhino_tip', 'Run QuadRemesh -> ToSubD -> ToNURBS for native NURBS editing');
  doc.objects().addMesh(metalRMesh, metalAttr);
  freeWasm(metalAttr);

  // Layer 04: Locked Reference Mesh
  const refAttr = new rhino.ObjectAttributes();
  refAttr.layerIndex = lRef;
  refAttr.name = 'TRELLIS2_Reference_Mesh_mm';
  doc.objects().addMesh(metalRMesh, refAttr);
  freeWasm(refAttr);
  freeWasm(metalRMesh);

  // Layer 02 & 03: Independent Faceted CAD Gemstones + Paired +0.08 mm Boolean Seat Cutters
  // Use category-aware surface-snapped 3D raycast placement in millimeter coordinates when full analysis is provided.
  const mmMeshGroup = new THREE.Group();
  mmMeshGroup.add(new THREE.Mesh(metalGeoMm));
  mmMeshGroup.updateMatrixWorld(true);
  const placementTransform=cal.meshToMillimeters;
  const normalMatrix=new THREE.Matrix3().getNormalMatrix(placementTransform);
  const rotation=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(placementTransform));
  const placedInMm = input.verifiedPlaced ? input.verifiedPlaced.map(p=>({
    ...p,position:new THREE.Vector3(...p.position).applyMatrix4(placementTransform).toArray() as [number,number,number],
    normal:new THREE.Vector3(...p.normal).applyNormalMatrix(normalMatrix).toArray() as [number,number,number],
    width:p.width*cal.mmPerUnit,length:p.length*cal.mmPerUnit,depth:p.depth*cal.mmPerUnit,
    rotationQuaternion:p.rotationQuaternion?rotation.clone().multiply(new THREE.Quaternion(...p.rotationQuaternion)).toArray() as [number,number,number,number]:undefined,
  })) : input.analysis && input.analysis.stones.length > 0
    ? placeStonesOnJewelryMesh(mmMeshGroup, estimateJewelryFrame(mmMeshGroup, itemCategory, itemSubType), input.analysis).placed
    : [];

  const stoneBom: Array<Record<string, unknown>> = [];
  if (placedInMm.length > 0) {
    placedInMm.forEach(p => {
      const wMm = Math.max(0.001, p.width);
      const lMm = Math.max(0.001, p.length);
      const dMm = Math.max(0.001, p.depth);
      const posMm: [number, number, number] = [
        Number(p.position[0].toFixed(2)),
        Number(p.position[1].toFixed(2)),
        Number(p.position[2].toFixed(2)),
      ];
      const norm: [number, number, number] = p.normal;

      const gemGeo = buildScaledGemGeometry(p.cut, wMm, lMm, dMm, posMm, norm, p.rotationQuaternion);
      const gemRMesh = addThreeGeometryToRhinoMesh(rhino, gemGeo);
      const gAttr = new rhino.ObjectAttributes();
      gAttr.layerIndex = lGems;
      gAttr.name = `${p.id}_${p.cut}_${lMm.toFixed(2)}x${wMm.toFixed(2)}mm`;
      gAttr.setUserString('stone_id', p.id);
      gAttr.setUserString('cut', p.cut);
      gAttr.setUserString('role', p.role);
      gAttr.setUserString('length_mm', lMm.toFixed(2));
      gAttr.setUserString('width_mm', wMm.toFixed(2));
      gAttr.setUserString('depth_mm', dMm.toFixed(2));
      gAttr.setUserString('placement_basis', p.placementBasis);
      doc.objects().addMesh(gemRMesh, gAttr);
      freeWasm(gemRMesh);
      freeWasm(gAttr);
      gemGeo.dispose();

      const cutterPos: [number, number, number] = [
        posMm[0] - norm[0] * 0.12,
        posMm[1] - norm[1] * 0.12,
        posMm[2] - norm[2] * 0.12,
      ];
      const cutterGeo = buildScaledGemGeometry(p.cut, wMm + 0.16, lMm + 0.16, dMm + 0.35, cutterPos, norm, p.rotationQuaternion);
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
        lengthMm: Number(lMm.toFixed(2)),
        widthMm: Number(wMm.toFixed(2)),
        depthMm: Number(dMm.toFixed(2)),
        positionMm: posMm,
        surfaceSnapped: p.surfaceSnapped,
        placementBasis: p.placementBasis,
        color: p.color,
        rotationQuaternion: p.rotationQuaternion ?? null,
      });
    });
  } else {
    input.stones.forEach((st, idx) => {
      const wMm = st.dimensionsMm.width ?? (st.role === 'center' ? 6.0 : 2.2);
      const lMm = st.dimensionsMm.length ?? wMm;
      const dMm = st.dimensionsMm.depth ?? Number((Math.min(wMm, lMm) * 0.62).toFixed(2));
      const xOff = st.role === 'center' ? 0 : (idx % 2 === 1 ? -1 : 1) * (wMm + 2.5 + Math.floor(idx / 2) * 1.6);
      const yPos = Math.max(input.innerDiameterMm / 2 + 2.0, crownTopY - dMm * 0.42);
      const posMm: [number, number, number] = [Number(xOff.toFixed(2)), Number(yPos.toFixed(2)), 0];

      const gemGeo = buildScaledGemGeometry(st.cut, wMm, lMm, dMm, posMm);
      const gemRMesh = addThreeGeometryToRhinoMesh(rhino, gemGeo);
      const gAttr = new rhino.ObjectAttributes();
      gAttr.layerIndex = lGems;
      gAttr.name = `${st.id}_${st.cut}_${lMm.toFixed(2)}x${wMm.toFixed(2)}mm`;
      gAttr.setUserString('stone_id', st.id);
      gAttr.setUserString('cut', st.cut);
      gAttr.setUserString('role', st.role);
      gAttr.setUserString('length_mm', lMm.toFixed(2));
      gAttr.setUserString('width_mm', wMm.toFixed(2));
      gAttr.setUserString('depth_mm', dMm.toFixed(2));
      doc.objects().addMesh(gemRMesh, gAttr);
      freeWasm(gemRMesh);
      freeWasm(gAttr);
      gemGeo.dispose();

      const cutterGeo = buildScaledGemGeometry(
        st.cut,
        wMm + 0.16,
        lMm + 0.16,
        dMm + 0.35,
        [posMm[0], posMm[1] - 0.12, posMm[2]],
      );
      const cutterRMesh = addThreeGeometryToRhinoMesh(rhino, cutterGeo);
      const cAttr = new rhino.ObjectAttributes();
      cAttr.layerIndex = lCutters;
      cAttr.name = `Cutter_${st.id}_+0.08mm`;
      cAttr.setUserString('clearance_mm', '0.08');
      doc.objects().addMesh(cutterRMesh, cAttr);
      freeWasm(cutterRMesh);
      freeWasm(cAttr);
      cutterGeo.dispose();

      stoneBom.push({
        id: st.id,
        role: st.role,
        cut: st.cut,
        lengthMm: Number(lMm.toFixed(2)),
        widthMm: Number(wMm.toFixed(2)),
        depthMm: Number(dMm.toFixed(2)),
        positionMm: posMm,
      });
    });
  }

  const master3dmBytes = new Uint8Array(doc.toByteArray());
  freeWasm(doc);
  const masterStepBytes = buildIsoStepAp214(`${itemCategory}_vendor_cad`, [
    { name: `${itemCategory}_Metal_Body_mm`, geometry: metalGeoMm },
  ], { maxTrianglesPerSolid: 8000 });
  metalGeoMm.dispose();

  // 4. Automated Round-Trip Verification of ring_master.3dm
  const verifyDoc = rhino.File3dm.fromByteArray(master3dmBytes);
  if (!verifyDoc) {
    throw new Error('Round-trip .3dm verification failed.');
  }
  const verifiedLayers = verifyDoc.layers().count;
  const verifiedObjects = verifyDoc.objects().count;
  const verifiedUnitSystem = verifyDoc.settings().modelUnitSystem;
  const verifiedStoneIds:string[]=[];
  for(let i=0;i<verifiedObjects;i++){
    const object=verifyDoc.objects().get(i),attributes=object.attributes();
    if(attributes.layerIndex===lGems)verifiedStoneIds.push(attributes.getUserString('stone_id'));
    freeWasm(attributes);freeWasm(object);
  }
  freeWasm(verifyDoc);
  if(verifiedLayers!==5||verifiedObjects!==4+stoneBom.length*2||verifiedUnitSystem!==rhino.UnitSystem.Millimeters||JSON.stringify(verifiedStoneIds.sort())!==JSON.stringify(stoneBom.map(s=>String(s.id)).sort())){
    throw new Error('Reopened CAD package does not preserve the expected layers, units, metal, gemstone IDs and cutters.');
  }

  const weights = estimateMetalWeights(volumeMm3);
  const report: Record<string, unknown> = {
    schemaVersion: '2.0.0',
    geometrySource: input.verifiedPlaced ? 'verified customized assembly snapshot' : 'unverified placement recomputation',
    verification: input.verification ?? null,
    units: 'millimeters',
    ringSizeUs: input.ringSizeUs,
    innerDiameterMm: input.innerDiameterMm,
    targetMetal: input.targetMetal,
    mmPerUnit: cal.mmPerUnit,
    calibrationSource: cal.calibrationSource,
    metalFaces: faceCount,
    boundingBoxMm: cal.estimatedDimensionsMm,
    volumeMm3: weights.volumeMm3,
    estimatedWeightsGrams: {
      gold14k: weights.gold14kGrams,
      gold18k: weights.gold18kGrams,
      platinum950: weights.platinum950Grams,
      silver925: weights.silver925Grams,
    },
    stoneCount: stoneBom.length,
    stones: stoneBom,
    roundTrip3dm: {
      verified: true,
      millimetersConfirmed: verifiedUnitSystem === rhino.UnitSystem.Millimeters,
      layerCount: verifiedLayers,
      objectCount: verifiedObjects,
      stoneIdsConfirmed: true,
    },
    files: {
      master3dm: 'ring_master.3dm',
      masterStep: 'ring_master.step',
      referenceStl: 'ring_reference.stl',
      previewGlb: input.originalGlbBytes ? 'ring_preview.glb' : null,
      specJson: 'vendor_spec.json',
    },
    status: {
      cadEditableStartingPoint: true,
      manufacturingCastReady: false,
      note: 'Editable millimeter CAD package for Rhino/MatrixGold refinement; final casting tolerances, prong tip thickness, and metal shrinkage require vendor CAD sign-off.',
    },
  };

  const zipPayload: Record<string, Uint8Array> = {
    'ring_master.3dm': master3dmBytes,
    'ring_master.step': masterStepBytes,
    'ring_reference.stl': stlBytes,
    'vendor_spec.json': strToU8(JSON.stringify(report, null, 2)),
  };
  if (input.originalGlbBytes) {
    zipPayload['ring_preview.glb'] = input.verifiedPlaced ? appendGemstonesToGlb(input.originalGlbBytes,input.verifiedPlaced) : input.originalGlbBytes;
  }
  const zipBytes = zipSync(zipPayload, { level: 6 });

  return { zipBytes, master3dmBytes, stlBytes, report };
}
