import {getSession,saveSession,locked} from '@/lib/store';
import {gatePassed} from '@/lib/pipeline';
import {analyze} from '@/lib/vision';
import {diagrams} from '@/lib/diagrams';
import {failure} from '@/lib/http';
import {isTransientVisionFailure,isQuotaExceededError,isVisionTimeout} from '@/lib/vision-request';
export const runtime='nodejs';
export const maxDuration=300;
export async function POST(_:Request,ctx:{params:Promise<{id:string}>}){try{
  const id=(await ctx.params).id;
  let ownsAnalysis=false;
  let session=await locked(async()=>{
    const current=await getSession(id);
    if(current.analysis&&gatePassed(current.analysisGate,current.analysisRevision))return current;
    if(current.analysisStatus==='processing'&&current.analysisStartedAt&&Date.now()-Date.parse(current.analysisStartedAt)<300000)return current;
    ownsAnalysis=true;
    current.analysisStatus='processing';current.analysisStartedAt=new Date().toISOString();current.analysisRetryable=false;
    current.analysisGate={stage:'analysis',status:'checking',attempt:1,maxAttempts:3,score:null,defects:[],inputHash:`source:${current.sha256}`,checkedAt:new Date().toISOString(),actionTaken:'Reading the saved photograph. Temporary provider failures are retried automatically.'};
    delete current.analysisError;await saveSession(current);return current;
  });
  if(session.analysis&&gatePassed(session.analysisGate,session.analysisRevision))return Response.json(session);
  if(!ownsAnalysis)return Response.json(session,{status:202,headers:{'Retry-After':'5','Cache-Control':'no-store'}});
  try{
    session={...session,...await analyze(session),analysisStatus:'completed',analysisRetryable:false};delete session.analysisError;
    session.diagrams=await diagrams(session);await saveSession(session);return Response.json(session);
  }catch(e){
    session={...session,analysisGate:(await getSession(id)).analysisGate};
    const status=(e as {status?:number}).status;
    const retryable=isTransientVisionFailure(e)||isQuotaExceededError(e);
    session.analysisStatus='failed';session.analysisRetryable=retryable;
    session.analysisError=e instanceof Error?e.message:'Analysis failed';
    if(retryable||!session.analysisGate||session.analysisGate.status==='checking')session.analysisGate={stage:'analysis',status:retryable?'inconclusive':'failed',attempt:session.analysisGate?.attempt??1,maxAttempts:3,score:null,defects:[session.analysisError],inputHash:session.analysisGate?.inputHash??`source:${session.sha256}`,checkedAt:new Date().toISOString(),actionTaken:retryable?'Vision provider unavailable. Automatic recovery retries the same saved photograph; no re-upload is needed.':'Review the analysis error before retrying.'};
    await saveSession(session);
    if(retryable)return Response.json({error:session.analysisError,retryable:true,sessionId:id},{status:status===429?429:isVisionTimeout(e)?504:503,headers:{'Retry-After':'5'}});
    throw e;
  }
}catch(e){return failure(e);}}
