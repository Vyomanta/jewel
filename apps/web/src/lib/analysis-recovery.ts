import type {LabSession} from './lab-schema';

export async function analyzeSavedSession(id:string,options:{
  fetcher?:typeof fetch;wait?:(ms:number)=>Promise<void>;onProgress?:(message:string)=>void;maxRecoveryAttempts?:number;
}={}):Promise<LabSession>{
  const send=options.fetcher??fetch,wait=options.wait??(ms=>new Promise(r=>setTimeout(r,ms)));
  const max=options.maxRecoveryAttempts??3;
  let failures=0,polls=0;
  for(;;){
    let response:Response;
    try{response=await send(`/api/sessions/${id}/analyze`,{method:'POST'});}catch(error){
      if(failures>=max)throw new Error('The connection could not recover. Your photograph is saved; retry this study when the connection is available.');
      const delay=Math.min(20000,5000*2**failures++);options.onProgress?.(`Connection interrupted — retrying saved photo in ${delay/1000}s (${failures}/${max})…`);await wait(delay);continue;
    }
    let data:Record<string,unknown>={};
    try{data=await response.json();}catch{/* Gateways can return HTML on a temporary failure. */}
    if(response.status===202){
      if(++polls>60)throw new Error('Analysis is still processing. Your photo is saved; reopen this study shortly.');
      options.onProgress?.('The saved photograph is being analyzed. Waiting for its existing request…');await wait(5000);continue;
    }
    if(response.ok)return data as unknown as LabSession;
    const transient=data.retryable!==false&&[429,502,503,504].includes(response.status);
    const message=typeof data.error==='string'?data.error:'Image analysis did not finish.';
    if(!transient||failures>=max)throw new Error(message);
    const delay=Math.min(20000,5000*2**failures++);
    options.onProgress?.(`Vision service busy — retrying this saved photo in ${delay/1000}s (${failures}/${max})…`);
    await wait(delay);
  }
}
