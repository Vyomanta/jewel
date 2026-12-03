import type {Job} from './lab-schema';
export type RelayScope={jobId?:string;sessionId?:string};
export function canInspectResiduals(job:Job){
  const gate=job.gates?.semimount,repair=job.residualRepair;
  return job.status==='failed' && job.generateOpenSourceSemimount===true && gate?.attempt===3 && gate.status==='failed' &&
    gate.defects.some(d=>/diamond|gemstone|faceted|residual stone/i.test(d)) &&
    (!repair || repair.status==='inconclusive' || (repair.status==='checking'&&Date.now()-Date.parse(repair.startedAt)>310_000));
}
export function relayMatchesJob(scope:RelayScope|undefined|null,job:Pick<Job,'id'|'sessionId'|'autoDispatch'>|null){
  if(job?.autoDispatch===false&&!scope?.jobId&&!scope?.sessionId)return false;
  return !job||!scope||((!scope.jobId||scope.jobId===job.id)&&(!scope.sessionId||scope.sessionId===job.sessionId));
}
export function nextRelayJob(all:Job[],scope:RelayScope={}){
  const automatic=!scope.jobId&&!scope.sessionId;
  return all.filter(j=>j.status==='queued'&&(!scope.jobId||scope.jobId===j.id)&&(!scope.sessionId||scope.sessionId===j.sessionId)
    &&(!automatic||j.autoDispatch!==false))
    .sort((a,b)=>a.createdAt.localeCompare(b.createdAt))[0];
}

/** Legacy workers only saved the preceding verdict when the next HTTP check failed. */
export function recoverableSemimountAttempt(job: Job): number | undefined {
  if (!job.generateOpenSourceSemimount || job.status !== 'failed' || (job.semimountRecoveryCount ?? 0) >= 2) return;
  const gate = job.gates?.semimount;
  const pending = gate?.status === 'inconclusive' || gate?.status === 'checking';
  // Older workers folded an unavailable native image editor into a rejection.
  // Only resume the ungenerated third image when the first two already have verdicts.
  if (gate?.status === 'failed' && gate.attempt === 2 && job.semimountGeneration?.attempt === 2 &&
      /semi-mount image generation failed/i.test(job.error ?? '') && /429|quota/i.test(job.error ?? '')) return 3;
  if (!pending && !job.error?.includes('Step 3 verification unavailable')) return;
  if (gate?.status === 'passed') return;
  const attempt = pending ? job.semimountGeneration?.attempt ?? gate.attempt : (gate?.attempt ?? 0) + 1;
  return attempt <= 3 ? attempt : undefined;
}
