import {randomBytes, createHash} from 'node:crypto';
import sharp from 'sharp';
import {beforeEach, expect, it, vi} from 'vitest';
import type {Job, LabSession} from '../lab-schema';

const state = vi.hoisted(() => ({
  job: {} as Job, session: {} as LabSession, files: new Map<string, Buffer>(), critic: vi.fn(), inspect:vi.fn(), maskCritic: vi.fn(),
}));
vi.mock('./flux-verify', () => ({verifySemimountImage:state.critic}));
vi.mock('./stage-verify', async importOriginal => ({...await importOriginal<typeof import('./stage-verify')>(), verifyPixelMask: state.maskCritic}));
vi.mock('./residual-regions', async importOriginal=>({...await importOriginal<typeof import('./residual-regions')>(),inspectRegions:state.inspect}));
vi.mock('../store', () => ({
  bridgeToken:async ()=>'test', getJob:async ()=>structuredClone(state.job), getSession:async ()=>state.session,
  jobs:async ()=>[structuredClone(state.job)], publicJob:(j:Job)=>({...j,leaseId:undefined}), locked:async (f:()=>Promise<unknown>)=>f(),
  saveJob:async (job:Job)=>{state.job=structuredClone(job);},
  saveSession:async (session:LabSession)=>{state.session=structuredClone(session);},
  hash:(b:Buffer)=>createHash('sha256').update(b).digest('hex'),
  readSessionFile:async (_:string, name:string)=>state.files.get(name),
  hasSessionFile:async (_:string, name:string)=>state.files.has(name),
  writeSessionFile:async (_:string, name:string, data:Buffer|string)=>state.files.set(name,Buffer.from(data)),
  readStoreFile:async (key:string)=>state.files.get(key),
  writeStoreFile:async (key:string,data:Buffer|string)=>state.files.set(key,Buffer.from(data)),
  deleteStoreFile:async (key:string)=>state.files.delete(key),
  assetUrl:(id:string,name:string)=>`/api/assets/${id}/${name}`,
}));
import {POST as bridge} from '../../app/api/colab/route';
import {POST as retry} from '../../app/api/jobs/[id]/retry/route';
import {readFrame} from './residual-regions';

const id='d4000b07-1f62-4436-97ba-09516eeebe12', sessionId='224387b6-eccc-41b8-9ecf-e8454e52ab81';
const leaseId='33333333-3333-4333-8333-333333333333';
const png=()=>sharp({create:{width:16,height:16,channels:3,background:'#eee'}}).png().toBuffer();
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
function post(action:string, fields:Record<string,unknown>) {
  return bridge(new Request('http://localhost/api/colab',{method:'POST',headers:{'x-jewel-token':'test'},
    body:JSON.stringify({action,jobId:id,leaseId,workerProtocol:2,...fields})}));
}
beforeEach(async ()=>{
  state.files.clear();state.critic.mockReset();
  state.job={id,sessionId,leaseId,mode:'single',status:'processing',analysisRevision:'rev',generateOpenSourceSemimount:true} as Job;
  state.session={id:sessionId,analysisRevision:'rev',analysisGate:{status:'passed',inputHash:'rev'}} as LabSession;
  state.files.set('reference.png',await png());
});
it('saves the candidate on provider outage and rechecks those bytes without consuming another image attempt',async ()=>{
  const image=await png(), fields={processed:image.toString('base64'),sha256:digest(image),generationAttempt:2,prompt:'Preserve the rose-gold halo.'};
  state.critic.mockRejectedValueOnce(Object.assign(new Error('high demand'),{status:503}))
    .mockResolvedValueOnce({pass:false,totalScore:4,defects:['Diamonds still visible'],refinedFluxPrompt:'Remove remaining diamonds'});
  const failed=await post('verify_semimount',fields);
  expect(failed.status).toBe(503);expect(await failed.json()).toMatchObject({retryable:true});
  expect(state.job.gates?.semimount).toMatchObject({status:'inconclusive',score:null,attempt:1});
  expect(state.files.get(`semimount-proof-${id}-1.png`)).toEqual(image);
  const replay=await post('verify_semimount',{sha256:fields.sha256,imageBytes:image.length,generationAttempt:2,prompt:fields.prompt});
  expect(await replay.json()).toMatchObject({verdict:{pass:false,totalScore:4}});
  expect(state.job.gates?.semimount).toMatchObject({status:'failed',attempt:1});
  expect(state.files.has(`accepted-semimount-${id}.png`)).toBe(false);
  expect((await post('verify_semimount',fields)).status).toBe(200);
  expect(state.critic).toHaveBeenCalledTimes(2);
});
it('accepts full-resolution evidence beyond the former base64 limit and rejects a changed checksum',async ()=>{
  const raw=randomBytes(1024*1024*3);
  const image=await sharp(raw,{raw:{width:1024,height:1024,channels:3}}).png().toBuffer();
  expect(image.toString('base64').length).toBeGreaterThan(3_000_000);
  const sha256=digest(image);
  for(let offset=0;offset<image.length;offset+=1_800_000){
    const chunk=await post('semimount_chunk',{sha256,offset,data:image.subarray(offset,offset+1_800_000).toString('base64')});
    expect(chunk.status).toBe(200);
  }
  state.critic.mockResolvedValue({pass:true,totalScore:10,defects:[]});
  const v=await post('verify_semimount',{sha256,imageBytes:image.length});
  expect(v.status).toBe(200);expect(digest(state.files.get(`accepted-semimount-${id}.png`)!)).toBe(sha256);
  expect((await post('verify_semimount',{sha256,processed:(await png()).toString('base64')})).status).toBe(400);
  expect(state.critic).toHaveBeenCalledTimes(1);
});
it('requeues the interrupted legacy job at image two under a new lease, preserving its first rejection',async ()=>{
  state.job.status='failed';state.job.error='RuntimeError: Step 3 verification unavailable; 3D generation blocked: HTTP Error 400: Bad Request';
  state.job.gates={semimount:{stage:'semimount',attempt:1,maxAttempts:3,status:'failed',score:4,defects:['Visible diamonds'],inputHash:'old',checkedAt:'time'}};
  const r=await retry(new Request('http://localhost/retry',{method:'POST',body:JSON.stringify({stage:'semimount'})}),{params:Promise.resolve({id})});
  expect(r.status, await r.text()).toBe(202);expect(state.job).toMatchObject({id,status:'queued',resumeSemimountAttempt:2});
  expect(state.job.leaseId).toBeUndefined();expect(state.job.gates.semimount?.score).toBe(4);
  expect(await (await post('claim',{})).json()).toMatchObject({job:null});
  expect(await (await post('claim',{semimountRecoveryVersion:1})).json()).toMatchObject({job:null});
  expect(await (await post('claim',{semimountRecoveryVersion:2})).json()).toMatchObject({job:null});
  expect(await (await post('claim',{semimountRecoveryVersion:3})).json()).toMatchObject({job:{id,resumeSemimountAttempt:2}});
});
it.each(['intact','missing','changed'])('uses the selected metal file even after another upload: %s',async condition=>{
  const selected=await png(), sha256=digest(selected);
  state.job={...state.job,status:'queued',useSemimount:true,generateOpenSourceSemimount:false,semimountInputHash:sha256};
  state.files.set('semimount.png',Buffer.from('a later upload'));
  if(condition!=='missing')state.files.set(`semimount-${sha256.slice(0,16)}.png`,condition==='intact'?selected:Buffer.from('changed'));
  const result=await (await post('claim',{})).json();
  if(condition==='intact'){
    expect(result.job).toMatchObject({original:selected.toString('base64'),isSemimount:true,primaryCropBox:null});
  }else{
    expect(result.job).toBeNull();
    expect(state.job.status).toBe('failed');
  }
});
it('returns pending for a duplicate request while the critic is still checking the same hash',async ()=>{
  const image=await png(), sha256=digest(image);
  state.job.gates={semimount:{stage:'semimount',attempt:2,maxAttempts:3,status:'checking',score:null,defects:[],inputHash:sha256,checkedAt:new Date().toISOString()}};
  const r=await post('verify_semimount',{sha256,imageBytes:image.length});
  expect(r.status).toBe(202);expect(await r.json()).toMatchObject({pending:true});expect(state.critic).not.toHaveBeenCalled();
});

it.each(['global rejection','macro rejection','pass'])('keeps metal pixels intact and enforces both repair checks: %s',async outcome=>{
  const width=256,rgb=Buffer.alloc(width*width*3);
  for(let p=0;p<width*width;p++){
    const x=p%width,y=Math.floor(p/width);
    let col=[190,100,55];
    if(y>=48&&y<60&&((x>=32&&x<44)||(x>=80&&x<92))){
      const v=x<44?(x===32||x===43||y===48||y===59?157:250):(x*y%3?162:244);
      col=[v,v,v];
    }
    for(let k=0;k<3;k++)rgb[p*3+k]=col[k]!;
  }
  const image=await sharp(rgb,{raw:{width,height:width,channels:3}}).png().toBuffer();
  state.files.set(`semimount-proof-${id}-3.png`,image);
  state.files.set(`gate1-verify-${id}-3.json`,Buffer.from(JSON.stringify({diamondsRemoved:1,metalColorMatch:2,shankAndHoleIntact:2,headAndProngFidelity:1})));
  state.job.status='failed';state.job.gates={semimount:{stage:'semimount',attempt:3,maxAttempts:3,status:'failed',score:4,defects:['Residual diamonds'],inputHash:digest(image),checkedAt:'now'}};
  if(outcome==='pass'){
    state.files.set(`gate1-verify-${id}-2.json`,Buffer.from(JSON.stringify({diamondsRemoved:0,metalColorMatch:2,shankAndHoleIntact:2,headAndProngFidelity:1,defects:['Halo diamonds remain'],inputHash:digest(image)})));
    state.files.set(`semimount-proof-${id}-2.png`,image);
    state.files.set(`gate1-verify-${id}-3.json`,Buffer.from(JSON.stringify({diamondsRemoved:2,metalColorMatch:2,shankAndHoleIntact:1,headAndProngFidelity:1,defects:['Shoulder became a rope']})));
    state.job.gates.semimount!.defects=['Shoulder became a rope'];
  }
  state.inspect.mockReset().mockResolvedValueOnce([{stones:[2],emptySeats:[1]}]).mockResolvedValueOnce([{stones:outcome==='macro rejection'?[2]:[],emptySeats:[1]}]);
  state.critic.mockResolvedValue({pass:outcome!=='global rejection',totalScore:outcome==='global rejection'?4:10,defects:outcome==='global rejection'?['Residual diamonds']:[]});
  const r=await retry(new Request('http://localhost/retry',{method:'POST',body:'{"stage":"residuals"}'}),{params:Promise.resolve({id})});
  expect(r.status,await r.text()).toBe(outcome==='pass'?202:200);
  expect(state.job.status).toBe(outcome==='pass'?'queued':'failed');
  expect(state.job.residualRepair?.sourceAttempt).toBe(outcome==='pass'?2:3);
  expect(state.job.gates?.semimount?.status).toBe(outcome==='pass'?'passed':'failed');
  const proof=state.files.get(state.job.residualRepair!.proofUrl!.split('/').pop()!)!;
  const frame=await readFrame(proof);
  expect(frame.rgb.equals(rgb)).toBe(false);
  for(let y=0;y<width;y++){
    const row=y*width*3;
    if(y<48||y>=60)expect(frame.rgb.subarray(row,row+width*3).equals(rgb.subarray(row,row+width*3))).toBe(true);
    else for(const [left,right] of [[0,80],[92,width]] as const){
      expect(frame.rgb.subarray(row+left*3,row+right*3).equals(rgb.subarray(row+left*3,row+right*3))).toBe(true);
    }
  }
  if(outcome==='pass'){
    const claim=await (await post('claim',{semimountRecoveryVersion:2})).json();
    expect(claim.job.generateOpenSourceSemimount).toBe(false);
    expect(claim.job.original).toBe(proof.toString('base64'));
    const recoded=await sharp(proof).png({compressionLevel:1}).toBuffer();
    expect((await post('verify_semimount',{leaseId:claim.job.leaseId,processed:recoded.toString('base64')})).status).toBe(200);
    expect((await post('verify_semimount',{leaseId:claim.job.leaseId,processed:image.toString('base64')})).status).toBe(409);
  }
});
it('resumes only the ungenerated third image after the former native editor exhausted its quota',async ()=>{
  state.job.status='failed';state.job.semimountRecoveryCount=1;
  state.job.semimountGeneration={attempt:2,prompt:'Preserve the cluster'};
  state.job.error='Step 3 rejected all attempts: HTTP Error 400: Semi-mount image generation failed (gemini-2.5-flash-image): {"error":{"code":429}}';
  state.job.gates={semimount:{stage:'semimount',attempt:2,maxAttempts:3,status:'failed',score:4,defects:['Residual stones'],inputHash:'second',checkedAt:'now',actionTaken:'Clear the visible stones'}};
  const r=await retry(new Request('http://localhost/retry',{method:'POST',body:'{"stage":"semimount"}'}),{params:Promise.resolve({id})});
  expect(r.status).toBe(202);
  expect(await (await post('claim',{semimountRecoveryVersion:1})).json()).toMatchObject({job:null});
  expect(await (await post('claim',{semimountRecoveryVersion:3})).json()).toMatchObject({job:{id,resumeSemimountAttempt:3,gates:{semimount:{score:4,inputHash:'second'}}}});
});
it('lets a jeweler manually approve a saved Step 3 proof and runs 3D with exact pixel verification',async ()=>{
  const proof=await sharp({create:{width:24,height:24,channels:3,background:'#d9a77c'}}).png().toBuffer();
  const sha256=digest(proof);
  state.files.set(`semimount-proof-${id}-3.png`,proof);
  state.job.status='failed';
  state.job.error='Step 3 rejected all attempts: minor shoulder texture note';
  state.job.gates={semimount:{stage:'semimount',attempt:3,maxAttempts:3,status:'failed',score:4,defects:['Minor shoulder texture'],inputHash:sha256,checkedAt:'now',proofUrl:`/api/assets/${sessionId}/semimount-proof-${id}-3.png`}};

  const approved=await retry(new Request('http://localhost/retry',{method:'POST',body:JSON.stringify({stage:'approve_semimount'})}),{params:Promise.resolve({id})});
  expect(approved.status,await approved.text()).toBe(202);
  expect(state.job.status).toBe('queued');
  expect(state.job.useSemimount).toBe(true);
  expect(state.job.generateOpenSourceSemimount).toBe(false);
  expect(state.job.semimountInputHash).toBe(sha256);
  expect(state.job.gates?.semimount?.status).toBe('passed');
  expect(state.job.gates?.semimount?.actionTaken).toContain('Manually approved by jeweler');
  expect(state.session.semimountUrl).toContain(`semimount-${sha256.slice(0,16)}.png`);

  const claim=await (await post('claim',{})).json();
  expect(claim.job).toMatchObject({id,isSemimount:true,generateOpenSourceSemimount:false,original:proof.toString('base64')});

  // Pillow-reencoded PNG (different bytes, identical pixels) passes without re-calling Gemini critic
  const recoded=await sharp(proof).png({compressionLevel:1}).toBuffer();
  const okRes=await post('verify_semimount',{leaseId:claim.job.leaseId,processed:recoded.toString('base64')});
  expect(okRes.status).toBe(200);
  expect(await okRes.json()).toMatchObject({ok:true,verdict:{pass:true}});
  expect(state.critic).not.toHaveBeenCalled();

  // Different pixel content is rejected with 409
  const tampered=await sharp({create:{width:24,height:24,channels:3,background:'#112233'}}).png().toBuffer();
  const badRes=await post('verify_semimount',{leaseId:claim.job.leaseId,processed:tampered.toString('base64')});
  expect(badRes.status).toBe(409);
});

it('saves and verifies Colab Gate 1 SAM 2 pixel-level mask overlays',async ()=>{
  const overlay=await png();
  state.maskCritic.mockReset().mockResolvedValueOnce({
    checks:Array.from({length:5},()=>({name:'mask',score:2,evidence:'pixel accurate'})),
    hallucinationDetected:false,inconclusive:false,defects:[],correction:'',
    erodePx:0,dilatePx:0,additionalStoneBoxes:[],excludeBoxes:[],
    totalScore:10,pass:true,usage:{model:'gemini-test',totalTokenCount:100,durationMs:50},
  });
  const res=await post('verify_pixel_mask',{processed:overlay.toString('base64'),generationAttempt:1,report:{maskSource:'sam2',stoneCount:4}});
  expect(res.status,await res.clone().text()).toBe(200);
  expect(await res.json()).toMatchObject({ok:true,verdict:{pass:true,totalScore:10}});
  expect(state.job.gates?.mask).toMatchObject({stage:'mask',status:'passed',score:10,proofUrl:`/api/assets/${sessionId}/pixel-mask-proof-${id}-1.png`});
  expect(state.files.get(`pixel-mask-proof-${id}-1.png`)).toEqual(overlay);
});
