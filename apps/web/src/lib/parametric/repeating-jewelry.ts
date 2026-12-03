import * as THREE from 'three';
import type { Analysis } from '../lab-schema';
import { buildAdaptiveHeadGroup, cutAspectRatio, type CustomizableCut } from '../reconstruction/adaptive-head';
import { buildContouredHaloGroup } from './ring-builder';
import { createStudioDiamondEnvTexture } from '../shaders/diamond-tracer';

export type RepeatingStonePlacementMm = {
  id: string;
  role: 'center' | 'halo';
  cut: CustomizableCut | 'round';
  position: [number, number, number];
  normal: [number, number, number];
  width: number;
  length: number;
  depth: number;
  color: string;
  rotationQuaternion?: [number, number, number, number];
};

export type RepeatingJewelryLayout = 'collar_halo' | 'tennis_line' | 'bangle_halo';

export type RepeatingJewelryDNA = {
  category: 'necklace' | 'bracelet' | 'bangle';
  layout: RepeatingJewelryLayout;
  unitCount: number;
  centerCut: CustomizableCut;
  centerColorHex: string;
  haloColorHex: string;
  hasHalo: boolean;
  haloStoneCount: number;
  graduated: boolean;
  /** Major radius in mm (e.g. 72mm for collar necklace, 31mm for bracelet/bangle). */
  radiusXMm: number;
  radiusYMm: number;
  /** Primary focal cluster width in mm. */
  focalStoneWidthMm: number;
  metalColorHex: string;
  metalName: string;
  prongCount: 4 | 6;
  settingStyle: 'prong' | 'bezel';
};

const VALID_CUSTOM_CUTS = new Set<CustomizableCut>([
  'round', 'oval', 'cushion', 'princess', 'emerald', 'radiant', 'pear', 'marquise', 'heart',
]);

function inferGemColorHex(text: string): string {
  const t = text.toLowerCase();
  if (/sapphire|royal\s*blue|blue\s*gem/.test(t)) return '#1248a8';
  if (/emerald|green\s*gem/.test(t)) return '#0d7a46';
  if (/ruby|pigeon\s*blood|red\s*gem/.test(t)) return '#b8143b';
  if (/pink\s*sapphire|morganite|pink\s*diamond|tourmaline/.test(t)) return '#c81d66';
  if (/yellow\s*diamond|canary|citrine|yellow\s*sapphire/.test(t)) return '#f5c736';
  if (/amethyst|purple|violet|tanzanite/.test(t)) return '#6e3bc9';
  if (/aquamarine|topaz|turquoise/.test(t)) return '#3fb8e8';
  return '#f4fbff';
}

function inferMetalFromAnalysis(analysis?: Analysis | null): { hex: string; name: string } {
  const txt = `${analysis?.title ?? ''} ${analysis?.summary ?? ''}`.toLowerCase();
  if (/rose[\s-]*gold|pink[\s-]*gold/.test(txt)) return { hex: '#e0a387', name: '18K Rose Gold' };
  if (/yellow[\s-]*gold/.test(txt)) return { hex: '#e6c278', name: '18K Yellow Gold' };
  return { hex: '#e8ecf0', name: 'Platinum / 18K White Gold' };
}

/**
 * Decide whether an analyzed piece is a repeating-unit necklace/bracelet/bangle
 * that should use the 1-Motif Modular Array Engine instead of holistic single-view 3D.
 */
export function shouldUseRepeatingUnitBuilder(analysis?: Analysis | null): boolean {
  if (!analysis) return false;
  if (!['necklace', 'bracelet', 'bangle'].includes(analysis.category)) return false;
  const sub = analysis.jewelry?.subType ?? '';
  if (['collar_or_choker', 'tennis', 'bib', 'station', 'hinged_bangle'].includes(sub)) return true;
  if ((analysis.patterns ?? []).some(p => p.repeatCount >= 4)) return true;
  if (analysis.stones.length >= 6) return true;
  return analysis.category === 'necklace';
}

/**
 * Extract a clean, editable 1-Motif Repeating Jewelry DNA specification from Vision analysis.
 */
export function extractRepeatingJewelryDNA(analysis?: Analysis | null): RepeatingJewelryDNA {
  const cat: RepeatingJewelryDNA['category'] =
    analysis?.category === 'bracelet'
      ? 'bracelet'
      : analysis?.category === 'bangle'
        ? 'bangle'
        : 'necklace';

  const txt = `${analysis?.title ?? ''} ${analysis?.summary ?? ''}`.toLowerCase();
  const hasHalo =
    /halo|cluster|floral|collar|bib|rosette/.test(txt) ||
    (analysis?.stoneZones ?? []).some(z => z.zoneType === 'halo' || z.zoneType === 'cluster') ||
    (analysis?.stones ?? []).some(s => s.role === 'halo');

  const layout: RepeatingJewelryLayout =
    cat === 'bangle'
      ? 'bangle_halo'
      : hasHalo
        ? 'collar_halo'
        : 'tennis_line';

  // Pick dominant focal stone cut
  const centerCandidate =
    analysis?.stones.find(s => s.role === 'center' && VALID_CUSTOM_CUTS.has(s.cut as CustomizableCut)) ??
    analysis?.stones.find(s => VALID_CUSTOM_CUTS.has(s.cut as CustomizableCut));
  const centerCut: CustomizableCut = centerCandidate
    ? (centerCandidate.cut as CustomizableCut)
    : /oval/.test(txt)
      ? 'oval'
      : /cushion/.test(txt)
        ? 'cushion'
        : /emerald|rect/.test(txt)
          ? 'emerald'
          : /pear|teardrop/.test(txt)
            ? 'pear'
            : 'round';

  const centerColorHex = inferGemColorHex(`${analysis?.title ?? ''} ${analysis?.summary ?? ''} ${centerCandidate?.label ?? ''}`);
  const metal = inferMetalFromAnalysis(analysis);

  // Estimate repeating motif count
  const patternCount = (analysis?.patterns ?? []).reduce((m, p) => Math.max(m, p.repeatCount), 0);
  const centerCount = (analysis?.stones ?? []).filter(s => s.role === 'center' || s.role === 'accent').length;
  let unitCount = patternCount >= 6 ? patternCount : centerCount >= 6 ? centerCount : 0;
  if (unitCount === 0) {
    unitCount = layout === 'collar_halo' ? 24 : layout === 'bangle_halo' ? 18 : 34;
  }
  unitCount = Math.max(10, Math.min(48, unitCount));

  const isNecklace = cat === 'necklace';
  const radiusXMm = isNecklace ? 68 : 31;
  const radiusYMm = isNecklace ? 74 : 26;
  const focalStoneWidthMm = layout === 'collar_halo' ? (isNecklace ? 7.2 : 5.0) : (isNecklace ? 4.2 : 3.4);

  return {
    category: cat,
    layout,
    unitCount,
    centerCut,
    centerColorHex,
    haloColorHex: '#f4fbff',
    hasHalo,
    haloStoneCount: hasHalo ? 12 : 0,
    graduated: isNecklace && layout === 'collar_halo',
    radiusXMm,
    radiusYMm,
    focalStoneWidthMm,
    metalColorHex: metal.hex,
    metalName: metal.name,
    prongCount: analysis?.ring.prongCount === 6 ? 6 : 4,
    settingStyle: analysis?.ring.settingType === 'bezel' ? 'bezel' : 'prong',
  };
}

/**
 * Build a complete, symmetric millimeter 3D Repeating-Unit Jewelry Assembly
 * (Collar/Halo Necklace, Tennis Necklace/Bracelet, or Halo Bangle)
 * with separated Metal & Gemstone groups, linking jump-rings, rear clasp,
 * and photorealistic MIT GLSL multi-bounce diamond/gemstone optics.
 */
export function buildRepeatingJewelry3D(
  dna: RepeatingJewelryDNA,
  options?: { diamondEnv?: THREE.DataTexture },
): {
  root: THREE.Group;
  metalGroup: THREE.Group;
  gemGroup: THREE.Group;
  placedStonesMm: RepeatingStonePlacementMm[];
  totalStoneCount: number;
  dispose: () => void;
} {
  const ownsEnv = !options?.diamondEnv;
  const diamondEnv = options?.diamondEnv ?? createStudioDiamondEnvTexture();

  const root = new THREE.Group();
  root.name = `Modular_${dna.category}_${dna.layout}`;
  const metalGroup = new THREE.Group();
  metalGroup.name = 'Modular_Metal_Assembly';
  const gemGroup = new THREE.Group();
  gemGroup.name = 'Modular_Gemstones';
  root.add(metalGroup, gemGroup);

  const metalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(dna.metalColorHex),
    metalness: 1.0,
    roughness: 0.09,
    envMapIntensity: 2.3,
  });

  const n = Math.max(8, Math.min(54, Math.round(dna.unitCount)));
  const perimApprox = Math.PI * (dna.radiusXMm + dna.radiusYMm);
  const slotPitch = perimApprox / n;
  const maxUnitOuter = slotPitch * (dna.hasHalo ? 0.90 : 0.88);
  const baseCenterW = Math.min(dna.focalStoneWidthMm, dna.hasHalo ? maxUnitOuter * 0.56 : maxUnitOuter * 0.82);

  let totalStoneCount = 0;
  const placedStonesMm: RepeatingStonePlacementMm[] = [];
  const unitPositions: THREE.Vector3[] = [];
  const upVec = new THREE.Vector3(0, 1, 0);
  const frontNormal = new THREE.Vector3(0, 0, 1);

  for (let i = 0; i < n; i++) {
    // Angle starts at bottom-center (-PI/2 = front focal drop of necklace) and sweeps smoothly 360°
    const t = i / n;
    const angle = -Math.PI / 2 + t * Math.PI * 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Subtle necklace V-drape at the bottom focal drop (-PI/2)
    const focalWeight = Math.max(0, -sinA); // 1.0 at bottom-center, 0 at top-back clasp
    const gradScale = dna.graduated ? 0.64 + 0.36 * Math.pow(focalWeight, 1.35) : 1.0;

    const px = cosA * dna.radiusXMm;
    const py = sinA * dna.radiusYMm - (dna.category === 'necklace' ? Math.pow(focalWeight, 2) * 6.0 : 0);
    const pz = 0;
    const pos = new THREE.Vector3(px, py, pz);
    unitPositions.push(pos);

    // Add box clasp + safety latch at top-center (+PI/2) on both necklaces and bracelets
    const isClaspSlot =
      (dna.category === 'necklace' || dna.category === 'bracelet') &&
      Math.abs(angle - Math.PI / 2) < (Math.PI / n) * 0.9;
    if (isClaspSlot) {
      const claspW = Math.max(4.5, slotPitch * 0.72);
      const claspH = Math.max(2.6, baseCenterW * 0.62);
      const claspD = Math.max(2.2, baseCenterW * 0.45);
      const claspGeo = new THREE.BoxGeometry(claspW, claspH, claspD);
      const claspMesh = new THREE.Mesh(claspGeo, metalMat);
      claspMesh.position.copy(pos);
      claspMesh.name = 'Box_Clasp';
      metalGroup.add(claspMesh);

      const latch = new THREE.Mesh(new THREE.TorusGeometry(claspH * 0.36, 0.35, 8, 14), metalMat);
      latch.position.set(pos.x, pos.y + claspH * 0.45, pos.z);
      latch.name = 'Box_Clasp_Safety_Latch';
      metalGroup.add(latch);
      continue;
    }

    const unitW = baseCenterW * gradScale;
    const unitGroup = new THREE.Group();
    unitGroup.name = `Motif_${String(i + 1).padStart(2, '0')}`;

    const head = buildAdaptiveHeadGroup({
      cut: dna.centerCut,
      settingStyle: dna.settingStyle,
      prongCount: dna.prongCount,
      size: unitW,
      stoneColor: dna.centerColorHex,
      metalColor: dna.metalColorHex,
      diamondEnvTexture: diamondEnv,
    });
    head.traverse(o => {
      if (o instanceof THREE.Mesh && o.parent?.name === 'Adaptive setting metal') {
        o.material = metalMat;
      }
    });
    unitGroup.add(head);
    totalStoneCount += 1;

    if (dna.hasHalo && dna.haloStoneCount >= 6) {
      const halo = buildContouredHaloGroup({
        centerCut: dna.centerCut,
        centerWidth: unitW,
        haloStoneCut: 'round',
        haloStoneCount: dna.haloStoneCount,
        metalMaterial: metalMat,
        stoneColor: dna.haloColorHex,
        diamondEnv,
      });
      unitGroup.add(halo);
      totalStoneCount += dna.haloStoneCount;
    }

    // Orient unit so its +Y crown faces +Z (frontal display) and its length aligns radially outward from the neck center
    unitGroup.position.copy(pos);
    const radialOut = new THREE.Vector3(cosA, sinA, 0).normalize();
    const tangent = new THREE.Vector3(-sinA, cosA, 0).normalize();
    // Local basis: X = tangent along necklace, Y = frontNormal (+Z), Z = radialOut (pointing outward from neck)
    const rotMat = new THREE.Matrix4().makeBasis(tangent, frontNormal, radialOut);
    unitGroup.quaternion.setFromRotationMatrix(rotMat);

    // Split metal vs gemstone children into separate top-level groups for clean CAD export
    unitGroup.updateMatrixWorld(true);
    let unitHaloIdx = 0;
    unitGroup.traverse(obj => {
      if (!(obj instanceof THREE.Mesh) && !(obj instanceof THREE.InstancedMesh)) return;
      if (obj instanceof THREE.InstancedMesh) {
        const m4 = new THREE.Matrix4();
        for (let idx = 0; idx < obj.count; idx++) {
          obj.getMatrixAt(idx, m4);
          const geo = obj.geometry.clone();
          geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(obj.matrixWorld, m4));
          const m = new THREE.Mesh(geo, metalMat);
          m.name = `${unitGroup.name}_HaloBead_${idx + 1}`;
          metalGroup.add(m);
        }
        return;
      }
      const isGem =
        obj.material instanceof THREE.ShaderMaterial ||
        /diamond|gem|stone|halo_stone/i.test(obj.name) ||
        Boolean(obj.userData?.exportMaterial);
      const clonedGeo = obj.geometry.clone();
      obj.updateMatrixWorld(true);
      clonedGeo.applyMatrix4(obj.matrixWorld);
      const mesh = new THREE.Mesh(clonedGeo, obj.material);
      mesh.name = `${unitGroup.name}_${obj.name}`;
      if (obj.userData?.exportMaterial) {
        mesh.userData = { ...obj.userData };
      }
      if (isGem) {
        gemGroup.add(mesh);
        const wPos = new THREE.Vector3();
        const wQuat = new THREE.Quaternion();
        const wScale = new THREE.Vector3();
        obj.matrixWorld.decompose(wPos, wQuat, wScale);
        const isHalo = obj.userData?.stoneRole === 'halo';
        const id = isHalo
          ? `M${String(i + 1).padStart(2, '0')}_H${String(++unitHaloIdx).padStart(2, '0')}`
          : `M${String(i + 1).padStart(2, '0')}_C`;
        const wMm = isHalo ? Math.max(0.9, unitW * 0.21) : unitW;
        const lMm = isHalo ? wMm : unitW * cutAspectRatio(dna.centerCut);
        const dMm = wMm * 0.62;
        const nVec = new THREE.Vector3(0, 1, 0).applyQuaternion(wQuat).normalize();
        placedStonesMm.push({
          id,
          role: isHalo ? 'halo' : 'center',
          cut: isHalo ? 'round' : dna.centerCut,
          position: [wPos.x, wPos.y, wPos.z],
          normal: [nVec.x, nVec.y, nVec.z],
          width: wMm,
          length: lMm,
          depth: dMm,
          color: isHalo ? dna.haloColorHex : dna.centerColorHex,
          rotationQuaternion: [wQuat.x, wQuat.y, wQuat.z, wQuat.w],
        });
      } else {
        metalGroup.add(mesh);
      }
    });
    // Dispose temporary geometries from unitGroup
    unitGroup.traverse(obj => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
  }

  // Add articulated metal connector jump-rings/links between every adjacent cluster pair
  const linkRadius = Math.max(0.7, baseCenterW * 0.16);
  const linkTube = Math.max(0.35, baseCenterW * 0.065);
  const linkGeo = new THREE.TorusGeometry(linkRadius, linkTube, 8, 16);
  for (let i = 0; i < unitPositions.length; i++) {
    const a = unitPositions[i]!;
    const b = unitPositions[(i + 1) % unitPositions.length]!;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dir = b.clone().sub(a).normalize();
    const linkMesh = new THREE.Mesh(linkGeo.clone(), metalMat);
    linkMesh.position.set(mid.x, mid.y, -baseCenterW * 0.12);
    linkMesh.quaternion.setFromUnitVectors(upVec, dir);
    linkMesh.name = `Connector_Link_${String(i + 1).padStart(2, '0')}`;
    metalGroup.add(linkMesh);
  }
  linkGeo.dispose();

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

  return { root, metalGroup, gemGroup, placedStonesMm, totalStoneCount, dispose };
}
