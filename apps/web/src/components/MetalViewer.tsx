'use client';
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import DiamondEditor from './DiamondEditor';
import {gemstoneTriangles,type Assembly} from '@/lib/assembly';
import {buildAdaptiveHeadGroup,CUSTOMIZABLE_MAIN_CUTS,type CustomizableCut} from '@/lib/reconstruction/adaptive-head';
import {estimateRingFrame} from '@/lib/reconstruction/ring-frame';
import {evaluateVisionSymmetryGate,placeStonesOnRingMesh,type PlacedStone3D} from '@/lib/reconstruction/stone-placement';
import {bindDiamondTracerRenderHook,createDiamondTracerMaterial,createStudioDiamondEnvTexture} from '@/lib/shaders/diamond-tracer';
import type {LabSession} from '@/lib/lab-schema';

export default function MetalViewer({url,jobId,session}:{url:string;jobId?:string;session?:LabSession}){
  const mount=useRef<HTMLDivElement>(null),engine=useRef<{renderer:THREE.WebGLRenderer;scene:THREE.Scene;model:THREE.Group;metal:THREE.Group;diamonds:THREE.Group;adaptiveHead:THREE.Group;diamondEnv:THREE.DataTexture;material:THREE.MeshStandardMaterial;key:THREE.DirectionalLight;fill:THREE.DirectionalLight;camera:THREE.PerspectiveCamera;controls:OrbitControls}|null>(null);
  const [metal,setMetal]=useState('Original PBR'),[backdrop,setBackdrop]=useState<'black'|'white'>('black'),[exposure,setExposure]=useState(1.25),[roughness,setRoughness]=useState(.08),[lighting,setLighting]=useState('Studio'),[wire,setWire]=useState(false),[error,setError]=useState(''),[loaded,setLoaded]=useState(false);
  const [assembly,setAssembly]=useState<Assembly|null>(null),[showStones,setShowStones]=useState(true);
  const [autoPlaced,setAutoPlaced]=useState<PlacedStone3D[]>([]);
  const [centerCutOverride,setCenterCutOverride]=useState<string>('auto');
  const [centerScale,setCenterScale]=useState(1.0);
  const [centerLift,setCenterLift]=useState(0);
  const [centerOffsetX,setCenterOffsetX]=useState(0);
  const [centerOffsetZ,setCenterOffsetZ]=useState(0);
  const [centerColor,setCenterColor]=useState('#f4fbff');
  const [sideScale,setSideScale]=useState(1.0);
  const [sideLift,setSideLift]=useState(0);
  const [sideColor,setSideColor]=useState('#f4fbff');
  const [showHalo,setShowHalo]=useState(true);
  const [showPave,setShowPave]=useState(true);
  const symmetryGate=evaluateVisionSymmetryGate(session?.analysis);
  const [mirrorOccluded,setMirrorOccluded]=useState(symmetryGate.allowed);
  const [mirroredCount,setMirroredCount]=useState(0);
  const [customHeadOn,setCustomHeadOn]=useState(false);
  const [headCut,setHeadCut]=useState<CustomizableCut>('round');
  const [headSetting,setHeadSetting]=useState<'prong'|'bezel'>('prong');
  const [headProngs,setHeadProngs]=useState<4|6>(4);
  const [headMetal,setHeadMetal]=useState('#e2e4e8');
  const [headStoneColor,setHeadStoneColor]=useState('#f4fbff');
  const [headSize,setHeadSize]=useState(.24);
  const [headY,setHeadY]=useState(.42);
  const [headZ,setHeadZ]=useState(0);
  const [headRotY,setHeadRotY]=useState(0);
  useEffect(()=>{
    const element=mount.current;if(!element)return;let cancelled=false,frame=0;
    setError('');setLoaded(false);
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});}catch{setError('WebGL is unavailable. Download the GLB to inspect it in another viewer.');return;}
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;element.appendChild(renderer.domElement);
    const scene=new THREE.Scene();scene.background=new THREE.Color('#07080b');const camera=new THREE.PerspectiveCamera(36,1,.001,100);
    const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.minDistance=.05;controls.maxDistance=20;
    const environment=new THREE.PMREMGenerator(renderer),room=new RoomEnvironment(),texture=environment.fromScene(room,.04).texture;scene.environment=texture;
    const diamondEnv=createStudioDiamondEnvTexture();
    const key=new THREE.DirectionalLight(0xffffff,3.4);key.position.set(3,4,5);const fill=new THREE.DirectionalLight(0xe6f0ff,1.8);fill.position.set(-4,2,-3);const rim=new THREE.DirectionalLight(0xffffff,2.2);rim.position.set(0,3,-5);scene.add(key,fill,rim,new THREE.HemisphereLight(0xffffff,0x303038,1.1));
    const material=new THREE.MeshStandardMaterial({color:0xf2f4f7,metalness:1,roughness:.08,envMapIntensity:2.4});let model:THREE.Group|undefined;
    new GLTFLoader().load(url,gltf=>{
      if(cancelled){gltf.scene.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});return;}
      model=gltf.scene;model.traverse(o=>{if(o instanceof THREE.Mesh){if(o.material instanceof THREE.MeshStandardMaterial){o.material.roughnessMap=null;o.material.metalnessMap=null;o.material.metalness=1;o.material.roughness=.08;o.material.envMapIntensity=2.4;o.material.needsUpdate=true;}o.userData.originalMaterial=o.material;}});
      const bounds=new THREE.Box3().setFromObject(model),center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
      // Viewer framing only; the unchanged worker GLB is retained separately.
      const extent=Math.max(size.x,size.y,size.z);if(!Number.isFinite(extent)||extent<=0){setError('Generated mesh has empty bounds.');return;}
      model.position.sub(center);const normalized=new THREE.Group();normalized.add(model);normalized.scale.setScalar(1/extent);
      const rawFrame=estimateRingFrame(normalized);
      const canonical=new THREE.Group();canonical.add(normalized);canonical.applyMatrix4(rawFrame.toCanonical);canonical.updateMatrixWorld(true);
      const metalGroup=new THREE.Group();metalGroup.name='TRELLIS metal';metalGroup.add(canonical);
      const diamonds=new THREE.Group();diamonds.name='Separate editable gemstones';
      const adaptiveHead=new THREE.Group();adaptiveHead.name='Adaptive customizable center head';
      const assemblyGroup=new THREE.Group();assemblyGroup.name='Jewelry experimental assembly';assemblyGroup.add(metalGroup,diamonds,adaptiveHead);scene.add(assemblyGroup);
      if(session?.analysis&&session.analysis.stones.length>0){
        const canonFrame=estimateRingFrame(metalGroup);
        const {placed}=placeStonesOnRingMesh(metalGroup,canonFrame,session.analysis);
        setAutoPlaced(placed);
      }
      assemblyGroup.userData={physicalScaleKnown:false,units:'normalized largest raw-metal extent',rawMetalCenter:center.toArray(),rawMetalExtent:extent,registration:'auto_canonical_raycast',manufacturingReady:false};
      camera.position.set(1.05,.75,1.45);controls.target.set(0,.05,0);controls.update();
      engine.current={renderer,scene,model:assemblyGroup,metal:metalGroup,diamonds,adaptiveHead,diamondEnv,material,key,fill,camera,controls};setLoaded(true);
    },undefined,()=>setError('Could not load this generated GLB. The original file is still available to download.'));
    const resize=()=>{const w=element.clientWidth,h=element.clientHeight;renderer.setSize(w,h);camera.aspect=w/Math.max(h,1);camera.updateProjectionMatrix();};const observer=new ResizeObserver(resize);observer.observe(element);resize();
    const render=()=>{if(cancelled)return;controls.update();renderer.render(scene,camera);frame=requestAnimationFrame(render);};render();
    return()=>{cancelled=true;cancelAnimationFrame(frame);observer.disconnect();engine.current?.diamonds.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();(o.material as THREE.Material).dispose();if(o.userData.exportMaterial instanceof THREE.Material)o.userData.exportMaterial.dispose();}});engine.current?.adaptiveHead.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();(o.material as THREE.Material).dispose();if(o.userData.exportMaterial instanceof THREE.Material)o.userData.exportMaterial.dispose();}});engine.current=null;controls.dispose();model?.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});material.dispose();diamondEnv.dispose();texture.dispose();room.dispose();environment.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
  },[url]);
  useEffect(()=>{const e=engine.current;if(!e)return;e.scene.background=new THREE.Color(backdrop==='black'?'#07080b':'#f2efe9');e.material.color.set(metal==='Gold'?'#e6be6a':metal==='Rose gold'?'#dfa08d':'#f0f2f5');e.material.metalness=1;e.material.roughness=roughness;e.material.envMapIntensity=2.4;e.material.wireframe=wire;e.metal.traverse(o=>{if(o instanceof THREE.Mesh){if(metal==='Original PBR'&&o.userData.originalMaterial){o.material=o.userData.originalMaterial;if(o.material instanceof THREE.MeshStandardMaterial){o.material.metalness=1;o.material.roughness=roughness;o.material.envMapIntensity=2.4;}if('wireframe' in o.material)o.material.wireframe=wire;}else{o.material=e.material;}}});e.renderer.toneMappingExposure=exposure;e.key.intensity=lighting==='Dramatic'?5.2:lighting==='Soft'?2.0:3.4;e.fill.intensity=lighting==='Dramatic'?.6:lighting==='Soft'?2.6:1.8;},[metal,backdrop,roughness,wire,exposure,lighting,loaded]);
  useEffect(()=>{const e=engine.current;if(!e)return;
    for(const child of [...e.diamonds.children]){e.diamonds.remove(child);if(child instanceof THREE.Mesh){child.geometry.dispose();(child.material as THREE.Material).dispose();if(child.userData.exportMaterial instanceof THREE.Material)child.userData.exportMaterial.dispose();}}
    if(assembly)e.metal.rotation.set(...assembly.metalRotation.map(THREE.MathUtils.degToRad) as [number,number,number]);
    const hasManual=Boolean(assembly&&assembly.stones.some(s=>s.basis==='manual'));
    const upVec=new THREE.Vector3(0,1,0);
    if(!hasManual&&autoPlaced.length>0){
      let mirrored=0;
      for(const p of autoPlaced){
        if(!mirrorOccluded&&p.placementBasis==='inferred_3d_mirror')continue;
        if(p.role==='halo'&&!showHalo)continue;
        if((p.role==='pave'||p.role==='shoulder')&&!showPave)continue;
        if(p.placementBasis==='inferred_3d_mirror')mirrored++;
        const isCenter=p.role==='center';
        const cut=(isCenter&&centerCutOverride!=='auto'?centerCutOverride:p.cut) as Assembly['stones'][number]['cut'];
        const sc=isCenter?centerScale:sideScale;
        const col=isCenter?centerColor:sideColor;
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles(cut),3));
        geometry.scale(p.width*sc,p.depth*sc,p.length*sc);
        geometry.computeVertexNormals();
        const exportMaterial=new THREE.MeshPhysicalMaterial({color:col,metalness:0,roughness:.06,transmission:.65,ior:2.417,thickness:.025,clearcoat:1});
        const tracerMat=createDiamondTracerMaterial(geometry,e.diamondEnv,{color:col});
        const mesh=new THREE.Mesh(geometry,tracerMat);
        mesh.name=`Gemstone ${p.id} — ${cut}`;
        const normalVec=new THREE.Vector3(...p.normal).normalize();
        const lift=isCenter?centerLift:sideLift;
        mesh.position.set(
          p.position[0]+normalVec.x*lift+(isCenter?centerOffsetX:0),
          p.position[1]+normalVec.y*lift,
          p.position[2]+normalVec.z*lift+(isCenter?centerOffsetZ:0),
        );
        mesh.quaternion.setFromUnitVectors(upVec,normalVec);
        mesh.userData={stoneId:p.id,cut,placementBasis:p.placementBasis,facets:'idealized procedural approximation',physicalScaleKnown:false,exportMaterial};
        bindDiamondTracerRenderHook(mesh,tracerMat);
        e.diamonds.add(mesh);
      }
      setMirroredCount(mirrored);
      e.diamonds.visible=showStones;e.model.userData.assembly=assembly;
      return;
    }
    if(!assembly)return;
    const visibleStones=assembly.stones.filter(s=>s.visible);
    const addStoneMesh=(stone:Assembly['stones'][number],pos:[number,number,number],rot:[number,number,number],idLabel:string,basisLabel:string)=>{
      const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles(stone.cut),3));geometry.scale(stone.width,stone.depth,stone.length);geometry.computeVertexNormals();
      const exportMaterial=new THREE.MeshPhysicalMaterial({color:stone.color,metalness:0,roughness:.06,transmission:.65,ior:2.417,thickness:.025,clearcoat:1});
      const tracerMat=createDiamondTracerMaterial(geometry,e.diamondEnv,{color:stone.color});
      const mesh=new THREE.Mesh(geometry,tracerMat);mesh.name=`Gemstone ${idLabel} — ${stone.cut}`;mesh.position.fromArray(pos);mesh.rotation.set(...rot.map(THREE.MathUtils.degToRad) as [number,number,number]);mesh.userData={stoneId:idLabel,cut:stone.cut,placementBasis:basisLabel,facets:'idealized procedural approximation',physicalScaleKnown:false,exportMaterial};bindDiamondTracerRenderHook(mesh,tracerMat);e.diamonds.add(mesh);
    };
    for(const stone of visibleStones){addStoneMesh(stone,stone.position,stone.rotation,stone.id,stone.basis);}
    let mirrored=0;
    if(mirrorOccluded){
      for(const stone of visibleStones){
        if(Math.abs(stone.position[0])<=.04)continue;
        const mx=-stone.position[0],my=stone.position[1],mz=stone.position[2];
        const minClearance=Math.max(stone.width,stone.length)*1.15;
        const hasCounterpart=visibleStones.some(other=>Math.hypot(other.position[0]-mx,other.position[1]-my,other.position[2]-mz)<minClearance);
        if(hasCounterpart)continue;
        addStoneMesh(stone,[mx,my,mz],[stone.rotation[0],-stone.rotation[1],-stone.rotation[2]],`M_${stone.id}`,'inferred_3d_mirror');
        mirrored++;
      }
    }
    setMirroredCount(mirrored);
    e.diamonds.visible=showStones;e.model.userData.assembly=assembly;
  },[assembly,autoPlaced,loaded,showStones,mirrorOccluded,centerCutOverride,centerScale,centerLift,centerOffsetX,centerOffsetZ,centerColor,sideScale,sideLift,sideColor,showHalo,showPave]);
  useEffect(()=>{const e=engine.current;if(!e)return;
    for(const child of [...e.adaptiveHead.children]){e.adaptiveHead.remove(child);child.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();(o.material as THREE.Material).dispose();if(o.userData.exportMaterial instanceof THREE.Material)o.userData.exportMaterial.dispose();}});}
    e.adaptiveHead.visible=customHeadOn;
    if(!customHeadOn)return;
    const built=buildAdaptiveHeadGroup({cut:headCut,settingStyle:headSetting,prongCount:headProngs,size:headSize,stoneColor:headStoneColor,metalColor:headMetal,diamondEnvTexture:e.diamondEnv});
    built.position.set(0,headY,headZ);
    built.rotation.set(0,THREE.MathUtils.degToRad(headRotY),0);
    e.adaptiveHead.add(built);
  },[customHeadOn,headCut,headSetting,headProngs,headMetal,headStoneColor,headSize,headY,headZ,headRotY,loaded]);
  function save(data:Blob,name:string){const link=document.createElement('a'),href=URL.createObjectURL(data);link.href=href;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);}
  async function download(){const e=engine.current;if(!e)return;try{const object=e.model.clone(true);object.position.set(0,0,0);object.traverse(o=>{if(o instanceof THREE.Mesh&&o.material instanceof THREE.ShaderMaterial&&o.userData.exportMaterial instanceof THREE.Material){o.material=o.userData.exportMaterial;}});object.getObjectByName('Separate editable gemstones')!.visible=true;const exported=new THREE.Scene();exported.name='Metal and independent gemstones with studio lights';exported.userData={physicalScaleKnown:false,assembly,lightingPreset:{metal,exposure,roughness,lighting,environment:'Procedural room environment is viewer-only; preset saved separately'}};const key=e.key.clone(),fill=e.fill.clone();key.name='Studio key';fill.name='Studio fill';exported.add(object,key,fill);const glb=await new GLTFExporter().parseAsync(exported,{binary:true});if(glb instanceof ArrayBuffer)save(new Blob([glb],{type:'model/gltf-binary'}),assembly?'jewelry-assembly-preview.glb':'jewelry-metal-preview.glb');}catch{setError('Preview export failed. Use the untouched mesh download instead.');}}
  return <div className="viewer-card"><div ref={mount} className="viewer-canvas" aria-label="Interactive metal model"/>{error&&<p className="error">{error}</p>}
    <div className="viewer-controls"><label>Backdrop<select aria-label="Studio backdrop" value={backdrop} onChange={e=>setBackdrop(e.target.value as 'black'|'white')}><option value="black">Black Velvet</option><option value="white">Studio White</option></select></label><label>Material<select aria-label="Metal material" value={metal} onChange={e=>setMetal(e.target.value)}>{['Original PBR','Silver','Gold','Rose gold'].map(x=><option key={x}>{x}</option>)}</select></label><label>Lighting<select aria-label="Studio lighting" value={lighting} onChange={e=>setLighting(e.target.value)}>{['Studio','Soft','Dramatic'].map(x=><option key={x}>{x}</option>)}</select></label>
    <label>Exposure<input type="range" min="0.4" max="2.5" step=".05" value={exposure} onChange={e=>setExposure(+e.target.value)}/></label><label>Roughness<input type="range" min=".05" max=".9" step=".05" value={roughness} onChange={e=>setRoughness(+e.target.value)}/></label>
    <label className="checkbox"><input type="checkbox" checked={wire} onChange={e=>setWire(e.target.checked)}/> Wireframe</label></div>
    <div className="button-row"><button className="secondary" disabled={!loaded} onClick={()=>{const e=engine.current;if(e){e.camera.position.set(1.25,.95,1.55);e.controls.target.set(0,0,0);e.controls.update();}}}>Reset view</button><button className="primary" disabled={!loaded} onClick={download}>Download styled GLB</button><a className="text-link" href={`${url}?download=1`}>Untouched mesh</a><button className="text-link" onClick={()=>save(new Blob([JSON.stringify({metal,exposure,roughness,lighting,environment:'procedural studio; viewer lighting is not baked into the mesh'},null,2)],{type:'application/json'}),'studio-lighting.json')}>Lighting preset</button></div>
    <div className="panel" style={{marginTop:'0.75rem',padding:'0.9rem'}}>
      <p className="eyebrow" style={{marginBottom:'0.5rem'}}>LIVE RING &amp; DIAMOND CUSTOMIZER</p>
      <div className="viewer-controls" style={{padding:'0.4rem 0',borderTop:0}}>
        <label>Center Cut<select aria-label="Center diamond cut" value={centerCutOverride} onChange={e=>setCenterCutOverride(e.target.value)}><option value="auto">Detected Cut</option>{CUSTOMIZABLE_MAIN_CUTS.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
        <label>Center Size ({Math.round(centerScale*100)}%)<input type="range" min="0.7" max="1.4" step="0.02" value={centerScale} onChange={e=>setCenterScale(+e.target.value)}/></label>
        <label>Center Height ({centerLift.toFixed(3)})<input type="range" min="-0.08" max="0.08" step="0.005" value={centerLift} onChange={e=>setCenterLift(+e.target.value)}/></label>
        <label>Center Left/Right ({centerOffsetX.toFixed(3)})<input type="range" min="-0.08" max="0.08" step="0.003" value={centerOffsetX} onChange={e=>setCenterOffsetX(+e.target.value)}/></label>
        <label>Center Front/Back ({centerOffsetZ.toFixed(3)})<input type="range" min="-0.08" max="0.08" step="0.003" value={centerOffsetZ} onChange={e=>setCenterOffsetZ(+e.target.value)}/></label>
        <label>Center Color<select aria-label="Center gem color" value={centerColor} onChange={e=>setCenterColor(e.target.value)}><option value="#f4fbff">White Diamond</option><option value="#ffe66d">Canary Yellow</option><option value="#f9c6d4">Pink Diamond</option><option value="#7bc8ff">Blue Sapphire</option><option value="#4fd18b">Emerald</option><option value="#e84a68">Ruby</option></select></label>
      </div>
      <div className="viewer-controls" style={{padding:'0.4rem 0'}}>
        <label>Side / Pavé Size ({Math.round(sideScale*100)}%)<input type="range" min="0.55" max="1.6" step="0.05" value={sideScale} onChange={e=>setSideScale(+e.target.value)}/></label>
        <label>Side / Pavé Lift ({sideLift.toFixed(3)})<input type="range" min="-0.04" max="0.05" step="0.002" value={sideLift} onChange={e=>setSideLift(+e.target.value)}/></label>
        <label>Side Gem Color<select aria-label="Side gem color" value={sideColor} onChange={e=>setSideColor(e.target.value)}><option value="#f4fbff">White Diamond</option><option value="#ffe66d">Canary Yellow</option><option value="#f9c6d4">Pink Diamond</option><option value="#7bc8ff">Blue Sapphire</option><option value="#4fd18b">Emerald</option><option value="#e84a68">Ruby</option></select></label>
        <div style={{display:'flex',flexDirection:'column',gap:'4px'}}>
          <label className="checkbox"><input type="checkbox" checked={showStones} onChange={e=>setShowStones(e.target.checked)}/> Show All Diamonds</label>
          <label className="checkbox"><input type="checkbox" checked={showHalo} onChange={e=>setShowHalo(e.target.checked)}/> Hidden Halo</label>
          <label className="checkbox"><input type="checkbox" checked={showPave} onChange={e=>setShowPave(e.target.checked)}/> Pavé Shoulders</label>
        </div>
      </div>
      <label className="checkbox" style={{fontWeight:600,marginTop:'0.4rem'}}><input type="checkbox" checked={mirrorOccluded} onChange={e=>setMirrorOccluded(e.target.checked)}/> Mirror occluded symmetric stones in 3D {mirroredCount>0?`(${mirroredCount} inferred)`:''}</label>
      <p className="muted tiny" style={{margin:'0.25rem 0 0.6rem'}}>{symmetryGate.reason}</p>
      <label className="checkbox" style={{fontWeight:600}}><input type="checkbox" checked={customHeadOn} onChange={e=>setCustomHeadOn(e.target.checked)}/> Customize main diamond shape + adaptive setting head</label>
      {customHeadOn&&<div className="viewer-controls" style={{marginTop:'0.6rem'}}>
        <label>Main Cut<select aria-label="Main diamond cut" value={headCut} onChange={e=>setHeadCut(e.target.value as CustomizableCut)}>{CUSTOMIZABLE_MAIN_CUTS.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
        <label>Head Setting<select aria-label="Adaptive head setting" value={headSetting} onChange={e=>setHeadSetting(e.target.value as 'prong'|'bezel')}><option value="prong">Adaptive Prongs / V-Prong</option><option value="bezel">Contoured Bezel</option></select></label>
        {headSetting==='prong'&&<label>Prongs<select aria-label="Prong count" value={headProngs} onChange={e=>setHeadProngs(+e.target.value as 4|6)}><option value={4}>4-prong</option><option value={6}>6-prong</option></select></label>}
        <label>Head Metal<select aria-label="Head metal finish" value={headMetal} onChange={e=>setHeadMetal(e.target.value)}><option value="#e2e4e8">White gold / Platinum</option><option value="#dfb65c">Yellow gold</option><option value="#d49583">Rose gold</option></select></label>
        <label>Gem Color<input type="color" aria-label="Main gem color" value={headStoneColor} onChange={e=>setHeadStoneColor(e.target.value)}/></label>
        <label>Size ({headSize.toFixed(2)})<input type="range" min="0.1" max="0.55" step="0.01" value={headSize} onChange={e=>setHeadSize(+e.target.value)}/></label>
        <label>Height Y ({headY.toFixed(2)})<input type="range" min="-0.5" max="0.8" step="0.01" value={headY} onChange={e=>setHeadY(+e.target.value)}/></label>
        <label>Offset Z ({headZ.toFixed(2)})<input type="range" min="-0.5" max="0.5" step="0.01" value={headZ} onChange={e=>setHeadZ(+e.target.value)}/></label>
        <label>Rotate ({headRotY}°)<input type="range" min="-180" max="180" step="5" value={headRotY} onChange={e=>setHeadRotY(+e.target.value)}/></label>
      </div>}
    </div>
    {jobId&&session&&<DiamondEditor jobId={jobId} session={session} onChange={setAssembly} showStones={showStones} setShowStones={setShowStones}/>}
    <p className="muted tiny">Drag to orbit · scroll to zoom · right-drag to pan. Physical scale remains uncalibrated. Styled GLB includes enabled separate gemstones; untouched mesh preserves the original TRELLIS output.</p>
  </div>;
}
