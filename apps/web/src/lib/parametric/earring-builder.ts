import * as THREE from 'three';
import { gemstoneTriangles } from '../assembly';
import { buildAdaptiveHeadGroup, cutAspectRatio, type CustomizableCut } from '../reconstruction/adaptive-head';
import { bindDiamondTracerRenderHook, createDiamondTracerMaterial, createStudioDiamondEnvTexture } from '../shaders/diamond-tracer';
import { buildContouredHaloGroup } from './ring-builder';
import type { ParametricEarringDNA } from './earring-dna';

export type ParametricStonePlacementMm = {
  id: string;
  role: 'center' | 'halo' | 'pave' | 'accent';
  cut: CustomizableCut | 'round';
  position: [number, number, number];
  normal: [number, number, number];
  width: number;
  length: number;
  depth: number;
  color: string;
  rotationQuaternion?: [number, number, number, number];
};

export type BuiltParametricEarring = {
  root: THREE.Group;
  metalGroup: THREE.Group;
  gemGroup: THREE.Group;
  placedStonesMm: ParametricStonePlacementMm[];
  stats: {
    totalStones: number;
    earringCount: 1 | 2;
    style: ParametricEarringDNA['style'];
    boundingBoxMm: { x: number; y: number; z: number };
  };
  dispose: () => void;
};

function makeMetalMat(hex: string, roughness = 0.08): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    metalness: 1.0,
    roughness,
    envMapIntensity: 2.3,
  });
}

function makeDiamondMesh(
  id: string,
  role: ParametricStonePlacementMm['role'],
  cut: CustomizableCut | 'round',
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
  mesh.name = `Gemstone_${id}_${cut}`;
  mesh.userData = {
    stoneId: id,
    stoneRole: role,
    cut,
    widthMm,
    lengthMm,
    depthMm,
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

/** Add a straight 20G/19G gold earring post along -Z with friction butterfly or screw-back clutch. */
function addEarringPostAndBacking(
  target: THREE.Group,
  metalMat: THREE.Material,
  origin: THREE.Vector3,
  dna: ParametricEarringDNA,
  prefix: string,
) {
  const postR = Math.max(0.425, dna.post.diameterMm / 2);
  const postLen = Math.max(8.5, dna.post.lengthMm);

  if (dna.backing === 'leverback') {
    // Classic curved French leverback ear-wire + hinged rear snap bar
    const wireCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(origin.x, origin.y + 0.4, origin.z),
      new THREE.Vector3(origin.x, origin.y + 5.8, origin.z - 1.2),
      new THREE.Vector3(origin.x, origin.y + 7.2, origin.z - 5.2),
      new THREE.Vector3(origin.x, origin.y + 3.2, origin.z - 7.8),
      new THREE.Vector3(origin.x, origin.y - 2.6, origin.z - 6.6),
      new THREE.Vector3(origin.x, origin.y - 2.2, origin.z - 1.2),
    ]);
    const wireMesh = new THREE.Mesh(new THREE.TubeGeometry(wireCurve, 28, postR * 0.95, 10, false), metalMat);
    wireMesh.name = `${prefix}_Leverback_Wire`;
    target.add(wireMesh);

    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(postR * 1.4, postR * 1.4, 2.2, 12), metalMat);
    hinge.rotation.z = Math.PI / 2;
    hinge.position.set(origin.x, origin.y - 2.2, origin.z - 1.2);
    hinge.name = `${prefix}_Leverback_Hinge`;
    target.add(hinge);
    return;
  }

  // Straight post extending in -Z from behind the basket
  const postGeo = new THREE.CylinderGeometry(postR, postR, postLen, 14);
  postGeo.rotateX(Math.PI / 2);
  const postMesh = new THREE.Mesh(postGeo, metalMat);
  postMesh.position.set(origin.x, origin.y, origin.z - postLen / 2);
  postMesh.name = `${prefix}_Post`;
  target.add(postMesh);

  // Rounded comfort tip at end of post
  const tipMesh = new THREE.Mesh(new THREE.SphereGeometry(postR * 1.02, 10, 8), metalMat);
  tipMesh.position.set(origin.x, origin.y, origin.z - postLen);
  tipMesh.name = `${prefix}_Post_Tip`;
  target.add(tipMesh);

  // Backing clutch sitting ~6.5 mm behind the basket
  const clutchZ = origin.z - Math.min(postLen - 2.2, 6.4);
  if (dna.backing === 'screw_back') {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1.4, 20), metalMat);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(origin.x, origin.y, clutchZ);
    disc.name = `${prefix}_ScrewBack_Disc`;
    target.add(disc);
  } else {
    // Classic butterfly friction back (central barrel + twin scrolled wings)
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.8, 12), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(origin.x, origin.y, clutchZ);
    barrel.name = `${prefix}_Butterfly_Barrel`;
    target.add(barrel);

    for (const s of [-1, 1] as const) {
      const wing = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.35, 8, 16), metalMat);
      wing.position.set(origin.x + s * 1.65, origin.y, clutchZ - 0.2);
      wing.rotation.y = s * 0.25;
      wing.name = `${prefix}_Butterfly_Wing_${s < 0 ? 'L' : 'R'}`;
      target.add(wing);
    }
  }
}

/** Build a precision hinged hoop / huggie earring with optional front-arc pavé diamonds. */
function buildSingleHoop(
  metalTarget: THREE.Group,
  gemTarget: THREE.Group,
  placedOut: ParametricStonePlacementMm[],
  metalMat: THREE.Material,
  dna: ParametricEarringDNA,
  xOffset: number,
  sideTag: string,
  diamondEnv?: THREE.Texture,
) {
  const outerR = Math.max(5.0, dna.hoop.outerDiameterMm / 2);
  const wallT = Math.max(1.35, dna.hoop.wallThicknessMm);
  const faceW = Math.max(1.6, dna.hoop.tubeWidthMm);
  const midR = outerR - wallT / 2;

  // Swept half-round hoop arc in the YZ plane (leaving a small 14° latch opening at the top rear)
  const segs = 72;
  const profSegs = 16;
  const startA = -Math.PI * 0.42; // top-front opening edge
  const endA = Math.PI * 1.48;    // sweeps around front (+Z), bottom (-Y), rear (-Z) to top-rear catch
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const angle = startA + t * (endA - startA);
    const cz = Math.cos(angle) * midR;
    const cy = Math.sin(angle) * midR;
    const nz = Math.cos(angle);
    const ny = Math.sin(angle);

    for (let j = 0; j <= profSegs; j++) {
      const phi = (j / profSegs) * Math.PI * 2;
      const radOff = Math.cos(phi) * (wallT / 2);
      const xOff = Math.sin(phi) * (faceW / 2);
      positions.push(xOffset + xOff, cy + ny * radOff, cz + nz * radOff);
    }
  }

  const stride = profSegs + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < profSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      // Outward-facing CCW winding (positive signed volume for STL/Rhino/casting)
      indices.push(a, d, b, b, d, c);
    }
  }
  const hoopGeo = new THREE.BufferGeometry();
  hoopGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  hoopGeo.setIndex(indices);
  hoopGeo.computeVertexNormals();
  const hoopMesh = new THREE.Mesh(hoopGeo, metalMat);
  hoopMesh.name = `${sideTag}_Hoop_Body`;
  metalTarget.add(hoopMesh);

  // Bottom hinge barrel at -Y
  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(wallT * 0.58, wallT * 0.58, faceW * 1.08, 14), metalMat);
  hinge.rotation.z = Math.PI / 2;
  hinge.position.set(xOffset, -midR, 0);
  hinge.name = `${sideTag}_Hoop_Hinge`;
  metalTarget.add(hinge);

  // Top hinged click-in ear post spanning across the top opening
  const pStart = new THREE.Vector3(xOffset, Math.sin(startA) * midR, Math.cos(startA) * midR);
  const pEnd = new THREE.Vector3(xOffset, Math.sin(endA) * midR, Math.cos(endA) * midR);
  const postCurve = new THREE.CatmullRomCurve3([
    pStart,
    new THREE.Vector3(xOffset, midR * 0.94, 0),
    pEnd,
  ]);
  const clickPost = new THREE.Mesh(
    new THREE.TubeGeometry(postCurve, 14, Math.max(0.425, dna.post.diameterMm / 2), 10, false),
    metalMat,
  );
  clickPost.name = `${sideTag}_Hoop_SnapPost`;
  metalTarget.add(clickPost);

  // Optional front-arc pavé diamonds along the visible front half (+Z, -68° .. +68°)
  if (dna.hoop.paveEnabled && dna.hoop.paveCount > 0) {
    const count = Math.max(4, Math.min(20, dna.hoop.paveCount));
    const arcSpan = Math.PI * 0.78;
    const arcLen = arcSpan * outerR;
    const meleeW = Math.min(faceW * 0.72, (arcLen / count) * 0.84, 2.4);
    const meleeD = meleeW * 0.62;
    const up = new THREE.Vector3(0, 1, 0);

    for (let k = 0; k < count; k++) {
      const a = -arcSpan / 2 + ((k + 0.5) / count) * arcSpan;
      const normal = new THREE.Vector3(0, Math.sin(a), Math.cos(a)).normalize();
      const pos = new THREE.Vector3(
        xOffset,
        Math.sin(a) * (outerR + meleeD * 0.14),
        Math.cos(a) * (outerR + meleeD * 0.14),
      );
      const quat = new THREE.Quaternion().setFromUnitVectors(up, normal);
      const id = `${sideTag}_P${String(k + 1).padStart(2, '0')}`;
      const gem = makeDiamondMesh(id, 'pave', 'round', meleeW, meleeD, meleeW, dna.center.color, diamondEnv);
      gem.position.copy(pos);
      gem.quaternion.copy(quat);
      gemTarget.add(gem);

      // Pair of micro-prongs flanking each pavé stone in ±X
      for (const sx of [-1, 1] as const) {
        const bead = new THREE.Mesh(new THREE.SphereGeometry(meleeW * 0.15, 8, 6), metalMat);
        bead.position.copy(pos).add(new THREE.Vector3(sx * meleeW * 0.45, 0, 0)).addScaledVector(normal, meleeD * 0.16);
        bead.name = `${sideTag}_Bead_${k + 1}_${sx < 0 ? 'L' : 'R'}`;
        metalTarget.add(bead);
      }

      placedOut.push({
        id,
        role: 'pave',
        cut: 'round',
        position: [pos.x, pos.y, pos.z],
        normal: [normal.x, normal.y, normal.z],
        width: meleeW,
        length: meleeW,
        depth: meleeD,
        color: dna.center.color,
        rotationQuaternion: [quat.x, quat.y, quat.z, quat.w],
      });
    }
  }
}

/** Build a single Stud, Halo Stud, or Drop earring facing +Z with post/leverback in -Z. */
function buildSingleFocalEarring(
  metalTarget: THREE.Group,
  gemTarget: THREE.Group,
  placedOut: ParametricStonePlacementMm[],
  metalMat: THREE.Material,
  dna: ParametricEarringDNA,
  xOffset: number,
  sideTag: string,
  diamondEnv?: THREE.Texture,
) {
  const frontalQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  const focalY = dna.style === 'drop' ? -Math.max(8.0, dna.drop.dropLengthMm * 0.55) : 0;

  const addHeadAt = (
    centerPos: THREE.Vector3,
    cut: CustomizableCut,
    widthMm: number,
    withHalo: boolean,
    stonePrefix: string,
    role: 'center' | 'accent',
  ) => {
    const unit = new THREE.Group();
    unit.position.copy(centerPos);
    unit.quaternion.copy(frontalQuat);

    const head = buildAdaptiveHeadGroup({
      cut,
      settingStyle: dna.center.settingStyle,
      prongCount: dna.center.prongCount,
      size: widthMm,
      stoneColor: dna.center.color,
      metalColor: dna.metal.hex,
      ...(diamondEnv ? { diamondEnvTexture: diamondEnv } : {}),
    });
    head.traverse(o => {
      if (o instanceof THREE.Mesh && o.parent?.name === 'Adaptive setting metal') {
        o.material = metalMat;
      }
    });
    unit.add(head);

    if (withHalo) {
      const halo = buildContouredHaloGroup({
        centerCut: cut,
        centerWidth: widthMm,
        haloStoneCut: 'round',
        haloStoneCount: dna.halo.stoneCount,
        metalMaterial: metalMat,
        stoneColor: dna.halo.color,
        ...(diamondEnv ? { diamondEnv } : {}),
      });
      unit.add(halo);
    }

    unit.updateMatrixWorld(true);
    let haloCounter = 0;
    unit.traverse(obj => {
      if (!(obj instanceof THREE.Mesh) && !(obj instanceof THREE.InstancedMesh)) return;
      if (obj instanceof THREE.InstancedMesh) {
        // Bake instanced beads into individual metal meshes in world mm coords
        const m4 = new THREE.Matrix4();
        for (let idx = 0; idx < obj.count; idx++) {
          obj.getMatrixAt(idx, m4);
          const geo = obj.geometry.clone();
          geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(obj.matrixWorld, m4));
          const m = new THREE.Mesh(geo, metalMat);
          m.name = `${stonePrefix}_HaloBead_${idx + 1}`;
          metalTarget.add(m);
        }
        return;
      }
      const isGem =
        obj.material instanceof THREE.ShaderMaterial ||
        /diamond|gem|stone|halo_stone/i.test(obj.name) ||
        Boolean(obj.userData?.exportMaterial);
      const geo = obj.geometry.clone();
      geo.applyMatrix4(obj.matrixWorld);
      const mesh = new THREE.Mesh(geo, isGem ? obj.material : metalMat);
      if (isGem) {
        const isHaloGem = obj.userData?.stoneRole === 'halo';
        const id = isHaloGem ? `${stonePrefix}_H${String(++haloCounter).padStart(2, '0')}` : stonePrefix;
        mesh.name = `Gemstone_${id}`;
        mesh.userData = { ...obj.userData, stoneId: id };
        gemTarget.add(mesh);

        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        obj.matrixWorld.decompose(pos, quat, scale);
        const wMm = Number(obj.userData?.widthMm ?? (isHaloGem ? dna.halo.meleeMm : widthMm));
        const lMm = Number(obj.userData?.lengthMm ?? (isHaloGem ? wMm : widthMm * cutAspectRatio(cut)));
        const dMm = Number(obj.userData?.depthMm ?? wMm * 0.62);
        const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();
        placedOut.push({
          id,
          role: isHaloGem ? 'halo' : role,
          cut: isHaloGem ? 'round' : cut,
          position: [pos.x, pos.y, pos.z],
          normal: [normal.x, normal.y, normal.z],
          width: wMm,
          length: lMm,
          depth: dMm,
          color: String(obj.userData?.auditColor ?? (isHaloGem ? dna.halo.color : dna.center.color)),
          rotationQuaternion: [quat.x, quat.y, quat.z, quat.w],
        });
      } else {
        mesh.name = `${stonePrefix}_${obj.name}`;
        metalTarget.add(mesh);
      }
    });

    unit.traverse(o => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  };

  // Main focal basket
  addHeadAt(
    new THREE.Vector3(xOffset, focalY, 0),
    dna.center.cut,
    dna.center.widthMm,
    dna.style === 'halo_stud' || (dna.style === 'drop' && dna.halo.enabled),
    `${sideTag}_C01`,
    'center',
  );

  if (dna.style === 'drop') {
    const topY = 0;
    const focalTopY = focalY + (dna.center.widthMm * cutAspectRatio(dna.center.cut)) * 0.5 + (dna.halo.enabled ? dna.halo.meleeMm * 1.4 : 0.4);
    if (dna.drop.topStoneEnabled) {
      addHeadAt(new THREE.Vector3(xOffset, topY, 0), 'round', dna.drop.topWidthMm, false, `${sideTag}_TOP`, 'accent');
    } else {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1.5, 14, 10), metalMat);
      cap.position.set(xOffset, topY, 0);
      cap.name = `${sideTag}_Drop_TopStud`;
      metalTarget.add(cap);
    }

    // Articulated vertical connector bar + jump-ring bail joining top stud to focal drop
    const stemLen = Math.max(2.0, topY - focalTopY);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, stemLen, 10), metalMat);
    stem.position.set(xOffset, (topY + focalTopY) / 2, -0.45);
    stem.name = `${sideTag}_Drop_Stem`;
    metalTarget.add(stem);

    if (dna.drop.articulatedBail) {
      const bail = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.45, 10, 18), metalMat);
      bail.position.set(xOffset, focalTopY + 0.5, -0.35);
      bail.rotation.y = Math.PI / 2;
      bail.name = `${sideTag}_Drop_Bail`;
      metalTarget.add(bail);
    }
    addEarringPostAndBacking(metalTarget, metalMat, new THREE.Vector3(xOffset, topY, -dna.drop.topWidthMm * 0.35), dna, sideTag);
  } else {
    const backZ = -(dna.center.widthMm * 0.62 * 0.45);
    addEarringPostAndBacking(metalTarget, metalMat, new THREE.Vector3(xOffset, 0, backZ), dna, sideTag);
  }
}

/**
 * Build a complete, millimeter-accurate Parametric Earring (Single or Matched Pair)
 * supporting Stud, Halo Stud, Hoop, Huggie, and Drop styles with real posts/latches
 * and separated Metal vs Gemstone groups for direct `.3dm` / `.step` / `.stl` CAD export.
 */
export function buildParametricEarring(
  dna: ParametricEarringDNA,
  options?: { diamondEnv?: THREE.DataTexture; roughness?: number },
): BuiltParametricEarring {
  const ownsEnv = !options?.diamondEnv;
  const diamondEnv = options?.diamondEnv ?? createStudioDiamondEnvTexture();
  const metalMat = makeMetalMat(dna.metal.hex, options?.roughness ?? 0.08);

  const root = new THREE.Group();
  root.name = `Parametric_Earring_${dna.style}`;
  const metalGroup = new THREE.Group();
  metalGroup.name = 'Parametric_Metal_Assembly';
  const gemGroup = new THREE.Group();
  gemGroup.name = 'Parametric_Gemstones';
  root.add(metalGroup, gemGroup);

  const placedStonesMm: ParametricStonePlacementMm[] = [];
  const earringCount: 1 | 2 = dna.pairMode === 'pair' ? 2 : 1;
  const spanX =
    dna.style === 'hoop' || dna.style === 'huggie'
      ? Math.max(8.5, dna.hoop.tubeWidthMm * 2.2 + 5.5)
      : Math.max(9.0, dna.center.widthMm * (dna.halo.enabled ? 1.45 : 1.15) + 4.5);

  const offsets: Array<{ x: number; tag: string }> =
    earringCount === 2
      ? [
          { x: -spanX, tag: 'L' },
          { x: spanX, tag: 'R' },
        ]
      : [{ x: 0, tag: 'E1' }];

  for (const { x, tag } of offsets) {
    if (dna.style === 'hoop' || dna.style === 'huggie') {
      buildSingleHoop(metalGroup, gemGroup, placedStonesMm, metalMat, dna, x, tag, diamondEnv);
    } else {
      buildSingleFocalEarring(metalGroup, gemGroup, placedStonesMm, metalMat, dna, x, tag, diamondEnv);
    }
  }

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());

  const dispose = () => {
    root.traverse(o => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        if (o.material !== metalMat && o.material instanceof THREE.Material) o.material.dispose();
        if (o.userData?.exportMaterial instanceof THREE.Material) o.userData.exportMaterial.dispose();
      }
    });
    metalMat.dispose();
    if (ownsEnv) diamondEnv.dispose();
  };

  return {
    root,
    metalGroup,
    gemGroup,
    placedStonesMm,
    stats: {
      totalStones: placedStonesMm.length,
      earringCount,
      style: dna.style,
      boundingBoxMm: {
        x: Number(size.x.toFixed(2)),
        y: Number(size.y.toFixed(2)),
        z: Number(size.z.toFixed(2)),
      },
    },
    dispose,
  };
}
