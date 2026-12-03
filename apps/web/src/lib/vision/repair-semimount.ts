import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {assetUrl,getJob,getSession,hasSessionFile,hash,jobs,locked,readSessionFile,saveJob,writeSessionFile} from '../store';
import {HttpError} from '../http';
import {requireGate} from '../pipeline';
import {canInspectResiduals} from '../relay-queue';
import {primaryEvidence} from './primary-evidence';
import {verifySemimountImage,type SemimountVerificationResult} from './flux-verify';
import {enclosedRegions,inspectRegions,readFrame,transferSeatInteriors} from './residual-regions';

export async function repairResidualStones(id:string){
  const run=randomUUID(),startedAt=new Date().toISOString();
  const job=await locked(async()=>{
    const job=await getJob(id);
    if(!canInspectResiduals(job))throw new HttpError('This job has no pending residual-stone inspection.',409);
    const session=await getSession(job.sessionId);
    requireGate(session.analysisGate,'Analysis',job.analysisRevision);
    if(session.analysisRevision!==job.analysisRevision)throw new HttpError('The study changed. Start from the current analysis.',409);
    job.residualRepair={status:'checking',run,sourceHash:job.gates!.semimount!.inputHash,startedAt,message:'Inspecting magnified seat interiors.'};
    await saveJob(job);
    return job;
  });
  const source=job.gates!.semimount!, sid=job.sessionId;
  const reportName=`residual-report-${job.id}-${run}.json`,proof=`residual-proof-${job.id}-${run}.png`;
  const reportUrl=assetUrl(sid,reportName);
  const current=async()=>{
    const [latest,session]=await Promise.all([getJob(id),getSession(sid)]);
    if(latest.status!=='failed'||latest.residualRepair?.run!==run||latest.gates?.semimount?.inputHash!==source.inputHash||
       session.analysisRevision!==job.analysisRevision)throw new HttpError('This inspection was superseded.',409);
    return latest;
  };
  let operation='read the saved metal image';
  let inspected:{sourceHash:string;sourceAttempt:number;reportUrl?:string}|undefined;
  try{
    // A later retry can destroy hardware that an earlier image preserved.
    const candidates=await Promise.all([3,2,1].map(async attempt=>{
      const file=`gate1-verify-${id}-${attempt}.json`;
      if(attempt!==3 && !await hasSessionFile(sid,file))return null;
      const verdict=JSON.parse((await readSessionFile(sid,file)).toString()) as SemimountVerificationResult & {inputHash?:string};
      const defects=verdict.defects??(attempt===3?source.defects:[]);
      if(verdict.diamondsRemoved>=2 || verdict.metalColorMatch!==2 || Math.min(verdict.shankAndHoleIntact,verdict.headAndProngFidelity)<1 ||
        !defects.some(d=>/diamond|gemstone|faceted|residual stone/i.test(d)))return null;
      return {attempt,expectedHash:attempt===3?source.inputHash:verdict.inputHash,
        fidelity:verdict.shankAndHoleIntact+verdict.headAndProngFidelity,removed:verdict.diamondsRemoved};
    }));
    const best=candidates.filter(c=>c!==null).sort((a,b)=>b.fidelity-a.fidelity||b.removed-a.removed||b.attempt-a.attempt)[0];
    if(!best)throw new HttpError('None of the three metal images has a setting suitable for local gemstone removal.',422);
    const image=await readSessionFile(sid,`semimount-proof-${id}-${best.attempt}.png`);
    const sourceHash=hash(image);
    if(best.expectedHash && sourceHash!==best.expectedHash)throw new HttpError('Saved conditioning evidence has changed.',409);
    inspected={sourceHash,sourceAttempt:best.attempt};
    const frame=await readFrame(image),regions=enclosedRegions(frame);
    if(!regions.length||regions.length>240)throw new HttpError('Small seat interiors could not be isolated reliably. Review the saved proof.',422);
    operation='classify the magnified crops';
    const classified=await inspectRegions(image,frame,regions);
    const {output,edits}=transferSeatInteriors(frame,regions,classified.flatMap(r=>r.stones),classified.flatMap(r=>r.emptySeats));
    const record={sourceHash,sourceAttempt:best.attempt,method:'Inferred preview using visible seat interiors on the same generated image',
      regions:regions.map(({pixels,...box})=>({...box,area:pixels.length})),classified,edits};
    operation='save the crop inspection';
    await writeSessionFile(sid,reportName,JSON.stringify(record),'application/json');
    inspected.reportUrl=reportUrl;
    if(!edits.length)throw new HttpError('No confidently identified residual and usable empty-seat reference were found together.',422);
    const candidate=await sharp(output,{raw:{width:frame.width,height:frame.height,channels:3}}).png().toBuffer();
    await writeSessionFile(sid,proof,candidate,'image/png');
    const session=await getSession(sid);
    const original=await primaryEvidence(session,await readSessionFile(sid,'reference.png'));
    operation='verify the repaired image';
    const whole=await verifySemimountImage(original,candidate,'Targeted edit of residual facets, preserving the metal outside the selected seat interiors.',session.analysis?.category);
    const closeups=whole.pass ? await inspectRegions(candidate,frame,regions) : [];
    const remaining=closeups.flatMap(r=>r.stones);
    const verdict=remaining.length?{...whole,diamondsRemoved:1,hallucinationDetected:true,pass:false,totalScore:Math.min(4,whole.totalScore),
      defects:[...whole.defects,`Magnified inspection still shows faceted material in ${remaining.length} regions.`]}:whole;
    await writeSessionFile(sid,reportName,JSON.stringify({...record,whole,closeups,verdict}),'application/json');
    return await locked(async()=>{
      const latest=await current(),proofUrl=assetUrl(sid,proof);
      if(verdict.pass && (await jobs()).some(j=>j.id!==id&&j.sessionId===sid&&['processing','queued'].includes(j.status)))
        throw new HttpError('Another reconstruction is active for this study.',409);
      const message=verdict.pass?'Repaired metal image passed. Queued for 3D.':`Metal image still needs review: ${verdict.defects.join(', ')||'incomplete evidence'}`;
      latest.residualRepair={...job.residualRepair!,sourceHash,sourceAttempt:best.attempt,status:verdict.pass?'passed':'failed',message,editedRegions:edits.length,reportUrl,proofUrl};
      latest.gates={...latest.gates,semimount:{stage:'semimount',status:verdict.pass?'passed':'failed',attempt:4,maxAttempts:4,
        score:verdict.totalScore,inputHash:hash(candidate),checkedAt:new Date().toISOString(),defects:verdict.defects,proofUrl,actionTaken:message}};
      await writeSessionFile(sid,`gate1-verify-${id}-4.json`,JSON.stringify(verdict),'application/json');
      if(verdict.pass){
        await writeSessionFile(sid,`accepted-semimount-${id}.png`,candidate,'image/png');
        latest.status='queued';delete latest.leaseId;delete latest.startedAt;delete latest.finishedAt;delete latest.error;delete latest.resumeSemimountAttempt;
      }else latest.error=message;
      latest.stage=message;await saveJob(latest);return latest;
    });
  }catch(error){
    const latest=await current();
    const terminal=error instanceof HttpError&&error.status===422;
    const reason=error instanceof Error ? error.message.replace(/https?:\/\/\S+|AIza[\w-]+|(?:key|token)=\S+/gi,'[redacted]').slice(0,260) : 'unknown error';
    const message=terminal?error.message:`Could not ${operation}: ${reason}`;
    console.warn('Residual repair stopped',id,operation,reason);
    latest.residualRepair={...job.residualRepair!,...inspected,status:terminal?'failed':'inconclusive',message};
    await saveJob(latest);
    if(!terminal)throw new HttpError(message,503);
    return latest;
  }
}
