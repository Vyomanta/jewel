import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {MeshBVH} from 'three-mesh-bvh';
import {buildSolitaire,brilliantTriangles,designDimensions,initialSolitaire,SolitaireSchema} from './solitaire';
import type {LabSession} from './lab-schema';
const design=initialSolitaire({referenceDiameter:null} as LabSession);

describe('refined solitaire geometry',()=>{
  it('has a closed outward-facing brilliant with a flat table',()=>{
    const vertices=brilliantTriangles(),edges=new Map<string,number>();let volume=0;
    const key=(p:number[])=>p.map(v=>v.toFixed(7)).join(',');
    for(let i=0;i<vertices.length;i+=9){const a=vertices.slice(i,i+3),b=vertices.slice(i+3,i+6),c=vertices.slice(i+6,i+9);
      const cross=new THREE.Vector3(...b as [number,number,number]).sub(new THREE.Vector3(...a as [number,number,number])).cross(new THREE.Vector3(...c as [number,number,number]).sub(new THREE.Vector3(...a as [number,number,number])));
      expect(cross.length()).toBeGreaterThan(1e-8);
      volume+=new THREE.Vector3(...a as [number,number,number]).dot(new THREE.Vector3(...b as [number,number,number]).cross(new THREE.Vector3(...c as [number,number,number])))/6;
      for(const [u,v] of [[a,b],[b,c],[c,a]]){const edge=[key(u!),key(v!)].sort().join('|');edges.set(edge,(edges.get(edge)??0)+1);}
    }
    expect([...edges.values()].every(count=>count===2)).toBe(true);expect(volume).toBeGreaterThan(0);
    expect(vertices.slice(0,9).filter((_,i)=>i%3===1)).toEqual([.165,.165,.165]);
  });
  it('exports separate named metal and gemstone with no gemstone in the metal hierarchy',()=>{
    const {assembly,metal,stone}=buildSolitaire(design);expect(assembly.children).toHaveLength(2);expect(metal.name).toContain('Metal');expect(stone.name).toContain('Gemstone G001');
    expect(metal.children).toHaveLength(0);expect(assembly.userData.sourceMeshModified).toBe(false);expect(assembly.userData.physicalScaleKnown).toBe(false);
    expect(metal.geometry.attributes.position!.count).toBeGreaterThan(1000);
    expect(Array.from(metal.geometry.attributes.position!.array).every(Number.isFinite)).toBe(true);
    assembly.updateMatrixWorld(true);
    // The pavilion's sampled vertices must not cross the metal surface. Each
    // edge ray is tested against the actual Boolean result, not the source band.
    const p=stone.geometry.attributes.position!,ray=new THREE.Ray(),tree=new MeshBVH(metal.geometry);
    for(let i=0;i<p.count;i+=3){for(const [a,b] of [[i,i+1],[i+1,i+2],[i+2,i]]){
      const from=new THREE.Vector3().fromBufferAttribute(p,a!).applyMatrix4(stone.matrixWorld),to=new THREE.Vector3().fromBufferAttribute(p,b!).applyMatrix4(stone.matrixWorld),direction=to.clone().sub(from);const length=direction.length();
      ray.set(from,direction.normalize());expect(tree.raycastFirst(ray,THREE.DoubleSide,.0001,length-.0001)).toBeNull();
    }}
    const {inner,culet,clearance}=designDimensions(design);expect(culet-inner).toBeGreaterThan(0);expect(clearance).toBeGreaterThan(0);
    ray.set(new THREE.Vector3(0,0,30),new THREE.Vector3(0,0,-1));
    const boreHit=tree.raycastFirst(ray,THREE.DoubleSide);expect(boreHit).not.toBeNull();expect(boreHit!.point.z).toBeLessThan(0);
    metal.geometry.dispose();stone.geometry.dispose();
  },20000);
  it('rejects unsupported or unsafe dimensions',()=>{expect(SolitaireSchema.safeParse({...design,stoneDiameter:99}).success).toBe(false);expect(SolitaireSchema.safeParse({...design,physicalScaleKnown:true}).success).toBe(false);});
});
