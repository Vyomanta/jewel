'use client';
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {buildSolitaire,initialSolitaire,type SolitaireDesign} from '@/lib/solitaire';
import type {LabSession} from '@/lib/lab-schema';

const dispose=(group:THREE.Object3D)=>group.traverse(object=>{if(object instanceof THREE.Mesh){object.geometry.dispose();for(const m of Array.isArray(object.material)?object.material:[object.material])m.dispose();}});
function download(data:Blob,name:string){const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
function resetCamera(camera:THREE.PerspectiveCamera,controls:OrbitControls,view:SolitaireDesign['view']){
  const positions={ 'three-quarter':[23,29,40],front:[0,21,47],side:[44,20,10]};
  controls.enableDamping=false;controls.reset();camera.position.fromArray(positions[view]!);controls.target.set(0,0,1.3);controls.update();controls.saveState();controls.enableDamping=true;
}

export default function RefinedSolitaire({session,jobId}:{session:LabSession;jobId:string}){
  const mount=useRef<HTMLDivElement>(null),engine=useRef<{renderer:THREE.WebGLRenderer;scene:THREE.Scene;camera:THREE.PerspectiveCamera;controls:OrbitControls;diamondEnvironment:THREE.Texture;floor:THREE.Mesh;assembly?:THREE.Group;metal?:THREE.Mesh;stone?:THREE.Mesh} | null>(null);
  const [design,setDesign]=useState<SolitaireDesign>(()=>initialSolitaire(session)),[error,setError]=useState(''),[notice,setNotice]=useState(''),[ready,setReady]=useState(false);
  useEffect(()=>{let active=true;fetch(`/api/jobs/${jobId}/presentation`).then(async r=>{const value=await r.json();if(!r.ok)throw new Error(value.error);if(active)setDesign(value.design);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[jobId]);
  useEffect(()=>{
    const element=mount.current;if(!element)return;let frame=0,closed=false;
    let renderer:THREE.WebGLRenderer;try{renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});}catch{setError('WebGL is unavailable in this browser. The original GLB remains available in the original-result tab.');return;}renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
    renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1;
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;element.appendChild(renderer.domElement);
    const scene=new THREE.Scene();scene.background=new THREE.Color('#eeeae4');
    const camera=new THREE.PerspectiveCamera(31,1,.1,1000);camera.position.set(23,29,40);
    const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,0,1.3);controls.enableDamping=true;controls.minDistance=25;controls.maxDistance=95;controls.maxPolarAngle=Math.PI*.88;
    const studio=new THREE.Scene();studio.background=new THREE.Color('#92959b');
    const card=(size:[number,number,number],position:[number,number,number],brightness:number,color=0xffffff)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial({color:new THREE.Color(color).multiplyScalar(brightness)}));m.position.set(...position);m.lookAt(0,0,0);studio.add(m);};
    card([6,18,.1],[-9,5,8],3.2);card([3,14,.1],[9,4,4],2.5);card([14,3,.1],[0,9,-7],2.8);card([12,5,.1],[0,-7,-8],.65,0xcbd8ef);card([2,11,.1],[-3,1,-10],1.5);
    card([2.5,18,.1],[0,4,10],1,0x111318);card([3,15,.1],[-8,0,-6],1,0x252931);
    const pmrem=new THREE.PMREMGenerator(renderer),environment=pmrem.fromScene(studio,.035);scene.environment=environment.texture;scene.environmentIntensity=1.25;
    // A darker reflection surround gives the diamond readable facet contrast
    // without making the platinum band appear black.
    studio.background=new THREE.Color('#111720');const diamondEnvironment=pmrem.fromScene(studio,.005);
    const key=new THREE.DirectionalLight(0xffffff,2.4);key.position.set(-12,35,20);key.castShadow=true;key.shadow.mapSize.set(2048,2048);key.shadow.camera.left=-20;key.shadow.camera.right=20;key.shadow.camera.top=20;key.shadow.camera.bottom=-20;key.shadow.normalBias=.025;scene.add(key);
    const fill=new THREE.DirectionalLight(0xcbd9ff,.65);fill.position.set(20,8,-10);scene.add(fill,new THREE.HemisphereLight(0xffffff,0x55504a,.5));
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.ShadowMaterial({color:0x151b20,opacity:.16}));floor.rotation.x=-Math.PI/2;floor.position.y=-3.5;floor.receiveShadow=true;scene.add(floor);
    engine.current={renderer,scene,camera,controls,diamondEnvironment:diamondEnvironment.texture,floor};
    const resize=()=>{const w=element.clientWidth,h=element.clientHeight;renderer.setSize(w,h);camera.aspect=w/Math.max(1,h);camera.updateProjectionMatrix();};const observer=new ResizeObserver(resize);observer.observe(element);resize();
    const render=()=>{if(closed)return;controls.update();renderer.render(scene,camera);frame=requestAnimationFrame(render);};render();
    return()=>{closed=true;cancelAnimationFrame(frame);observer.disconnect();controls.dispose();if(engine.current?.assembly)dispose(engine.current.assembly);engine.current=null;dispose(studio);dispose(floor);environment.dispose();diamondEnvironment.dispose();pmrem.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
  },[]);
  useEffect(()=>{
    const e=engine.current;if(!e)return;setReady(false);
    try{
      const {assembly,metal,stone}=buildSolitaire(design,session.analysis?.stones[0]?.id);
      if(e.assembly){e.scene.remove(e.assembly);dispose(e.assembly);}e.assembly=assembly;e.metal=metal;e.stone=stone;
      metal.castShadow=true;metal.receiveShadow=true;stone.castShadow=false;(stone.material as THREE.MeshPhysicalMaterial).envMap=e.diamondEnvironment;e.scene.add(assembly);e.floor.position.y=new THREE.Box3().setFromObject(assembly).min.y-.04;setReady(true);
    }catch(err){setError(`The refined geometry could not be built: ${(err as Error).message}`);}
  },[design.innerDiameter,design.bandWidth,design.bandThickness,design.stoneDiameter,design.bezelThickness,session]);
  useEffect(()=>{const e=engine.current;if(!e?.metal||!e.stone||!e.assembly)return;
    const m=e.metal.material as THREE.MeshPhysicalMaterial;m.color.set(design.finish==='Yellow gold'?'#e7bd6c':design.finish==='Rose gold'?'#db9f87':'#e4e5e8');m.roughness=design.roughness;e.stone.visible=design.showStone;e.assembly.userData.design=design;
  },[design,ready]);
  useEffect(()=>{const e=engine.current;if(e)resetCamera(e.camera,e.controls,design.view);},[design.view]);
  const edit=(patch:Partial<SolitaireDesign>)=>{setDesign(d=>({...d,...patch}));setNotice('Unsaved design changes');};
  async function save(){try{const r=await fetch(`/api/jobs/${jobId}/presentation`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({analysisRevision:session.analysisRevision,design})});const data=await r.json();if(!r.ok)throw new Error(data.error);setNotice('Design saved to this reconstruction');}catch(err){setError((err as Error).message);}}
  async function exportGLB(){const e=engine.current;if(!e?.assembly)return;try{
    const object=e.assembly.clone(true);object.scale.setScalar(.001);object.userData={...object.userData,units:'meters',sourceDimensions:'assumed design millimeters; not calibrated to photograph',sourceJobId:jobId};
    // Visibility is intentional: a metal-only export excludes the independent gem.
    const glb=await new GLTFExporter().parseAsync(object,{binary:true,onlyVisible:true});if(!(glb instanceof ArrayBuffer))throw new Error('GLB export failed');download(new Blob([glb],{type:'model/gltf-binary'}),design.showStone?'refined-solitaire-assembly.glb':'refined-solitaire-metal.glb');
  }catch(err){setError((err as Error).message);}}
  function saveImage(){const e=engine.current;if(!e)return;const size=e.renderer.getSize(new THREE.Vector2()),ratio=e.renderer.getPixelRatio(),aspect=e.camera.aspect;
    e.renderer.setPixelRatio(1);e.renderer.setSize(1800,1400,false);e.camera.aspect=1800/1400;e.camera.updateProjectionMatrix();e.renderer.render(e.scene,e.camera);
    const snapshot=document.createElement('canvas');snapshot.width=1800;snapshot.height=1400;const context=snapshot.getContext('2d');context?.drawImage(e.renderer.domElement,0,0);
    e.renderer.setPixelRatio(ratio);e.renderer.setSize(size.x,size.y,false);e.camera.aspect=aspect;e.camera.updateProjectionMatrix();e.renderer.render(e.scene,e.camera);
    if(!context){setError('Image export is unavailable in this browser.');return;}
    snapshot.toBlob(blob=>{if(blob)download(blob,'refined-solitaire.png');else setError('Image export failed. Try saving again.');});
  }
  return <div className="viewer-card refined-viewer">
    <div className="refined-caption"><div><p className="eyebrow">PHOTO-GUIDED DESIGN PREVIEW</p><h3>Domed band. Open bezel. Independent diamond.</h3></div><span className="badge">Inferred proportions</span></div>
    <div ref={mount} className="viewer-canvas refined-canvas" aria-label="Refined solitaire model"/>
    <div className="refined-proof"><span>✓ Separate gemstone</span><span>✓ Hollow metal setting</span><span>✓ Smooth domed shank</span></div>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="viewer-controls"><label>Metal finish<select aria-label="Refined metal finish" value={design.finish} onChange={e=>edit({finish:e.target.value as SolitaireDesign['finish']})}>{['Platinum','Yellow gold','Rose gold'].map(v=><option key={v}>{v}</option>)}</select></label>
      <label>View<select aria-label="Refined camera view" value={design.view} onChange={e=>edit({view:e.target.value as SolitaireDesign['view']})}><option value="three-quarter">Three-quarter</option><option value="front">Front</option><option value="side">Side</option></select></label>
      <label>Polish<input aria-label="Refined roughness" type="range" min=".08" max=".4" step=".01" value={design.roughness} onChange={e=>edit({roughness:+e.target.value})}/></label>
      <label className="checkbox"><input aria-label="Show independent diamond" type="checkbox" checked={design.showStone} onChange={e=>edit({showStone:e.target.checked})}/>Show independent diamond</label>
    </div>
    <div className="button-row"><button className="primary" disabled={!ready} onClick={exportGLB}>{design.showStone?'Download assembly GLB':'Download metal-only GLB'}</button><button className="secondary" disabled={!ready} onClick={save}>Save refined design</button><button className="text-link" disabled={!ready} onClick={()=>{const e=engine.current;if(e)resetCamera(e.camera,e.controls,design.view);}}>Reset view</button><button className="text-link" disabled={!ready} onClick={saveImage}>Save image</button><span className="muted tiny" role="status">{notice}</span></div>
    <details className="refined-dimensions"><summary>Adjust design proportions</summary><p className="muted tiny">Design values use assumed millimeters. They are editable proportions, not recovered physical measurements.</p><div className="assembly-fields">
      {([['innerDiameter','Inner diameter',12,26],['bandWidth','Band width',3,7],['bandThickness','Band thickness',1.4,3],['stoneDiameter','Diamond diameter',4,8],['bezelThickness','Bezel wall',.3,.75]] as const).map(([name,label,min,max])=><label key={name}>{label}<input aria-label={`Refined ${label}`} type="number" min={min} max={max} step=".1" value={design[name]} onChange={e=>{const n=+e.target.value;if(Number.isFinite(n)&&n>=min&&n<=max)edit({[name]:n});}}/></label>)}
    </div></details>
    <p className="muted tiny">This preview rebuilds the metal procedurally from the visible design. It does not repair or replace the saved TRELLIS mesh. Hidden geometry and dimensions are inferred; the setting is not validated for manufacture.</p>
  </div>;
}
