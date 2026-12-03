import { z } from 'zod';
import * as THREE from 'three';
import { StoneCutSchema, type Analysis } from '../lab-schema';
import { checkAssemblyQuality, evaluateVisionSymmetryGate, measureMeshBilateralSymmetry, type PlacedStone3D } from './stone-placement';

const vec = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
export const PlacedStoneSchema = z.object({
  id: z.string().min(1).max(64), role: z.enum(['center','shoulder','halo','pave','accent']),
  cut: StoneCutSchema, position: vec, normal: vec,
  width: z.number().positive().max(10), length: z.number().positive().max(10), depth: z.number().positive().max(10),
  surfaceSnapped: z.boolean(), color: z.string().regex(/^#[0-9a-f]{6}$/i),
  placementBasis: z.enum(['observed','inferred_3d_mirror','inferred_pattern']), yawRad: z.number().finite().optional(),
  rotationQuaternion: z.tuple([z.number().finite(),z.number().finite(),z.number().finite(),z.number().finite()]).optional(),
});
export const VerifiedLayoutSchema = z.object({
  version: z.literal(2), jobId: z.string().uuid(), analysisRevision: z.string(),
  stones: z.array(PlacedStoneSchema).max(1200), metalHex: z.string().regex(/^#[0-9a-f]{6}$/i).nullable(),
  intent: z.string().max(4000),
});
export type VerifiedLayout = z.infer<typeof VerifiedLayoutSchema>;

/** Recompute support against the submitted actual metal, never trust a client snapped flag. */
export function validatePlacedAssembly(stones: PlacedStone3D[], analysis: Analysis, metal: THREE.Object3D) {
  metal.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const defects: string[] = [];
  const expected = new Set(analysis.stones.map(s => s.id));
  const actual = new Set(stones.map(s => s.id));
  let mirrorAllowed=false;
  if(stones.some(s=>s.placementBasis==='inferred_3d_mirror')){
    const meshes:THREE.Object3D[]=[];metal.traverse(o=>{if(o instanceof THREE.Mesh)meshes.push(o);});
    const bounds=new THREE.Box3().setFromObject(metal).getSize(new THREE.Vector3());
    mirrorAllowed=evaluateVisionSymmetryGate(analysis).allowed&&measureMeshBilateralSymmetry(meshes,Math.max(bounds.x,bounds.y,bounds.z)*.5)>=.7;
  }
  const budgets={
    halo:Math.max(analysis.stones.filter(s=>s.role==='halo').length,...(analysis.stoneZones??[]).filter(z=>['halo','hidden_halo'].includes(z.zoneType)).map(z=>z.estimatedCount),...(analysis.patterns??[]).filter(p=>p.type==='halo_ring').map(p=>p.repeatCount)),
    pave:Math.max(analysis.stones.filter(s=>s.role==='pave'||s.role==='shoulder').length,(analysis.stoneZones??[]).filter(z=>['pave_row','channel','hoop_arc','eternity','tennis_line'].includes(z.zoneType)).reduce((n,z)=>n+z.estimatedCount,0)),
  };
  if (actual.size !== stones.length) defects.push('Duplicate gemstone IDs');
  const placedCenterCount = stones.filter(s => s.role === 'center').length;
  const placedHaloCount = stones.filter(s => s.role === 'halo').length;
  const placedPaveCount = stones.filter(s => s.role === 'pave' || s.role === 'shoulder').length;
  for (const s of analysis.stones) {
    if (actual.has(s.id)) continue;
    // Allow Pass-2 duplicate center boxes when a primary center stone is placed, and allow zone-packed halo/pavé
    // arrays when the role is genuinely populated on the 3D mesh (never excuse a completely missing focal/accent stone).
    if (s.role === 'center' && placedCenterCount >= 1) continue;
    if (s.role === 'halo' && placedHaloCount >= Math.max(1, Math.min(budgets.halo, Math.ceil(budgets.halo * 0.55)))) continue;
    if ((s.role === 'pave' || s.role === 'shoulder') && placedPaveCount >= Math.max(1, Math.min(budgets.pave, Math.ceil(budgets.pave * 0.45)))) continue;
    defects.push(`Missing gemstone ${s.id}`);
  }
  const probeRing: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [0.48, 0], [-0.48, 0], [0, 0.48], [0, -0.48],
    [0.44, 0.44], [-0.44, 0.44], [0.44, -0.44], [-0.44, -0.44],
  ];
  for (const s of stones) {
    const mirrored=mirrorAllowed && s.placementBasis === 'inferred_3d_mirror' && s.id.startsWith('M_') && expected.has(s.id.slice(2));
    const haloPattern=/^(H_|PH_)\d+$/.test(s.id)&&s.role==='halo'&&stones.filter(p=>p.role==='halo'&&p.placementBasis!=='inferred_3d_mirror').length<=budgets.halo;
    const pavePattern=/^(PL_|PR_|L_|R_|BL_|ARC_)\d+$/.test(s.id)&&(s.role==='pave'||s.role==='shoulder')&&stones.filter(p=>(p.role==='pave'||p.role==='shoulder')&&p.placementBasis!=='inferred_3d_mirror').length<=budgets.pave;
    if(!expected.has(s.id)&&!mirrored){if(haloPattern||pavePattern)s.placementBasis='inferred_pattern';else defects.push(`Unexplained gemstone ${s.id}`);}
    const normal = new THREE.Vector3(...s.normal).normalize();
    const pos = new THREE.Vector3(...s.position);
    const span = Math.max(s.width,s.length,s.depth);
    const tangent = new THREE.Vector3().crossVectors(normal,Math.abs(normal.y)<.9?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0)).normalize();
    const side = new THREE.Vector3().crossVectors(normal,tangent).normalize();
    const rimScale = s.role === 'center' ? 1.12 : 1.0;
    let supported = false;
    for (const [x,y] of probeRing) {
      const origin = pos.clone().addScaledVector(tangent,x*s.width*rimScale).addScaledVector(side,y*s.length*rimScale).addScaledVector(normal,span*1.5);
      ray.set(origin,normal.clone().negate()); ray.far=span*3;
      if (ray.intersectObject(metal,true).some(h=>h.distance>=span*.55&&h.distance<=span*2.5)) {supported=true;break;}
    }
    s.surfaceSnapped=supported;
  }
  const quality=checkAssemblyQuality(stones);
  if (analysis.stones.length===0 && stones.length===0) quality.gate3Pass=true;
  if (defects.length) quality.gate3Pass=false;
  return {quality,defects};
}
