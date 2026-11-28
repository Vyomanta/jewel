export function isVisionTimeout(error:unknown):boolean {
  if(!error||typeof error!=='object')return false;
  const e=error as {name?:string;message?:string;code?:string;cause?:{code?:string}};
  return ['AbortError','TimeoutError'].includes(e.name??'')||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(e.code??e.cause?.code??'')||/^(This operation was aborted|The operation was aborted\.?|The operation timed out\.?)$/i.test(e.message??'');
}
/** Provider requests do not inherit a client cancellation signal; an abort here is the SDK timeout. */
export function isTransientVisionFailure(error:unknown):boolean {
  const e=error as {status?:number;code?:string;cause?:{code?:string}}|null;
  if(e?.status)return [500,502,503,504].includes(e.status);
  return isVisionTimeout(error)||['ECONNRESET','ECONNREFUSED','EAI_AGAIN','UND_ERR_SOCKET'].includes(e?.code??e?.cause?.code??'');
}
export function isQuotaExceededError(error:unknown):boolean {
  const e=error as {status?:number}|null;
  return e?.status===429;
}
/** Retry a temporary provider outage or timeout once; on HTTP 429 only retry if an alternate fallback model is configured. */
export async function requestVision<T>(
  request:(attempt:number)=>Promise<T>,
  wait:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  options:{hasFallbackModel?:boolean}={},
):Promise<T>{
  for(let attempt=0;;attempt++){
    try{return await request(attempt);}catch(error){
      const canFallbackOnQuota=Boolean(options.hasFallbackModel)&&isQuotaExceededError(error);
      if(attempt>=1||(!isTransientVisionFailure(error)&&!canFallbackOnQuota))throw error;
      await wait(canFallbackOnQuota?400:1500);
    }
  }
}
