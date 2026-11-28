'use client';
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import type {LabSession,ProxyParams} from './lab-schema';
import {proxyParams} from './lab-schema';
import {cutProfile} from './cut-profile';

export function buildProxy(p:ProxyParams){
  const group=new THREE.Group();group.name='Inferred metal proxy';
  const material=new THREE.MeshStandardMaterial({color:0xb9bdc2,metalness:0.55,roughness:0.38});
  const add=(geometry:THREE.BufferGeometry,name:string,position?:THREE.Vector3)=>{const mesh=new THREE.Mesh(geometry,material);mesh.name=name;if(position)mesh.position.copy(position);group.add(mesh);return mesh;};
  const band=new THREE.TorusGeometry(p.innerDiameter/2+p.bandThickness/2,p.bandThickness/2,16,144);
  band.rotateX(Math.PI/2);band.scale(1,p.bandWidth/p.bandThickness,1);add(band,'Shank');
  const headZ=p.innerDiameter/2+p.bandThickness-0.3;
  const mounts=p.mounts??[{id:'center',cut:'round' as const,width:p.stoneDiameter,length:p.stoneDiameter,x:0,z:0}];
  for(const mount of mounts){
    const points=cutProfile(mount.cut),rx=mount.width/2+.3,ry=mount.length/2+.3,z=headZ+mount.z;
    const outline=(extra:number)=>points.map(([x,y])=>new THREE.Vector2(x*(rx+extra),y*(ry+extra)));
    const shape=new THREE.Shape(outline(.25));const hole=new THREE.Path(outline(-.2).reverse());shape.holes.push(hole);
    add(new THREE.ExtrudeGeometry(shape,{depth:p.setting==='bezel'?1.7:.45,bevelEnabled:false}),`${mount.id} ${mount.cut} mounting rail`,new THREE.Vector3(mount.x,0,z));
    const bandRadius=p.innerDiameter/2+p.bandThickness/2;
    if(mount.x!==0&&Math.abs(mount.x)<bandRadius){
      const foot=Math.sqrt(bandRadius**2-mount.x**2);
      const support=new THREE.LineCurve3(new THREE.Vector3(mount.x,0,foot),new THREE.Vector3(mount.x,0,z+.2));
      add(new THREE.TubeGeometry(support,1,.3,8,false),`${mount.id} inferred shoulder support`);
    }
    if(p.setting==='bezel')continue;
    for(let i=0;i<p.prongs;i++){
      const [x,y]=points[Math.floor((i+.5)*points.length/p.prongs)%points.length]!;
      const point=(scale:number,h:number)=>new THREE.Vector3(mount.x+x*rx*scale,y*ry*scale,z+h);
      const curve=new THREE.CatmullRomCurve3([point(.5,-.8),point(1,.3),point(1,1.7),point(.94,2)]);
      add(new THREE.TubeGeometry(curve,16,.22,8,false),`${mount.id} prong ${i+1}`);
    }
  }
  group.userData={geometrySource:'inferred procedural template with cut-specific center and shoulder allowances',dimensionsAreAssumed:true,units:'mm',mountIds:mounts.map(m=>m.id),omittedStoneIds:p.omittedStoneIds??[],placement:'template; not recovered 3D positions'};
  return {group,material};
}

const toBase64=(buffer:ArrayBuffer)=>{const bytes=new Uint8Array(buffer);let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
export async function renderProxy(session:LabSession){
  const params=proxyParams(session),{group,material}=buildProxy(params);
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(512,512);renderer.setPixelRatio(1);renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.setClearColor(0x000000,0);
  const scene=new THREE.Scene();scene.add(group,new THREE.HemisphereLight(0xffffff,0x6a655e,2));
  const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(15,20,25);scene.add(light);
  const env=new THREE.PMREMGenerator(renderer),room=new RoomEnvironment();const texture=env.fromScene(room).texture;scene.environment=texture;
  group.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(group),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  const half=Math.max(size.x,size.y,size.z)*0.6;
  const camera=new THREE.OrthographicCamera(-half,half,half,-half,0.1,200);
  const directions:{name:'front'|'side'|'top'|'rear'|'wireframe';v:[number,number,number]}[]=[{name:'front',v:[0,1,0]},{name:'side',v:[1,0,0]},{name:'top',v:[0,0,1]},{name:'rear',v:[0,-1,0]},{name:'wireframe',v:[1,1,0.85]}];
  try{
    const images=directions.map(({name,v})=>{
      material.wireframe=name==='wireframe';material.color.set(name==='wireframe'?0x3e7465:0xb9bdc2);
      camera.position.copy(new THREE.Vector3(...v).normalize().multiplyScalar(65).add(center));if(name==='top')camera.up.set(0,1,0);else camera.up.set(0,0,1);camera.lookAt(center);camera.updateMatrixWorld();camera.updateProjectionMatrix();renderer.render(scene,camera);
      return {name,data:renderer.domElement.toDataURL('image/png'),camera:{world:camera.matrixWorld.toArray(),projection:camera.projectionMatrix.toArray()}};
    });
    material.wireframe=false;material.color.set(0xb9bdc2);
    const exportGroup=group.clone();exportGroup.scale.setScalar(0.001);exportGroup.userData={...group.userData,units:'meters',sourceDimensions:'assumed template millimeters converted to meters'};
    const glb=await new GLTFExporter().parseAsync(exportGroup,{binary:true});
    if(!(glb instanceof ArrayBuffer))throw new Error('Proxy export did not return a GLB.');
    return {revision:session.analysisRevision,params,images,proxy:toBase64(glb)};
  }finally{group.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});material.dispose();texture.dispose();room.dispose();env.dispose();renderer.dispose();renderer.forceContextLoss();}
}
