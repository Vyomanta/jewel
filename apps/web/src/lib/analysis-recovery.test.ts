import {describe,it,expect,vi} from 'vitest';
import {analyzeSavedSession} from './analysis-recovery';
import {requestVision,visionModelCandidates} from './vision-request';

describe('saved analysis recovers from provider demand without re-upload',()=>{
  it('uses a third distinct model when the primary and configured fallback are unavailable',async()=>{
    const models=visionModelCandidates('busy-primary','busy-fallback','working-model,working-model');
    const used:string[]=[];const waits:number[]=[];
    const result=await requestVision(async n=>{used.push(models[n]!);if(n<2)throw {status:503};return 'real-result';},async ms=>{waits.push(ms);},{hasFallbackModel:true,maxAttempts:models.length});
    expect(result).toBe('real-result');expect(used).toEqual(['busy-primary','busy-fallback','working-model']);expect(waits).toEqual([1500,3000]);
  });
  it('does not multiply long SDK timeouts by the number of recovery models',async()=>{
    const error=new DOMException('This operation was aborted','AbortError'),request=vi.fn().mockRejectedValue(error);
    await expect(requestVision(request,async()=>{},{hasFallbackModel:true,maxAttempts:4})).rejects.toBe(error);expect(request).toHaveBeenCalledTimes(2);
  });
  it('retries the same saved URL after a busy response then returns the accepted study',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({error:'Busy',retryable:true},{status:503})).mockResolvedValueOnce(Response.json({id:'saved-photo',analysis:{stones:[]}}));
    const wait=vi.fn().mockResolvedValue(undefined),onProgress=vi.fn();
    const result=await analyzeSavedSession('saved-photo',{fetcher,wait,onProgress});
    expect(result.id).toBe('saved-photo');expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([url,init])=>url==='/api/sessions/saved-photo/analyze'&&init.method==='POST')).toBe(true);
    expect(wait).toHaveBeenCalledWith(5000);expect(onProgress).toHaveBeenCalled();
  });
  it('waits for an existing request instead of treating HTTP 202 as completed analysis',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({analysisStatus:'processing'},{status:202})).mockResolvedValueOnce(Response.json({id:'saved-photo',analysis:{stones:[]}}));
    expect((await analyzeSavedSession('saved-photo',{fetcher,wait:async()=>{}})).id).toBe('saved-photo');expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('does not retry semantic/quality rejection or explicit non-retryable errors',async()=>{
    for(const status of [400,503]){
      const fetcher=vi.fn().mockResolvedValue(Response.json({error:'Needs better evidence',retryable:false},{status}));
      await expect(analyzeSavedSession('saved-photo',{fetcher,wait:async()=>{}})).rejects.toThrow('Needs better evidence');expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });
  it('handles a gateway HTML outage and stops after the bounded recovery budget',async()=>{
    const fetcher=vi.fn().mockImplementation(async()=>new Response('Gateway unavailable',{status:502}));
    await expect(analyzeSavedSession('saved-photo',{fetcher,wait:async()=>{},maxRecoveryAttempts:2})).rejects.toThrow('Image analysis did not finish');expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
