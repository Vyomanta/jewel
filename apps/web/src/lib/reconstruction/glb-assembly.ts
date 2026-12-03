import * as THREE from 'three';
import {gemstoneTriangles} from '../assembly';
import type {PlacedStone3D} from './stone-placement';

/** Append accepted gemstones without re-encoding the metal's PBR textures. Coordinates match its verified snapshot. */
export function appendGemstonesToGlb(source:Uint8Array,stones:PlacedStone3D[]):Uint8Array{
  const view=new DataView(source.buffer,source.byteOffset,source.byteLength);
  const jsonLength=view.getUint32(12,true);
  const gltf=JSON.parse(new TextDecoder().decode(source.subarray(20,20+jsonLength)));
  const binOffset=20+jsonLength;
  const originalBin=source.subarray(binOffset+8,binOffset+8+view.getUint32(binOffset,true));
  const chunks:Uint8Array[]=[originalBin];let length=originalBin.byteLength;
  gltf.meshes??=[];gltf.nodes??=[];gltf.materials??=[];gltf.accessors??=[];gltf.bufferViews??=[];gltf.scenes??=[{nodes:[]}];gltf.scene??=0;
  const scene=gltf.scenes[gltf.scene];scene.nodes??=[];
  for(const p of stones){
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles(p.cut),3));
    geometry.scale(p.width,p.depth,p.length);
    const quat=p.rotationQuaternion?new THREE.Quaternion(...p.rotationQuaternion):new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),new THREE.Vector3(...p.normal).normalize());
    if(!p.rotationQuaternion&&p.yawRad)quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),p.yawRad));
    geometry.applyQuaternion(quat);geometry.translate(...p.position);geometry.computeVertexNormals();geometry.computeBoundingBox();
    const accessors:number[]=[];
    for(const name of ['position','normal']){
      const attr=geometry.getAttribute(name);const bytes=new Uint8Array(attr.array.buffer,attr.array.byteOffset,attr.array.byteLength);
      const bv=gltf.bufferViews.length;gltf.bufferViews.push({buffer:0,byteOffset:length,byteLength:bytes.length,target:34962});chunks.push(bytes);length+=bytes.length;
      accessors.push(gltf.accessors.length);gltf.accessors.push({bufferView:bv,componentType:5126,count:attr.count,type:'VEC3',...(name==='position'?{min:geometry.boundingBox!.min.toArray(),max:geometry.boundingBox!.max.toArray()}: {})});
    }
    const color=new THREE.Color(p.color);const material=gltf.materials.length;
    gltf.materials.push({name:`Gem ${p.id}`,pbrMetallicRoughness:{baseColorFactor:[color.r,color.g,color.b,1],metallicFactor:0,roughnessFactor:.06},doubleSided:false});
    const mesh=gltf.meshes.length;gltf.meshes.push({name:p.id,primitives:[{attributes:{POSITION:accessors[0],NORMAL:accessors[1]},material}]});
    scene.nodes.push(gltf.nodes.length);gltf.nodes.push({mesh,name:`Gemstone ${p.id}`,extras:{stoneId:p.id,cut:p.cut,placementBasis:p.placementBasis}});geometry.dispose();
  }
  gltf.buffers=[{byteLength:length}];gltf.asset.extras={...gltf.asset.extras,assembly:'verified snapshot; relative preview coordinates; millimeter CAD supplied separately'};
  const rawJson=new TextEncoder().encode(JSON.stringify(gltf));const paddedJson=Math.ceil(rawJson.length/4)*4,paddedBin=Math.ceil(length/4)*4;
  const output=new Uint8Array(12+8+paddedJson+8+paddedBin);const header=new DataView(output.buffer);
  header.setUint32(0,0x46546c67,true);header.setUint32(4,2,true);header.setUint32(8,output.length,true);header.setUint32(12,paddedJson,true);header.setUint32(16,0x4e4f534a,true);
  output.fill(32,20,20+paddedJson);output.set(rawJson,20);header.setUint32(20+paddedJson,paddedBin,true);header.setUint32(24+paddedJson,0x004e4942,true);
  let offset=28+paddedJson;for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.length;}
  return output;
}
