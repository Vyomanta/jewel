'use client';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { gemstoneTriangles } from '../assembly';
import type { PlacedStone3D } from './stone-placement';
import type { VerifiedLayout } from './verified-assembly';
import { bindDiamondTracerRenderHook, createDiamondTracerMaterial } from '../shaders/diamond-tracer';

export type AuditScene = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; model: THREE.Group; metal: THREE.Group; diamonds: THREE.Group; adaptiveHead: THREE.Group; diamondEnv: THREE.DataTexture; material: THREE.MeshStandardMaterial };

export function captureContactSheet(e: AuditScene, category: string): Blob {
  const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=1200;
  const ctx=canvas.getContext('2d')!;
  const size=e.renderer.getSize(new THREE.Vector2()),ratio=e.renderer.getPixelRatio();
  const hidden: THREE.Object3D[]=[];
  e.scene.traverse(o=>{if(o.visible&&(o.name.startsWith('Selection ')||o.name==='Matched pair clone')){o.visible=false;hidden.push(o);}});
  const box=new THREE.Box3().setFromObject(e.model),center=box.getCenter(new THREE.Vector3()),extent=box.getSize(new THREE.Vector3()).length();
  const focal=new THREE.Box3();
  e.model.traverse(o=>{if(o instanceof THREE.Mesh&&o.visible&&(o.userData.stoneRole==='center'||/Adaptive center gemstone/.test(o.name)))focal.expandByObject(o);});
  const views: [string,number,number,number,number][]=[['Hero',1,.7,1.5,1], [category==='ring'?'Crown':'Front',0,category==='ring'?1.8:0,category==='ring'?.04:1.8,1], ['Side',1.8,.15,.03,1], ['Setting close-up',.6,.8,1.2,.65]];
  try {
    e.renderer.setPixelRatio(1);e.renderer.setSize(600,600,false);
    views.forEach(([label,x,y,z,zoom],i)=>{
      const camera=new THREE.PerspectiveCamera(35,1,.001,100);
      const direction=new THREE.Vector3(x,y,z).normalize();
      const macro=label==='Setting close-up'&&!focal.isEmpty();
      const target=macro?focal.getCenter(new THREE.Vector3()):center;
      const distance=macro?Math.max(extent*.18,focal.getSize(new THREE.Vector3()).length())*2.3:Math.max(.1,extent)*1.9*zoom;
      camera.position.copy(target).addScaledVector(direction,distance);
      camera.lookAt(target);camera.updateProjectionMatrix();
      e.renderer.render(e.scene,camera);
      const dx=(i%2)*600,dy=Math.floor(i/2)*600;
      ctx.drawImage(e.renderer.domElement,dx,dy,600,600);
      ctx.fillStyle='#fff';ctx.font='18px Arial';ctx.fillText(label,dx+14,dy+28);
    });
  } finally {hidden.forEach(o=>o.visible=true);e.renderer.setPixelRatio(ratio);e.renderer.setSize(size.x,size.y,false);}
  const raw=atob(canvas.toDataURL('image/jpeg',.9).split(',')[1]!);
  return new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:'image/jpeg'});
}

/** Bake node and instance transforms, preserving the exact current metal in assembly coordinates. */
export async function captureAssembly(e: AuditScene, base: PlacedStone3D[], identity: Pick<VerifiedLayout,'jobId'|'analysisRevision'|'intent'|'metalHex'>) {
  e.model.updateMatrixWorld(true);
  const inverse=e.model.matrixWorld.clone().invert();
  const metal=new THREE.Group();
  metal.userData={source:'verified assembly snapshot; may include explicit procedural customization',jobId:identity.jobId,analysisRevision:identity.analysisRevision,manufacturingReady:false};
  const stones: PlacedStone3D[]=[];
  const used=new Set<string>();
  e.model.traverse(o=>{
    if(!(o instanceof THREE.Mesh)||!o.geometry?.attributes.position||!o.visible)return;
    let parent:THREE.Object3D|null=o.parent;while(parent&&parent!==e.model){if(!parent.visible)return;parent=parent.parent;}
    if(o.name.startsWith('Selection '))return;
    const gem=Boolean(o.userData.stoneId||o.userData.exportMaterial);
    const matrix=inverse.clone().multiply(o.matrixWorld);
    if(gem){
      let id=String(o.userData.stoneId??'');
      let original=base.find(s=>s.id===id);
      if(!original){
        const role=/center/i.test(o.name)?'center':'halo';
        original=base.find(s=>s.role===role&&!used.has(s.id));id=original?.id??id;
      }
      if(!id)return;
      used.add(id);
      const cut=(o.userData.cut??original?.cut??'round') as PlacedStone3D['cut'];
      const originalGeometry=new THREE.BufferGeometry();originalGeometry.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles(cut),3));originalGeometry.computeBoundingBox();o.geometry.computeBoundingBox();
      const expected=originalGeometry.boundingBox!.getSize(new THREE.Vector3()),actual=o.geometry.boundingBox!.getSize(new THREE.Vector3());originalGeometry.dispose();
      const position=new THREE.Vector3(),quaternion=new THREE.Quaternion(),scale=new THREE.Vector3();matrix.decompose(position,quaternion,scale);
      const normal=new THREE.Vector3(0,1,0).applyQuaternion(quaternion);
      stones.push({id,role:(o.userData.stoneRole??original?.role??'accent'),cut,position:position.toArray(),normal:normal.toArray(),rotationQuaternion:quaternion.toArray(),width:actual.x/Math.max(expected.x,1e-6)*Math.abs(scale.x),length:actual.z/Math.max(expected.z,1e-6)*Math.abs(scale.z),depth:actual.y/Math.max(expected.y,1e-6)*Math.abs(scale.y),color:o.userData.auditColor??original?.color??'#f4fbff',surfaceSnapped:false,placementBasis:original?.placementBasis??'observed'});
      return;
    }
    const append=(transform:THREE.Matrix4)=>{
      const geometry=o.geometry.clone();geometry.applyMatrix4(transform);
      const material=(Array.isArray(o.material)?o.material[0]!:o.material).clone();
      const m=new THREE.Mesh(geometry,material);m.name=o.name;metal.add(m);
    };
    if(o instanceof THREE.InstancedMesh){const instance=new THREE.Matrix4();for(let i=0;i<o.count;i++){o.getMatrixAt(i,instance);append(matrix.clone().multiply(instance));}}
    else append(matrix);
  });
  const output=await new GLTFExporter().parseAsync(metal,{binary:true});
  if(!(output instanceof ArrayBuffer))throw new Error('Could not capture metal snapshot');
  const layout:VerifiedLayout={version:2,...identity,stones};
  return {layout,metal:new Blob([output],{type:'model/gltf-binary'})};
}

export function applySceneRepair(e: AuditScene, stones: PlacedStone3D[], metalHex: string) {
  const remove:THREE.Object3D[]=[];
  e.model.traverse(o=>{if(o instanceof THREE.Mesh&&(o.userData.stoneId||o.userData.exportMaterial))remove.push(o);});
  remove.forEach(o=>o.removeFromParent());
  for(const p of stones){
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles(p.cut),3));geo.scale(p.width,p.depth,p.length);geo.computeVertexNormals();
    const mat=createDiamondTracerMaterial(geo,e.diamondEnv,{color:p.color});
    const mesh=new THREE.Mesh(geo,mat);mesh.position.fromArray(p.position);
    if(p.rotationQuaternion)mesh.quaternion.fromArray(p.rotationQuaternion);
    else {mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),new THREE.Vector3(...p.normal).normalize());if(p.yawRad)mesh.rotateY(p.yawRad);}
    mesh.userData={stoneId:p.id,stoneRole:p.role,cut:p.cut,auditColor:p.color,exportMaterial:new THREE.MeshPhysicalMaterial({color:p.color,transmission:.65,roughness:.06,ior:2.417})};
    bindDiamondTracerRenderHook(mesh,mat);e.diamonds.add(mesh);
  }
  e.material.color.set(metalHex);
  e.metal.traverse(o=>{if(o instanceof THREE.Mesh){o.material=e.material;}});
}
