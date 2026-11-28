import type {Job} from './lab-schema';
export type RelayScope={jobId?:string;sessionId?:string};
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
