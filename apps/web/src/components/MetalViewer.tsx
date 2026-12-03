'use client';
import {useEffect,useRef,useState} from 'react';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {captureAssembly,captureContactSheet,applySceneRepair} from '@/lib/reconstruction/capture-assembly';
import type {VerifiedLayout} from '@/lib/reconstruction/verified-assembly';
import DiamondEditor from './DiamondEditor';
import {gemstoneTriangles,type Assembly} from '@/lib/assembly';
import {addFittedMeleeProngs,buildContouredHaloGroup} from '@/lib/parametric/ring-builder';
import {SIDE_STONE_CUTS,type SideStoneCut} from '@/lib/parametric/ring-dna';
import {buildAdaptiveHeadGroup,CUSTOMIZABLE_MAIN_CUTS,type CustomizableCut} from '@/lib/reconstruction/adaptive-head';
import {estimateJewelryFrame} from '@/lib/reconstruction/ring-frame';
import {evaluateVisionSymmetryGate,placeStonesOnJewelryMesh,type PlacedStone3D} from '@/lib/reconstruction/stone-placement';
import {bindDiamondTracerRenderHook,createDiamondTracerMaterial,createStudioDiamondEnvTexture} from '@/lib/shaders/diamond-tracer';
import type {LabSession} from '@/lib/lab-schema';

function inferInitialMetalPreset(session?: LabSession): string {
  const txt = `${session?.analysis?.title ?? ''} ${session?.analysis?.summary ?? ''} ${session?.fluxSemimountPrompt ?? ''}`.toLowerCase();
  if (/two[\s-]*tone|bi[\s-]*color/.test(txt)) return 'Original PBR';
  if (/rose[\s-]*gold|pink[\s-]*gold/.test(txt)) return 'Rose gold';
  if (/yellow[\s-]*gold/.test(txt)) return 'Gold';
  if (/white[\s-]*gold|platinum/.test(txt)) return 'White gold';
  return 'Original PBR';
}

const GEM_COLOR_SWATCHES = [
  { name: 'White Diamond', hex: '#f4fbff' },
  { name: 'Canary Yellow', hex: '#ffe66d' },
  { name: 'Pink Diamond', hex: '#f9c6d4' },
  { name: 'Blue Sapphire', hex: '#4f9eff' },
  { name: 'Emerald', hex: '#3bc982' },
  { name: 'Ruby', hex: '#e83d5d' },
  { name: 'Amethyst', hex: '#a86bf5' },
] as const;

function activeMetalHex(preset: string): string {
  if (preset === 'Gold') return '#e6be6a';
  if (preset === 'Rose gold') return '#dfa08d';
  return '#e8ecf0';
}

export default function MetalViewer({url,jobId,session}:{url:string;jobId?:string;session?:LabSession}){
  const mount=useRef<HTMLDivElement>(null),engine=useRef<{renderer:THREE.WebGLRenderer;scene:THREE.Scene;model:THREE.Group;metal:THREE.Group;diamonds:THREE.Group;adaptiveHead:THREE.Group;diamondEnv:THREE.DataTexture;material:THREE.MeshStandardMaterial;key:THREE.DirectionalLight;fill:THREE.DirectionalLight;camera:THREE.PerspectiveCamera;controls:OrbitControls}|null>(null);
  const [metal,setMetal]=useState(()=>inferInitialMetalPreset(session)),[backdrop,setBackdrop]=useState<'black'|'white'>('black'),[exposure,setExposure]=useState(1.25),[roughness,setRoughness]=useState(.08),[lighting,setLighting]=useState('Studio'),[wire,setWire]=useState(false),[error,setError]=useState(''),[loaded,setLoaded]=useState(false);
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
  const [sideCutOverride,setSideCutOverride]=useState<SideStoneCut|'auto'>('auto');
  const [selectedStoneIds,setSelectedStoneIds]=useState<string[]>([]);
  const [stoneColorOverrides,setStoneColorOverrides]=useState<Record<string,string>>({});
  const [showHalo,setShowHalo]=useState(true);
  const [showPave,setShowPave]=useState(true);
  const symmetryGate=evaluateVisionSymmetryGate(session?.analysis);
  const [mirrorOccluded,setMirrorOccluded]=useState(symmetryGate.allowed);
  const [mirroredCount,setMirroredCount]=useState(0);
  const [customHeadOn,setCustomHeadOn]=useState(false);
  const [headCut,setHeadCut]=useState<CustomizableCut>('round');
  const [headSetting,setHeadSetting]=useState<'prong'|'bezel'>('prong');
  const [headProngs,setHeadProngs]=useState<4|6>(4);
  const [headMetal,setHeadMetal]=useState(()=>activeMetalHex(inferInitialMetalPreset(session)));
  const [headStoneColor,setHeadStoneColor]=useState('#f4fbff');
  const [headSize,setHeadSize]=useState(.24);
  const [headY,setHeadY]=useState(.42);
  const [headZ,setHeadZ]=useState(0);
  const [headRotY,setHeadRotY]=useState(0);
  const itemCategory=session?.analysis?.category??'ring';
  const itemSubType=session?.analysis?.jewelry?.subType??'';
  const [earringPairMode,setEarringPairMode]=useState(false);
  const [savingEdits,setSavingEdits]=useState('');
  const [auditStatus,setAuditStatus]=useState('Waiting for assembly');
  const [auditApproved,setAuditApproved]=useState(false);
  const [auditNonce,setAuditNonce]=useState(0);
  const [upstreamRetryPrompt,setUpstreamRetryPrompt]=useState<string|null>(null);
  const [retryingUpstream,setRetryingUpstream]=useState(false);
  const auditGeneration=useRef(0);
  const restoredVerifiedRef=useRef(false);
  const initialAuditDoneRef=useRef(false);
  const skipEditDirtyRef=useRef(false);
  const latestIntent=useRef('');
  const userChanges=useRef<Record<string,unknown>>({});
  const pointerDownRef=useRef<{x:number;y:number}|null>(null);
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
    const load=(modelUrl:string,restored?:VerifiedLayout)=>new GLTFLoader().load(modelUrl,gltf=>{
      if(cancelled){gltf.scene.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});return;}
      model=gltf.scene;model.traverse(o=>{if(o instanceof THREE.Mesh){if(o.material instanceof THREE.MeshStandardMaterial){o.material.roughnessMap=null;o.material.metalnessMap=null;o.material.metalness=1;o.material.roughness=.08;o.material.envMapIntensity=2.4;o.material.needsUpdate=true;}o.userData.originalMaterial=o.material;if(o.geometry.index)o.userData.originalIndex=o.geometry.index.clone();}});
      const bounds=new THREE.Box3().setFromObject(model),center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
      // Viewer framing only; the unchanged worker GLB is retained separately.
      const extent=Math.max(size.x,size.y,size.z);if(!Number.isFinite(extent)||extent<=0){setError('Generated mesh has empty bounds.');return;}
      if(!restored)model.position.sub(center);const normalized=new THREE.Group();normalized.add(model);if(!restored)normalized.scale.setScalar(1/extent);
      const rawFrame=estimateJewelryFrame(normalized,itemCategory,itemSubType);
      const canonical=new THREE.Group();canonical.add(normalized);if(!restored)canonical.applyMatrix4(rawFrame.toCanonical);canonical.updateMatrixWorld(true);
      const metalGroup=new THREE.Group();metalGroup.name='TRELLIS metal';metalGroup.add(canonical);
      const diamonds=new THREE.Group();diamonds.name='Separate editable gemstones';
      const adaptiveHead=new THREE.Group();adaptiveHead.name='Adaptive customizable center head';
      const assemblyGroup=new THREE.Group();assemblyGroup.name='Jewelry experimental assembly';assemblyGroup.add(metalGroup,diamonds,adaptiveHead);scene.add(assemblyGroup);
      if(session?.analysis&&session.analysis.stones.length>0){
        const canonFrame=estimateJewelryFrame(metalGroup,itemCategory,itemSubType);
        const placed=restored?.stones??placeStonesOnJewelryMesh(metalGroup,canonFrame,session.analysis).placed;
        skipEditDirtyRef.current=true;
        if(restored){
          restoredVerifiedRef.current=true;
          initialAuditDoneRef.current=true;
          userChanges.current={savedCustomization:restored.intent};
          setMetal('Original PBR');
          setStoneColorOverrides(Object.fromEntries(placed.map(p=>[p.id,p.color])));
          setAuditApproved(true);
          setAuditStatus('Step 5 verified snapshot restored. Ready for CAD export.');
          setSavingEdits('Verified & saved');
        }else{
          restoredVerifiedRef.current=false;
          initialAuditDoneRef.current=false;
        }
        setAutoPlaced(placed);
        const detectedCenter=placed.find(p=>p.role==='center');
        if(detectedCenter?.color)setCenterColor(detectedCenter.color);
        const detectedSide=placed.find(p=>p.role!=='center'&&p.color&&p.color!=='#f4fbff');
        if(detectedSide?.color)setSideColor(detectedSide.color);
      }
      assemblyGroup.userData={physicalScaleKnown:false,units:'normalized largest raw-metal extent',rawMetalCenter:center.toArray(),rawMetalExtent:extent,registration:'auto_canonical_raycast',manufacturingReady:false};
      camera.position.set(1.05,.75,1.45);controls.target.set(0,.05,0);controls.update();
      engine.current={renderer,scene,model:assemblyGroup,metal:metalGroup,diamonds,adaptiveHead,diamondEnv,material,key,fill,camera,controls};setLoaded(true);
    },undefined,()=>setError('Could not load this generated GLB. The original file is still available to download.'));
    void (async()=>{try{const saved=jobId?await fetch(`/api/jobs/${jobId}/audit?snapshot=1`,{cache:'no-store'}).then(r=>r.json()):{};if(!cancelled)load(saved.metalUrl??url,saved.layout);}catch{if(!cancelled)load(url);}})();
    const resize=()=>{const w=element.clientWidth,h=element.clientHeight;renderer.setSize(w,h);camera.aspect=w/Math.max(h,1);camera.updateProjectionMatrix();};const observer=new ResizeObserver(resize);observer.observe(element);resize();
    const render=()=>{if(cancelled)return;controls.update();renderer.render(scene,camera);frame=requestAnimationFrame(render);};render();
    return()=>{cancelled=true;cancelAnimationFrame(frame);observer.disconnect();engine.current?.diamonds.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();(o.material as THREE.Material).dispose();if(o.userData.exportMaterial instanceof THREE.Material)o.userData.exportMaterial.dispose();}});engine.current?.adaptiveHead.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();(o.material as THREE.Material).dispose();if(o.userData.exportMaterial instanceof THREE.Material)o.userData.exportMaterial.dispose();}});engine.current=null;controls.dispose();model?.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});material.dispose();diamondEnv.dispose();texture.dispose();room.dispose();environment.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
  },[url]);
  useEffect(()=>{const e=engine.current;if(!e)return;e.scene.background=new THREE.Color(backdrop==='black'?'#07080b':'#f2efe9');e.material.color.set(metal==='Gold'?'#e6be6a':metal==='Rose gold'?'#dfa08d':'#f0f2f5');e.material.metalness=1;e.material.roughness=roughness;e.material.envMapIntensity=2.4;e.material.wireframe=wire;e.metal.traverse(o=>{if(o instanceof THREE.Mesh){if(metal==='Original PBR'&&o.userData.originalMaterial){o.material=o.userData.originalMaterial;if(o.material instanceof THREE.MeshStandardMaterial){o.material.metalness=1;o.material.roughness=roughness;o.material.envMapIntensity=2.4;}if('wireframe' in o.material)o.material.wireframe=wire;}else{o.material=e.material;}}});e.renderer.toneMappingExposure=exposure;e.key.intensity=lighting==='Dramatic'?5.2:lighting==='Soft'?2.0:3.4;e.fill.intensity=lighting==='Dramatic'?.6:lighting==='Soft'?2.6:1.8;},[metal,backdrop,roughness,wire,exposure,lighting,loaded]);
  useEffect(()=>{const e=engine.current;if(!e)return;
    for(const child of [...e.diamonds.children]){e.diamonds.remove(child);if(child instanceof THREE.Mesh){child.geometry.dispose();if(child.material!==e.material)(child.material as THREE.Material).dispose();if(child.userData.exportMaterial instanceof THREE.Material)child.userData.exportMaterial.dispose();}}
    if(assembly)e.metal.rotation.set(...assembly.metalRotation.map(THREE.MathUtils.degToRad) as [number,number,number]);
    const hasManual=Boolean(assembly&&assembly.stones.some(s=>s.basis==='manual'));
    const upVec=new THREE.Vector3(0,1,0);
    const adaptiveMorphActive=centerCutOverride!=='auto'||customHeadOn;
    const hasHaloInRing=autoPlaced.some(p=>p.role==='halo');
    if(!hasManual&&autoPlaced.length>0){
      let mirrored=0;
      const renderedMelee:Array<{role:string;pos:THREE.Vector3;normal:THREE.Vector3;width:number;length:number;depth:number}>=[];
      const sideAspect=sideCutOverride==='marquise'?1.6:sideCutOverride==='baguette'?1.5:sideCutOverride==='pear'||sideCutOverride==='oval'?1.32:1.0;
      for(const p of autoPlaced){
        if(!mirrorOccluded&&p.placementBasis==='inferred_3d_mirror')continue;
        if(p.role==='halo'&&!showHalo)continue;
        // When Center Shape morphs on a halo ring, the morphed Halo Rim + Halo Diamonds replace the old circular halo
        if(p.role==='halo'&&centerCutOverride!=='auto'&&hasHaloInRing)continue;
        if((p.role==='pave'||p.role==='shoulder')&&!showPave)continue;
        if(p.placementBasis==='inferred_3d_mirror')mirrored++;
        const isCenter=p.role==='center';
        // When Center Cut is changed (or adaptive head is on), the adaptive head replaces the center stone + prongs + basket together
        if(isCenter&&adaptiveMorphActive)continue;
        const isSide=p.role==='pave'||p.role==='shoulder';
        const cut=(isSide&&sideCutOverride!=='auto'?sideCutOverride:p.cut) as Assembly['stones'][number]['cut'];
        const sc=isCenter?centerScale:sideScale;
        const col=isCenter?centerColor:(stoneColorOverrides[p.id]??sideColor);
        const w=p.width*sc;
        const l=isSide&&sideCutOverride!=='auto'?w*sideAspect:p.length*sc;
        const d=p.depth*sc;
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles(cut),3));
        geometry.scale(w,d,l);
        geometry.computeVertexNormals();
        const exportMaterial=new THREE.MeshPhysicalMaterial({color:col,metalness:0,roughness:.06,transmission:.65,ior:2.417,thickness:.025,clearcoat:1});
        const tracerMat=createDiamondTracerMaterial(geometry,e.diamondEnv,{color:col});
        const mesh=new THREE.Mesh(geometry,tracerMat);
        mesh.name=`Gemstone ${p.id} — ${cut}`;
        const normalVec=new THREE.Vector3(...p.normal).normalize();
        const lift=isCenter?centerLift:sideLift;
        const stonePos=new THREE.Vector3(
          p.position[0]+normalVec.x*lift+(isCenter?centerOffsetX:0),
          p.position[1]+normalVec.y*lift,
          p.position[2]+normalVec.z*lift+(isCenter?centerOffsetZ:0),
        );
        mesh.position.copy(stonePos);
        if(isSide){
          const sideSign=stonePos.x<0?-1:1;
          const tangent=new THREE.Vector3(sideSign*normalVec.y,-sideSign*normalVec.x,0).normalize();
          const sideVec=new THREE.Vector3().crossVectors(normalVec,tangent).normalize();
          mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(sideVec,normalVec,tangent));
        }else{
          mesh.quaternion.setFromUnitVectors(upVec,normalVec);
          if(p.yawRad&&Number.isFinite(p.yawRad)){
            mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(normalVec,p.yawRad));
          }
        }
        mesh.userData={stoneId:p.id,stoneRole:p.role,cut,auditColor:col,placementBasis:p.placementBasis,facets:'idealized procedural approximation',physicalScaleKnown:false,exportMaterial};
        bindDiamondTracerRenderHook(mesh,tracerMat);
        e.diamonds.add(mesh);
        // Subtle selection highlight ring around clicked side diamonds
        if(!isCenter&&selectedStoneIds.includes(p.id)){
          const ringGeo=new THREE.RingGeometry(w*0.56,w*0.76,20);
          ringGeo.rotateX(-Math.PI/2);
          const ringMat=new THREE.MeshBasicMaterial({color:0x38e8ff,side:THREE.DoubleSide});
          const selRing=new THREE.Mesh(ringGeo,ringMat);
          selRing.position.copy(stonePos).addScaledVector(normalVec,d*0.42);
          selRing.quaternion.setFromUnitVectors(upVec,normalVec);
          selRing.name=`Selection ${p.id}`;
          e.diamonds.add(selRing);
        }
        if(p.role==='halo'||p.role==='pave'){
          renderedMelee.push({role:p.role,pos:stonePos,normal:normalVec,width:w,length:l,depth:d});
        }
      }
      // Generate shape-fitted micro-prongs for halo & shoulder pavé directly on the TRELLIS.2 metal surface
      if(renderedMelee.length>=2){
        const beadGeo=new THREE.SphereGeometry(1,10,8);
        const fittedBeads:Array<{pos:THREE.Vector3;sx:number;sy:number;sz:number;quat:THREE.Quaternion}>=[];
        const addGroupProngs=(group:typeof renderedMelee,cut:SideStoneCut,closedLoop:boolean)=>{
          if(group.length<2)return;
          const n=group.length;
          for(let i=0;i<n;i++){
            const cur=group[i]!;
            const next=group[(i+1)%n]!;
            const prev=group[(i-1+n)%n]!;
            const tangent=(!closedLoop&&i===n-1?cur.pos.clone().sub(prev.pos):next.pos.clone().sub(cur.pos)).normalize();
            const sideVec=new THREE.Vector3().crossVectors(cur.normal,tangent).normalize();
            addFittedMeleeProngs(cut,cur.pos,cur.normal,tangent,sideVec,cur.width,cur.length,cur.depth,fittedBeads,!closedLoop&&i===0,!closedLoop&&i===n-1);
          }
        };
        addGroupProngs(renderedMelee.filter(m=>m.role==='halo'),'round',true);
        addGroupProngs(renderedMelee.filter(m=>m.role==='pave'&&m.pos.x<0),sideCutOverride==='auto'?'round':sideCutOverride,false);
        addGroupProngs(renderedMelee.filter(m=>m.role==='pave'&&m.pos.x>=0),sideCutOverride==='auto'?'round':sideCutOverride,false);
        if(fittedBeads.length>0){
          const inst=new THREE.InstancedMesh(beadGeo,e.material,fittedBeads.length);
          inst.name='Shape-fitted micro-prong beads';
          const dummy=new THREE.Object3D();
          fittedBeads.forEach((b,idx)=>{
            dummy.position.copy(b.pos);
            dummy.quaternion.copy(b.quat);
            dummy.scale.set(b.sx,b.sy,b.sz);
            dummy.updateMatrix();
            inst.setMatrixAt(idx,dummy.matrix);
          });
          inst.instanceMatrix.needsUpdate=true;
          e.diamonds.add(inst);
        } else {
          beadGeo.dispose();
        }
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
      const mesh=new THREE.Mesh(geometry,tracerMat);mesh.name=`Gemstone ${idLabel} — ${stone.cut}`;mesh.position.fromArray(pos);mesh.rotation.set(...rot.map(THREE.MathUtils.degToRad) as [number,number,number]);mesh.userData={stoneId:idLabel,cut:stone.cut,auditColor:stone.color,placementBasis:basisLabel,facets:'idealized procedural approximation',physicalScaleKnown:false,exportMaterial};bindDiamondTracerRenderHook(mesh,tracerMat);e.diamonds.add(mesh);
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
  },[assembly,autoPlaced,loaded,showStones,mirrorOccluded,centerCutOverride,sideCutOverride,customHeadOn,centerScale,centerLift,centerOffsetX,centerOffsetZ,centerColor,sideScale,sideLift,sideColor,selectedStoneIds,stoneColorOverrides,showHalo,showPave]);
  useEffect(()=>{const e=engine.current;if(!e)return;
    for(const child of [...e.adaptiveHead.children]){e.adaptiveHead.remove(child);child.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();if(o.material!==e.material)(o.material as THREE.Material).dispose();if(o.userData.exportMaterial instanceof THREE.Material)o.userData.exportMaterial.dispose();}});}
    const autoMorph=centerCutOverride!=='auto';
    const active=autoMorph||customHeadOn;
    const centerAnchor=autoPlaced.find(p=>p.role==='center');
    const haloStones=autoPlaced.filter(p=>p.role==='halo');

    // Hybrid Surgery on TRELLIS.2 Mesh: cleanly hide ONLY the baked center head triangles along the focal stone's
    // actual 3D normal (+Y for rings, +Z for pendants/earrings/brooches), preserving the sculpted body/shank/bail!
    e.metal.updateMatrixWorld(true);
    if(autoMorph&&centerAnchor){
      const cPos=new THREE.Vector3(...centerAnchor.position);
      const cNorm=new THREE.Vector3(...centerAnchor.normal).normalize();
      const isVerticalCrown=Math.abs(cNorm.y)>=0.6;
      const haloMaxR=haloStones.reduce((m,h)=>{
        const dv=new THREE.Vector3(...h.position).sub(cPos);
        const radial=dv.clone().addScaledVector(cNorm,-dv.dot(cNorm)).length();
        return Math.max(m,radial+h.width*0.75);
      },centerAnchor.width*0.68);
      const maskR=haloMaxR*0.97;
      const cutFloorProj=-centerAnchor.depth*0.88;
      const vA=new THREE.Vector3(),vB=new THREE.Vector3(),vC=new THREE.Vector3(),vM=new THREE.Vector3(),vRel=new THREE.Vector3();
      const leftCutPts:THREE.Vector3[]=[];
      const rightCutPts:THREE.Vector3[]=[];
      e.metal.traverse(o=>{
        if(!(o instanceof THREE.Mesh)||!o.userData.originalIndex)return;
        const orig=o.userData.originalIndex as THREE.BufferAttribute;
        const pos=o.geometry.attributes.position as THREE.BufferAttribute;
        const kept:number[]=[];
        for(let i=0;i<orig.count;i+=3){
          const ia=orig.getX(i),ib=orig.getX(i+1),ic=orig.getX(i+2);
          vA.fromBufferAttribute(pos,ia).applyMatrix4(o.matrixWorld);
          vB.fromBufferAttribute(pos,ib).applyMatrix4(o.matrixWorld);
          vC.fromBufferAttribute(pos,ic).applyMatrix4(o.matrixWorld);
          vM.set((vA.x+vB.x+vC.x)/3,(vA.y+vB.y+vC.y)/3,(vA.z+vB.z+vC.z)/3);
          vRel.copy(vM).sub(cPos);
          const axial=vRel.dot(cNorm);
          const radial=vRel.clone().addScaledVector(cNorm,-axial).length();
          const inCrown=axial>cutFloorProj&&radial<maskR;
          if(!inCrown){
            kept.push(ia,ib,ic);
            if(isVerticalCrown&&axial>cutFloorProj-centerAnchor.depth*0.6&&radial>=maskR&&radial<maskR*1.25&&Math.abs(vM.z-cPos.z)<centerAnchor.width*0.55){
              if(vM.x<cPos.x)leftCutPts.push(vM.clone());
              else rightCutPts.push(vM.clone());
            }
          }
        }
        o.geometry.setIndex(kept);
      });
      // Weld slim shoulder-to-gallery metal bridges for rings
      if(isVerticalCrown){
        const weldBridge=(pts:THREE.Vector3[],xSign:-1|1)=>{
          if(pts.length<3)return;
          const avg=pts.reduce((acc,p)=>acc.add(p),new THREE.Vector3()).divideScalar(pts.length);
          let minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
          for(const p of pts){
            if(p.y<minY)minY=p.y;if(p.y>maxY)maxY=p.y;
            if(p.z<minZ)minZ=p.z;if(p.z>maxZ)maxZ=p.z;
          }
          const yHalf=Math.max(0.008,(maxY-minY)*0.5);
          const zHalf=Math.max(0.008,(maxZ-minZ)*0.5);
          const tubeR=Math.min(yHalf*0.72,zHalf*0.72,centerAnchor.width*0.105);
          const innerAnchor=new THREE.Vector3(cPos.x+xSign*centerAnchor.width*0.34,cPos.y-centerAnchor.depth*0.26,cPos.z);
          const cutCenter=new THREE.Vector3(avg.x,avg.y-yHalf*0.14,avg.z);
          const midPt=innerAnchor.clone().lerp(cutCenter,0.5);
          const bridgeCurve=new THREE.CatmullRomCurve3([innerAnchor,midPt,cutCenter]);
          const bridgeMesh=new THREE.Mesh(new THREE.TubeGeometry(bridgeCurve,14,tubeR,12,false),e.material);
          bridgeMesh.name=xSign<0?'Hybrid_Shoulder_Bridge_Left':'Hybrid_Shoulder_Bridge_Right';
          e.adaptiveHead.add(bridgeMesh);
        };
        weldBridge(leftCutPts,-1);
        weldBridge(rightCutPts,1);
      }
    }else{
      e.metal.traverse(o=>{
        if(o instanceof THREE.Mesh&&o.userData.originalIndex){
          o.geometry.setIndex((o.userData.originalIndex as THREE.BufferAttribute).clone());
        }
      });
    }

    e.adaptiveHead.visible=active&&showStones;
    if(!active)return;
    const chosenCut=(autoMorph?centerCutOverride:headCut) as CustomizableCut;
    const chosenSize=autoMorph&&centerAnchor?centerAnchor.width*centerScale:headSize;
    const chosenMetal=autoMorph?activeMetalHex(metal):headMetal;
    const chosenColor=autoMorph?centerColor:headStoneColor;
    const built=buildAdaptiveHeadGroup({cut:chosenCut,settingStyle:headSetting,prongCount:headProngs,size:chosenSize,stoneColor:chosenColor,metalColor:chosenMetal,diamondEnvTexture:e.diamondEnv});
    // Match active polished ring metal finish
    built.traverse(o=>{if(o instanceof THREE.Mesh&&o.parent?.name==='Adaptive setting metal')o.material=e.material;});
    // Also build a matching morphed Halo Rim + Halo Diamonds + Micro-Prongs if the original ring has a halo!
    if(autoMorph&&showHalo&&haloStones.length>0){
      const morphHalo=buildContouredHaloGroup({
        centerCut:chosenCut,
        centerWidth:chosenSize,
        haloStoneCut:'round',
        haloStoneCount:haloStones.length,
        metalMaterial:e.material,
        stoneColor:sideColor,
        stoneColorOverrides,
        selectedStoneIds,
        diamondEnv:e.diamondEnv,
      });
      built.add(morphHalo);
    }
    if(autoMorph&&centerAnchor){
      const nVec=new THREE.Vector3(...centerAnchor.normal).normalize();
      built.position.set(
        centerAnchor.position[0]+nVec.x*(centerLift+chosenSize*0.04)+centerOffsetX,
        centerAnchor.position[1]+nVec.y*(centerLift+chosenSize*0.04),
        centerAnchor.position[2]+nVec.z*(centerLift+chosenSize*0.04)+centerOffsetZ,
      );
      built.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),nVec);
      if(headRotY!==0)built.rotateY(THREE.MathUtils.degToRad(headRotY));
    } else {
      built.position.set(0,headY,headZ);
      built.rotation.set(0,THREE.MathUtils.degToRad(headRotY),0);
    }
    e.adaptiveHead.add(built);
  },[customHeadOn,centerCutOverride,autoPlaced,metal,centerScale,centerLift,centerOffsetX,centerOffsetZ,centerColor,sideColor,stoneColorOverrides,selectedStoneIds,showHalo,showStones,headCut,headSetting,headProngs,headMetal,headStoneColor,headSize,headY,headZ,headRotY,loaded]);
  // Matched Left+Right Pair preview for earrings/cufflinks
  useEffect(()=>{
    const e=engine.current;if(!e)return;
    const prevClone=e.scene.getObjectByName('Matched pair clone');
    if(prevClone)e.scene.remove(prevClone);
    if(earringPairMode&&loaded){
      e.model.position.x=-0.55;
      const clone=e.model.clone(true);
      clone.name='Matched pair clone';
      clone.position.x=0.55;
      clone.scale.x=-1;
      e.scene.add(clone);
    }else{
      e.model.position.x=0;
    }
  },[earringPairMode,loaded,metal,centerCutOverride,sideCutOverride,centerScale,sideScale,centerColor,sideColor,showStones,showHalo,showPave]);
  async function persistLiveEdits(){
    setUpstreamRetryPrompt(null);
    setAuditNonce(n=>n+1);
  }

  async function confirmUpstreamRetry(){
    if(!jobId||!session?.id||!upstreamRetryPrompt||retryingUpstream)return;
    setRetryingUpstream(true);
    try{
      setAuditStatus('Re-queuing improved semi-mount and 3D reconstruction on Colab…');
      const retry=await fetch(`/api/jobs/${jobId}/retry`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({feedback:upstreamRetryPrompt})});
      const next=await retry.json();
      if(!retry.ok)throw new Error(next.error??'Upstream recovery stopped');
      window.location.assign(`/?session=${session.id}&job=${next.id}`);
    }catch(error){
      setAuditStatus(`Upstream retry failed: ${(error as Error).message}`);
      setRetryingUpstream(false);
    }
  }

  // Mark pending edits cleanly when the user adjusts customizer controls (without wiping verification or freezing on every slider tick)
  useEffect(()=>{
    if(!loaded||!initialAuditDoneRef.current)return;
    if(skipEditDirtyRef.current){skipEditDirtyRef.current=false;return;}
    setAuditApproved(false);
    setSavingEdits('Verify & Save for CAD');
    setAuditStatus('Customizer edited — click "Verify & Save for CAD" when finished adjusting.');
  },[metal,centerCutOverride,sideCutOverride,customHeadOn,centerScale,centerLift,centerOffsetX,centerOffsetZ,centerColor,sideScale,sideLift,sideColor,stoneColorOverrides,showHalo,showPave,showStones,mirrorOccluded,headCut,headSetting,headProngs,headSize,headY,headZ,headRotY,headStoneColor,headMetal,assembly]);

  // Run Step 5 automatic verification ONCE on unverified initial load, and on-demand whenever the user clicks "Verify & Save for CAD"
  useEffect(()=>{
    if(!loaded||!jobId||!session?.analysisRevision||!engine.current)return;
    if(auditNonce===0&&(restoredVerifiedRef.current||initialAuditDoneRef.current))return;
    initialAuditDoneRef.current=true;
    const generation=++auditGeneration.current;
    const editRevision=crypto.randomUUID();
    setUpstreamRetryPrompt(null);
    setAuditApproved(false);setAuditStatus('Step 5: checking current assembly…');
    const intent=Object.keys(userChanges.current).length?JSON.stringify(userChanges.current):'No user-requested design changes: match the original photograph exactly.';
    latestIntent.current=intent;
    const invalidation=fetch(`/api/jobs/${jobId}/audit`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({editRevision})});
    const timer=setTimeout(()=>{void (async()=>{
      try{
        const invalid=await invalidation;if(!invalid.ok)throw new Error('Could not invalidate the previous verification');
        if(generation!==auditGeneration.current)return;
        let baseline:VerifiedLayout|undefined;
        let workingPlaced=autoPlaced;
        for(let round=0;round<=3;round++){
          if(generation!==auditGeneration.current||!engine.current)return;
          setAuditStatus(`Step 5: visual + geometry check ${round+1}/4…`);
          const e=engine.current;
          const shot=captureContactSheet(e,itemCategory);
          const snap=await captureAssembly(e,workingPlaced,{jobId,analysisRevision:session.analysisRevision!,metalHex:metal==='Original PBR'?null:activeMetalHex(metal),intent});
          baseline??=snap.layout;
          const raw=new Uint8Array(await snap.metal.arrayBuffer());
          const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
          for(let off=0;off<raw.length;off+=1_800_000){
            if(generation!==auditGeneration.current)return;
            const chunk=raw.subarray(off,off+1_800_000);let binary='';
            for(let i=0;i<chunk.length;i+=32768)binary+=String.fromCharCode(...chunk.subarray(i,i+32768));
            const upload=await fetch(`/api/jobs/${jobId}/audit`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({editRevision,snapshotHash:digest,offset:off,data:btoa(binary)})});
            if(!upload.ok)throw new Error((await upload.json()).error??'Snapshot upload failed');
          }
          const form=new FormData();form.append('render',shot,'assembly.jpg');form.append('layout',JSON.stringify(snap.layout));form.append('baseline',JSON.stringify(baseline));form.append('metalSha256',digest);form.append('editRevision',editRevision);form.append('round',String(round));
          const response=await fetch(`/api/jobs/${jobId}/audit`,{method:'POST',body:form});
          const verdict=await response.json();
          if(generation!==auditGeneration.current)return;
          if(!response.ok)throw new Error(verdict.error??'Assembly verification unavailable');
          window.dispatchEvent(new Event('jewel-pipeline-updated'));
          if(verdict.pass||verdict.reachedTarget){
            // Persist any auto-repaired placements back into React state so subsequent clicks never revert them
            if(workingPlaced!==autoPlaced){skipEditDirtyRef.current=true;setAutoPlaced(workingPlaced);}
            setAuditApproved(true);
            setAuditStatus(`Step 5 passed (${verdict.totalScore}/10). Exact assembly saved for CAD.`);
            setSavingEdits('Verified & saved');
            return;
          }
          if(verdict.repairDirectives?.route==='gate1_semimount_retry'){
            const msg=verdict.repairDirectives.refinedFluxPrompt??(verdict.defects??[]).join('; ')??'Underlying metal geometry needs regeneration.';
            setUpstreamRetryPrompt(msg);
            setAuditStatus(`Step 5 detected an upstream metal defect (${verdict.totalScore}/10): ${(verdict.defects??[]).join('; ')||verdict.summary}`);
            setSavingEdits('Metal rebuild suggested');
            return;
          }
          if(round===3||!verdict.repairedPlacement){
            if(workingPlaced!==autoPlaced){skipEditDirtyRef.current=true;setAutoPlaced(workingPlaced);}
            setAuditStatus(`Step 5 needs adjustment (${verdict.totalScore}/10): ${(verdict.defects??[]).join('; ')||verdict.summary}`);
            setSavingEdits('Verify & Save for CAD');
            return;
          }
          setAuditStatus(`Step 5: applying bounded correction ${round+1}/3…`);
          workingPlaced=verdict.repairedPlacement.placed;
          applySceneRepair(e,workingPlaced,verdict.repairedPlacement.metalHex);
        }
      }catch(error){if(generation===auditGeneration.current){setAuditStatus(`Verification stopped: ${(error as Error).message}`);setSavingEdits('Retry Verification');}}
    })();},600);
    return()=>{clearTimeout(timer);auditGeneration.current++;};
  },[loaded,jobId,session?.analysisRevision,auditNonce]);
  function save(data:Blob,name:string){const link=document.createElement('a'),href=URL.createObjectURL(data);link.href=href;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);}
  async function download(){const e=engine.current;if(!e)return;try{const object=e.model.clone(true);object.position.set(0,0,0);object.traverse(o=>{if(o instanceof THREE.Mesh&&o.material instanceof THREE.ShaderMaterial&&o.userData.exportMaterial instanceof THREE.Material){o.material=o.userData.exportMaterial;}});object.getObjectByName('Separate editable gemstones')!.visible=true;const exported=new THREE.Scene();exported.name='Metal and independent gemstones with studio lights';exported.userData={physicalScaleKnown:false,assembly,lightingPreset:{metal,exposure,roughness,lighting,environment:'Procedural room environment is viewer-only; preset saved separately'}};const key=e.key.clone(),fill=e.fill.clone();key.name='Studio key';fill.name='Studio fill';exported.add(object,key,fill);const glb=await new GLTFExporter().parseAsync(exported,{binary:true});if(glb instanceof ArrayBuffer)save(new Blob([glb],{type:'model/gltf-binary'}),assembly?'jewelry-assembly-preview.glb':'jewelry-metal-preview.glb');}catch{setError('Preview export failed. Use the untouched mesh download instead.');}}
  function handleCanvasPointerDown(ev: React.PointerEvent<HTMLDivElement>) {
    pointerDownRef.current = { x: ev.clientX, y: ev.clientY };
  }
  function handleCanvasPointerUp(ev: React.PointerEvent<HTMLDivElement>) {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!start || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 5) return;
    const e = engine.current;
    const el = mount.current;
    if (!e || !el) return;
    const rect = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, e.camera);
    const selectable: THREE.Object3D[] = [];
    e.diamonds.traverse(c => { if (c instanceof THREE.Mesh && c.userData?.stoneId && c.userData?.stoneRole !== 'center') selectable.push(c); });
    e.adaptiveHead.traverse(c => { if (c instanceof THREE.Mesh && c.userData?.stoneId && c.userData?.stoneRole !== 'center') selectable.push(c); });
    const hits = rc.intersectObjects(selectable, false);
    if (hits.length === 0) {
      if (!ev.shiftKey) setSelectedStoneIds([]);
      return;
    }
    const id = String(hits[0]!.object.userData.stoneId);
    setSelectedStoneIds(prev => {
      if (ev.shiftKey) return prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      return prev.length === 1 && prev[0] === id ? [] : [id];
    });
  }
  function applyColorToSelection(hex: string) {
    if (selectedStoneIds.length === 0) return;
    setStoneColorOverrides(prev => {
      const next = { ...prev };
      for (const id of selectedStoneIds) next[id] = hex;
      return next;
    });
  }
  const sideRoleStones = autoPlaced.filter(p => p.role === 'halo' || p.role === 'pave' || p.role === 'shoulder');
  const selectedLabels = selectedStoneIds
    .map(id => {
      const st = autoPlaced.find(p => p.id === id);
      return st ? `${st.role === 'halo' ? 'Halo' : 'Side Pavé'} ${id}` : id;
    })
    .slice(0, 3);
  return <div className="viewer-card" onChangeCapture={event=>{const input=event.target as HTMLInputElement;const label=input.getAttribute('aria-label')??input.closest('label')?.textContent??input.name??'control';userChanges.current[label]=input.type==='checkbox'?input.checked:input.value;}}><p role="status" aria-live="polite" className={auditApproved?'notice':'muted'}>{auditStatus}</p>
    {upstreamRetryPrompt&&<div className="panel" style={{marginBottom:'0.5rem',padding:'0.6rem 0.9rem',display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:'0.5rem'}}>
      <span className="tiny">Upstream metal geometry defect detected. Confirm before starting a new Colab GPU run:</span>
      <div style={{display:'flex',gap:'0.4rem'}}>
        <button type="button" className="primary" style={{fontSize:'0.78rem',padding:'0.3rem 0.7rem'}} disabled={retryingUpstream} onClick={confirmUpstreamRetry}>{retryingUpstream?'Queuing…':'Rebuild Semi-Mount & 3D on Colab'}</button>
        <button type="button" className="secondary" style={{fontSize:'0.78rem',padding:'0.3rem 0.7rem'}} onClick={()=>setUpstreamRetryPrompt(null)}>Keep Editing Here</button>
      </div>
    </div>}
    <div ref={mount} className="viewer-canvas" aria-label="Interactive metal model" onPointerDown={handleCanvasPointerDown} onPointerUp={handleCanvasPointerUp} style={{cursor:'pointer'}}/>{error&&<p className="error">{error}</p>}
    {sideRoleStones.length>0&&<div className="panel" style={{marginTop:'0.5rem',padding:'0.65rem 0.9rem',display:'flex',flexWrap:'wrap',alignItems:'center',gap:'0.55rem',justifyContent:'space-between'}}>
      <div style={{fontSize:'0.82rem'}}>
        {selectedStoneIds.length>0
          ? <><strong>Selected ({selectedStoneIds.length}):</strong> {selectedLabels.join(', ')}{selectedStoneIds.length>3?` +${selectedStoneIds.length-3} more`:''} — pick color (shape locked):</>
          : <span className="muted">Click any halo or side pavé diamond in 3D to change its color (Shift+click for multiple)</span>}
      </div>
      <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'0.35rem'}}>
        {selectedStoneIds.length>0&&GEM_COLOR_SWATCHES.map(sw=>(
          <button key={sw.hex} type="button" title={sw.name} onClick={()=>applyColorToSelection(sw.hex)} style={{width:22,height:22,borderRadius:'50%',background:sw.hex,border:'1.5px solid #888',cursor:'pointer',padding:0}}/>
        ))}
        {selectedStoneIds.length>0&&<input type="color" aria-label="Custom selected side diamond color" value={stoneColorOverrides[selectedStoneIds[0]!]??sideColor} onChange={e=>applyColorToSelection(e.target.value)} style={{width:26,height:24,padding:0,border:'none',cursor:'pointer'}}/>}
        <button type="button" className="secondary" style={{fontSize:'0.75rem',padding:'0.25rem 0.5rem'}} onClick={()=>setSelectedStoneIds(autoPlaced.filter(p=>p.role==='pave'||p.role==='shoulder').map(p=>p.id))}>Select All Side Pavé</button>
        <button type="button" className="secondary" style={{fontSize:'0.75rem',padding:'0.25rem 0.5rem'}} onClick={()=>setSelectedStoneIds(autoPlaced.filter(p=>p.role==='halo').map(p=>p.id))}>Select All Halo</button>
        {selectedStoneIds.length>0&&<button type="button" className="secondary" style={{fontSize:'0.75rem',padding:'0.25rem 0.5rem'}} onClick={()=>setSelectedStoneIds([])}>Clear</button>}
        {Object.keys(stoneColorOverrides).length>0&&<button type="button" className="secondary" style={{fontSize:'0.75rem',padding:'0.25rem 0.5rem'}} onClick={()=>setStoneColorOverrides({})}>Reset Colors</button>}
      </div>
    </div>}
    <div className="viewer-controls"><label>Backdrop<select aria-label="Studio backdrop" value={backdrop} onChange={e=>setBackdrop(e.target.value as 'black'|'white')}><option value="black">Black Velvet</option><option value="white">Studio White</option></select></label><label>Material<select aria-label="Metal material" value={metal} onChange={e=>setMetal(e.target.value)}>{['Original PBR','Silver','Gold','Rose gold'].map(x=><option key={x}>{x}</option>)}</select></label><label>Lighting<select aria-label="Studio lighting" value={lighting} onChange={e=>setLighting(e.target.value)}>{['Studio','Soft','Dramatic'].map(x=><option key={x}>{x}</option>)}</select></label>
    <label>Exposure<input type="range" min="0.4" max="2.5" step=".05" value={exposure} onChange={e=>setExposure(+e.target.value)}/></label><label>Roughness<input type="range" min=".05" max=".9" step=".05" value={roughness} onChange={e=>setRoughness(+e.target.value)}/></label>
    <label className="checkbox"><input type="checkbox" checked={wire} onChange={e=>setWire(e.target.checked)}/> Wireframe</label></div>
    <div className="button-row"><button className="secondary" disabled={!loaded} onClick={()=>{const e=engine.current;if(e){e.camera.position.set(1.25,.95,1.55);e.controls.target.set(0,0,0);e.controls.update();}}}>Reset view</button><button className="primary" disabled={!loaded||!auditApproved} onClick={download}>Download styled GLB</button><a className="text-link" href={`${url}?download=1`}>Untouched mesh</a><button className="text-link" onClick={()=>save(new Blob([JSON.stringify({metal,exposure,roughness,lighting,environment:'procedural studio; viewer lighting is not baked into the mesh'},null,2)],{type:'application/json'}),'studio-lighting.json')}>Lighting preset</button></div>
    <div className="panel" style={{marginTop:'0.75rem',padding:'0.9rem'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:'0.5rem',marginBottom:'0.5rem'}}>
        <p className="eyebrow" style={{margin:0}}>LIVE {itemCategory.toUpperCase()} &amp; GEMSTONE CUSTOMIZER</p>
        <div style={{display:'flex',gap:'0.5rem',alignItems:'center'}}>
          {(itemCategory==='earring'||itemCategory==='cufflink')&&<label className="checkbox" style={{fontSize:'0.82rem'}}><input type="checkbox" checked={earringPairMode} onChange={e=>setEarringPairMode(e.target.checked)}/> Preview Matched Pair</label>}
          {jobId&&autoPlaced.length>0&&<button type="button" className="secondary" style={{fontSize:'0.78rem',padding:'0.25rem 0.65rem'}} onClick={persistLiveEdits}>{savingEdits||'Save Edits for CAD Export'}</button>}
        </div>
      </div>
      <div className="viewer-controls" style={{padding:'0.4rem 0',borderTop:0}}>
        <label>Center Shape + Head<select aria-label="Center diamond cut" value={centerCutOverride} onChange={e=>setCenterCutOverride(e.target.value)}><option value="auto">Detected Original</option>{CUSTOMIZABLE_MAIN_CUTS.map(c=><option key={c} value={c}>{c} (auto-morph prongs &amp; basket)</option>)}</select></label>
        {centerCutOverride!=='auto'&&<label>Head Setting<select aria-label="Center head setting style" value={headSetting} onChange={e=>setHeadSetting(e.target.value as 'prong'|'bezel')}><option value="prong">Adaptive Prongs / V-Prong</option><option value="bezel">Contoured Bezel</option></select></label>}
        {centerCutOverride!=='auto'&&headSetting==='prong'&&<label>Prongs<select aria-label="Center prong count" value={headProngs} onChange={e=>setHeadProngs(+e.target.value as 4|6)}><option value={4}>4-prong</option><option value={6}>6-prong</option></select></label>}
        {centerCutOverride!=='auto'&&<label>Rotate ({headRotY}°)<input type="range" min="-180" max="180" step="5" value={headRotY} onChange={e=>setHeadRotY(+e.target.value)}/></label>}
        <label>Center Size ({Math.round(centerScale*100)}%)<input type="range" min="0.7" max="1.4" step="0.02" value={centerScale} onChange={e=>setCenterScale(+e.target.value)}/></label>
        <label>Center Height ({centerLift.toFixed(3)})<input type="range" min="-0.08" max="0.08" step="0.005" value={centerLift} onChange={e=>setCenterLift(+e.target.value)}/></label>
        <label>Center Left/Right ({centerOffsetX.toFixed(3)})<input type="range" min="-0.08" max="0.08" step="0.003" value={centerOffsetX} onChange={e=>setCenterOffsetX(+e.target.value)}/></label>
        <label>Center Front/Back ({centerOffsetZ.toFixed(3)})<input type="range" min="-0.08" max="0.08" step="0.003" value={centerOffsetZ} onChange={e=>setCenterOffsetZ(+e.target.value)}/></label>
        <label>Center Color<select aria-label="Center gem color" value={centerColor} onChange={e=>setCenterColor(e.target.value)}><option value="#f4fbff">White Diamond</option><option value="#ffe66d">Canary Yellow</option><option value="#f9c6d4">Pink Diamond</option><option value="#7bc8ff">Blue Sapphire</option><option value="#4fd18b">Emerald</option><option value="#e84a68">Ruby</option></select></label>
      </div>
      <div className="viewer-controls" style={{padding:'0.4rem 0'}}>
        <label>Side Diamond Shape (Auto-Fits Prongs)<select aria-label="Side diamond shape" value={sideCutOverride} onChange={e=>setSideCutOverride(e.target.value as SideStoneCut)}><option value="auto">Detected Original</option>{SIDE_STONE_CUTS.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
        <label>Side / Pavé Size ({Math.round(sideScale*100)}%)<input type="range" min="0.55" max="1.6" step="0.05" value={sideScale} onChange={e=>setSideScale(+e.target.value)}/></label>
        <label>Side / Pavé Lift ({sideLift.toFixed(3)})<input type="range" min="-0.04" max="0.05" step="0.002" value={sideLift} onChange={e=>setSideLift(+e.target.value)}/></label>
        <label>Side Gem Color<select aria-label="Side gem color" value={sideColor} onChange={e=>setSideColor(e.target.value)}><option value="#f4fbff">White Diamond</option><option value="#ffe66d">Canary Yellow</option><option value="#f9c6d4">Pink Diamond</option><option value="#7bc8ff">Blue Sapphire</option><option value="#4fd18b">Emerald</option><option value="#e84a68">Ruby</option></select></label>
        <div style={{display:'flex',flexDirection:'column',gap:'4px'}}>
          <label className="checkbox"><input type="checkbox" checked={showStones} onChange={e=>setShowStones(e.target.checked)}/> Show All Gemstones</label>
          <label className="checkbox"><input type="checkbox" checked={showHalo} onChange={e=>setShowHalo(e.target.checked)}/> Halo Stones</label>
          <label className="checkbox"><input type="checkbox" checked={showPave} onChange={e=>setShowPave(e.target.checked)}/> Pavé / Bail / Accent</label>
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
