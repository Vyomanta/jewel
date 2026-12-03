import {beforeEach,describe,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import * as THREE from 'three';
import {AnalysisSchema,type Job,type LabSession} from './lab-schema';
import type {GateRecord} from './pipeline';

const state=vi.hoisted(()=>({job:{} as Job,session:{} as LabSession,files:new Map<string,Buffer>(),saved:[] as Job[],auditFails:false}));
vi.mock('./store',()=>({
  getJob:async()=>structuredClone(state.job),getSession:async()=>structuredClone(state.session),
  hash:(b:Buffer|string)=>createHash('sha256').update(b).digest('hex'),
  readSessionFile:async(_id:string,name:string)=>{const b=state.files.get(name);if(!b)throw new Error('Missing fixture '+name);return b;},
  writeSessionFile:async(_id:string,name:string,b:Buffer|string)=>state.files.set(name,Buffer.from(b)),
  saveJob:async(j:Job)=>{state.saved.push(structuredClone(j));state.job=structuredClone(j);},
  assetUrl:(id:string,name:string)=>`/api/assets/${id}/${name}`,
  writeStoreFile:async()=>{},readStoreFile:async()=>Buffer.from(''),listStoreFiles:async()=>[],
}));
vi.mock('./vision/assembly-audit',()=>({auditAssembledRender:async()=>{
  if(state.auditFails)throw new Error('Verifier unavailable');
  return {totalScore:10,reachedTarget:true,pass:true,defects:[],repairDirectives:null,summary:'Mock critic deliberately approves; geometry must veto.'};
}}));
vi.mock('./reconstruction/cad-exporter',()=>({
  parseGlbToThreeGroup:()=>{const group=new THREE.Group();group.add(new THREE.Mesh(new THREE.BoxGeometry(1,.2,1)));return group;},
  exportVendorCadPackage:vi.fn(),
}));
import {POST as exportCad} from '../app/api/jobs/[id]/cad-export/route';
import {POST as auditAssembly} from '../app/api/jobs/[id]/audit/route';
import {exportVendorCadPackage} from './reconstruction/cad-exporter';

const jobId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const gate=(stage:GateRecord['stage'],inputHash:string):GateRecord=>({stage,status:'passed',inputHash,attempt:1,maxAttempts:3,score:10,defects:[],checkedAt:'2026-12-03'});
const context={params:Promise.resolve({id:jobId})};
beforeEach(async()=>{
  vi.clearAllMocks();state.files.clear();state.saved=[];state.auditFails=false;
  const analysis=AnalysisSchema.parse({category:'earring',title:'Stud',summary:'One round diamond stud',quality:{suitable:true,reasons:[]},ring:{bandWidthMm:null,bandThicknessMm:null,profile:'',settingType:'prong',prongCount:4},stones:[{id:'G001',label:'Diamond',role:'center',cut:'round',box:[200,200,800,800],contour:[],dimensionsMm:{length:null,width:null,depth:null},confidence:.9}],parts:[],warnings:[]});
  state.session={id:sessionId,analysis,analysisRevision:'analysis-a',analysisGate:gate('analysis','analysis-a'),createdAt:'',imageUrl:'',originalUrl:'',width:100,height:100,sha256:'',referenceDiameter:null};
  state.job={id:jobId,sessionId,analysisRevision:'analysis-a',status:'completed',mode:'single',createdAt:'',maskInset:0,stones:analysis.stones,modelUrl:'/model.glb',report:{modelSha256:'mesh-a'},assemblyEditRevision:'edit-a',gates:{semimount:gate('semimount','semi-a'),metal3d:gate('metal3d','mesh-a')}};
  state.files.set('reference.png',await sharp({create:{width:100,height:100,channels:3,background:'#fff'}}).png().toBuffer());
});
async function auditRequest(stones:unknown[],editRevision='edit-a'){
  const form=new FormData();form.append('render',new Blob([state.files.get('reference.png')!]),'proof.png');
  const metal=Buffer.alloc(20);metal.write('glTF');metal.writeUInt32LE(20,8);form.append('metal',new Blob([metal]),'metal.glb');
  form.append('layout',JSON.stringify({version:2,jobId,analysisRevision:'analysis-a',metalHex:null,intent:'original design',stones}));form.append('editRevision',editRevision);
  return new Request('http://localhost/api/audit',{method:'POST',body:form});
}
describe('live route enforcement',()=>{
  it('blocks CAD when a mesh completed but the assembly was never verified',async()=>{
    const r=await exportCad(new Request('http://localhost/cad',{method:'POST',body:'{}'}),context);
    expect(r.status).toBeGreaterThanOrEqual(400);expect(exportVendorCadPackage).not.toHaveBeenCalled();
    expect((await r.json()).error).toContain('Verify and save');
  });
  it('blocks CAD when analysis approval belongs to another revision',async()=>{
    state.session.analysisGate!.inputHash='old';
    const r=await exportCad(new Request('http://localhost/cad',{method:'POST',body:'{}'}),context);
    expect(r.status).toBeGreaterThanOrEqual(400);expect(exportVendorCadPackage).not.toHaveBeenCalled();
  });
  it('vetoes a 10/10 AI verdict if a reviewed stone is missing',async()=>{
    const r=await auditAssembly(await auditRequest([]),context);const result=await r.json();
    expect(r.status).toBe(200);expect(result.pass).toBe(false);expect(result.defects).toContain('Missing gemstone G001');expect(state.job.verifiedAssemblyHash).toBeUndefined();
  });
  it('does not clear a newer approval when an obsolete audit finishes',async()=>{
    state.job.assemblyEditRevision='new-edit';state.job.verifiedAssemblyHash='new-approved-hash';
    const r=await auditAssembly(await auditRequest([]),context);
    expect(r.status).toBeGreaterThanOrEqual(400);expect(state.job.verifiedAssemblyHash).toBe('new-approved-hash');
  });
  it('does not keep a stale pass when the visual verifier is unavailable',async()=>{
    state.auditFails=true;state.job.verifiedAssemblyHash='old-pass';state.job.gates!.assembly=gate('assembly','old-pass');
    const r=await auditAssembly(await auditRequest([]),context);
    expect(r.status).toBeGreaterThanOrEqual(400);expect(state.job.verifiedAssemblyHash).toBeUndefined();expect(state.job.gates!.assembly!.status).toBe('inconclusive');
  });
});
