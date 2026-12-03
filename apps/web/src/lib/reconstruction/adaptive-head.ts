import * as THREE from 'three';
import { cutProfile } from '../cut-profile';
import { gemstoneTriangles } from '../assembly';
import { bindDiamondTracerRenderHook, createDiamondTracerMaterial } from '../shaders/diamond-tracer';
import type { Stone } from '../lab-schema';

export const CUSTOMIZABLE_MAIN_CUTS = [
  'round',
  'oval',
  'cushion',
  'princess',
  'emerald',
  'radiant',
  'pear',
  'marquise',
  'heart',
] as const;

export type CustomizableCut = (typeof CUSTOMIZABLE_MAIN_CUTS)[number];

export type AdaptiveHeadConfig = {
  cut: CustomizableCut;
  settingStyle: 'prong' | 'bezel';
  prongCount: 4 | 6;
  /** Width of the main stone in viewer units (default ~0.22 of normalized ring extent). */
  size: number;
  /** Gem color hex (e.g. '#f4fbff' for white diamond, '#ffe478' for yellow diamond). */
  stoneColor: string;
  /** Metal color hex for the adaptive head/prongs/bezel. */
  metalColor: string;
  /** Optional equirectangular studio env texture to enable the real-time GLSL multi-bounce diamond tracer. */
  diamondEnvTexture?: THREE.Texture;
};

/** Natural length-to-width aspect ratio for each diamond cut. */
export function cutAspectRatio(cut: CustomizableCut): number {
  switch (cut) {
    case 'oval': return 1.38;
    case 'emerald': return 1.35;
    case 'radiant': return 1.25;
    case 'pear': return 1.5;
    case 'marquise': return 1.85;
    case 'cushion': return 1.08;
    case 'heart': return 1.02;
    default: return 1.0;
  }
}

type ProngSpec = { x: number; z: number; vProng?: boolean };

/** Compute cut-appropriate prong anchor coordinates in normalized [-0.5..0.5] x [-0.5..0.5] stone space. */
export function prongAnchorsForCut(cut: CustomizableCut, prongCount: 4 | 6): ProngSpec[] {
  if (cut === 'pear') {
    // Tip at z = -0.5 gets a protective V-prong; 4 rounded prongs hug the rounded belly.
    return [
      { x: 0, z: -0.51, vProng: true },
      { x: 0.44, z: -0.05 },
      { x: -0.44, z: -0.05 },
      { x: 0.34, z: 0.40 },
      { x: -0.34, z: 0.40 },
    ];
  }
  if (cut === 'marquise') {
    // Dual V-prongs protecting both pointed tips + 2 or 4 side prongs.
    const base: ProngSpec[] = [
      { x: -0.51, z: 0, vProng: true },
      { x: 0.51, z: 0, vProng: true },
      { x: 0.22, z: 0.43 },
      { x: -0.22, z: 0.43 },
      { x: 0.22, z: -0.43 },
      { x: -0.22, z: -0.43 },
    ];
    return prongCount === 4 ? base.slice(0, 4) : base;
  }
  if (cut === 'heart') {
    return [
      { x: 0, z: 0.50, vProng: true },
      { x: 0.45, z: -0.22 },
      { x: -0.45, z: -0.22 },
    ];
  }
  if (cut === 'princess' || cut === 'emerald' || cut === 'radiant' || cut === 'cushion') {
    // Corner-hugging prongs at the 4 diagonal corners (plus 2 side prongs if 6-prong selected).
    const corners: ProngSpec[] = [
      { x: 0.46, z: 0.46 },
      { x: -0.46, z: 0.46 },
      { x: -0.46, z: -0.46 },
      { x: 0.46, z: -0.46 },
    ];
    if (prongCount === 6) {
      corners.push({ x: 0.50, z: 0 }, { x: -0.50, z: 0 });
    }
    return corners;
  }
  // Round & Oval: evenly spaced radial prongs around the ellipse perimeter.
  const count = prongCount === 6 ? 6 : 4;
  const phase = count === 4 ? Math.PI / 4 : 0;
  return Array.from({ length: count }, (_, i) => {
    const a = phase + (i * 2 * Math.PI) / count;
    return { x: Math.cos(a) * 0.50, z: Math.sin(a) * 0.50 };
  });
}

function buildCutContourShape(cut: Stone['cut'], rx: number, rz: number, scale = 1): THREE.Shape {
  const pts = cutProfile(cut);
  const shape = new THREE.Shape();
  pts.forEach(([px, pz], idx) => {
    const x = px * rx * scale;
    const y = pz * rz * scale;
    if (idx === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  return shape;
}

/**
 * Build a complete parametric Center Head + Customizable Main Diamond sub-assembly.
 * Both the faceted gemstone AND its prong/bezel setting adapt automatically to `config.cut`.
 */
export function buildAdaptiveHeadGroup(config: AdaptiveHeadConfig): THREE.Group {
  const root = new THREE.Group();
  root.name = `Adaptive head (${config.cut} · ${config.settingStyle})`;

  const width = Math.max(0.05, config.size);
  const length = width * cutAspectRatio(config.cut);
  const depth = width * 0.62;
  const rx = width / 2;
  const rz = length / 2;

  const metalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.metalColor),
    metalness: 0.96,
    roughness: 0.14,
    envMapIntensity: 1.4,
  });

  const settingGroup = new THREE.Group();
  settingGroup.name = 'Adaptive setting metal';

  if (config.settingStyle === 'bezel') {
    // Hollow contoured bezel collar hugging the exact cut outline.
    const wall = Math.max(width * 0.09, 0.012);
    const outer = buildCutContourShape(config.cut, rx + wall, rz + wall, 1);
    const inner = new THREE.Path();
    cutProfile(config.cut).forEach(([px, pz], idx) => {
      const x = px * (rx * 0.96);
      const y = pz * (rz * 0.96);
      if (idx === 0) inner.moveTo(x, y);
      else inner.lineTo(x, y);
    });
    inner.closePath();
    outer.holes.push(inner);

    const bezelHeight = depth * 0.72;
    const bezelGeo = new THREE.ExtrudeGeometry(outer, {
      depth: bezelHeight,
      bevelEnabled: true,
      bevelThickness: wall * 0.35,
      bevelSize: wall * 0.25,
      bevelSegments: 3,
      curveSegments: 24,
    });
    bezelGeo.rotateX(Math.PI / 2);
    bezelGeo.translate(0, depth * 0.14, 0);
    const bezelMesh = new THREE.Mesh(bezelGeo, metalMat);
    bezelMesh.name = `Adaptive bezel (${config.cut})`;
    settingGroup.add(bezelMesh);
  } else {
    // Gallery seat ring matching the cut outline.
    const galleryPts = cutProfile(config.cut).map(([px, pz]) => new THREE.Vector3(px * rx * 0.92, -depth * 0.24, pz * rz * 0.92));
    const galleryCurve = new THREE.CatmullRomCurve3(galleryPts, true);
    const railRadius = Math.max(width * 0.042, 0.007);
    const galleryMesh = new THREE.Mesh(new THREE.TubeGeometry(galleryCurve, 48, railRadius, 12, true), metalMat);
    galleryMesh.name = 'Adaptive gallery rail';
    settingGroup.add(galleryMesh);

    // Lower under-seat collar that ties the prongs into the shank cleanly.
    const basePts = cutProfile(config.cut).map(([px, pz]) => new THREE.Vector3(px * rx * 0.56, -depth * 0.58, pz * rz * 0.56));
    const baseCurve = new THREE.CatmullRomCurve3(basePts, true);
    const baseMesh = new THREE.Mesh(new THREE.TubeGeometry(baseCurve, 36, railRadius * 1.15, 10, true), metalMat);
    baseMesh.name = 'Adaptive seat base';
    settingGroup.add(baseMesh);

    // Individual shaped prongs (including protective V-prongs for pear/marquise/heart tips).
    const anchors = prongAnchorsForCut(config.cut, config.prongCount);
    const prongR = Math.max(width * 0.052, 0.0085);
    anchors.forEach((anchor, idx) => {
      const tx = anchor.x * width;
      const tz = anchor.z * length;
      const bx = tx * 0.55;
      const bz = tz * 0.55;

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(bx, -depth * 0.62, bz),
        new THREE.Vector3(tx * 0.98, -depth * 0.14, tz * 0.98),
        new THREE.Vector3(tx * 1.03, depth * 0.08, tz * 1.03),
        new THREE.Vector3(tx * 0.92, depth * 0.22, tz * 0.92),
      ]);
      const prongMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, prongR, 10, false), metalMat);
      prongMesh.name = anchor.vProng ? `Adaptive V-prong ${idx + 1}` : `Adaptive prong ${idx + 1}`;
      settingGroup.add(prongMesh);

      // Rounded tip bead or V-cap shielding the stone edge.
      const tipGeo = anchor.vProng
        ? new THREE.ConeGeometry(prongR * 1.45, prongR * 2.1, 4)
        : new THREE.SphereGeometry(prongR * 1.08, 12, 10);
      const tip = new THREE.Mesh(tipGeo, metalMat);
      tip.position.set(tx * 0.92, depth * 0.22, tz * 0.92);
      if (anchor.vProng) tip.rotation.x = Math.PI;
      settingGroup.add(tip);
    });
  }

  // Faceted CAD main gemstone matching the chosen cut.
  // Scale geometry directly so convex-hull facet normals are physically accurate for elongated cuts (oval/pear/marquise).
  const gemGeo = new THREE.BufferGeometry();
  gemGeo.setAttribute('position', new THREE.Float32BufferAttribute(gemstoneTriangles(config.cut), 3));
  gemGeo.scale(width, depth, length);
  gemGeo.computeVertexNormals();
  const exportMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(config.stoneColor),
    metalness: 0.04,
    roughness: 0.04,
    transmission: 0.85,
    ior: 2.417,
    thickness: depth * 2.2,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.2,
  });
  const gemMat: THREE.Material = config.diamondEnvTexture
    ? createDiamondTracerMaterial(gemGeo, config.diamondEnvTexture, { color: config.stoneColor })
    : exportMat;
  const gemMesh = new THREE.Mesh(gemGeo, gemMat);
  gemMesh.name = `Adaptive center gemstone (${config.cut})`;
  gemMesh.userData.exportMaterial = exportMat;
  gemMesh.userData.cut=config.cut;gemMesh.userData.stoneRole='center';gemMesh.userData.auditColor=config.stoneColor;
  if (gemMat instanceof THREE.ShaderMaterial) {
    bindDiamondTracerRenderHook(gemMesh, gemMat);
  }

  root.add(settingGroup, gemMesh);
  root.userData = {
    adaptiveHead: true,
    cut: config.cut,
    settingStyle: config.settingStyle,
    prongCount: config.prongCount,
    physicalScaleKnown: false,
    manufacturingReady: false,
  };
  return root;
}
