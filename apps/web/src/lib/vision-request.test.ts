import {describe,it,expect,vi} from 'vitest';
import {requestVision,isVisionTimeout} from './vision-request';
import {HttpError,failure} from './http';

describe('temporary vision failures',()=>{
  it('recovers from a transient busy response with one delayed retry',async()=>{
    const request=vi.fn().mockRejectedValueOnce({status:503}).mockResolvedValueOnce('actual response');
    const wait=vi.fn().mockResolvedValue(undefined);
    expect(await requestVision(request,wait)).toBe('actual response');
    expect(request).toHaveBeenCalledTimes(2);expect(wait).toHaveBeenCalledWith(1500);
  });
  it('stops after a second busy response and preserves the outage',async()=>{
    const error={status:503},request=vi.fn().mockRejectedValue(error);
    await expect(requestVision(request,async()=>{})).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('allows the retry to use a configured alternate model after an outage',async()=>{
    const used:string[]=[];
    const result=await requestVision(async attempt=>{
      const model=attempt===0?'primary':'fallback';used.push(model);
      if(attempt===0)throw {status:503};
      return {model,analysis:'validated separately'};
    },async()=>{});
    expect(used).toEqual(['primary','fallback']);expect(result.model).toBe('fallback');
  });
  it('does not retry invalid credentials or invalid requests',async()=>{
    for(const status of [400,401,403,429]){
      const request=vi.fn().mockRejectedValue({status}),wait=vi.fn();
      await expect(requestVision(request,wait)).rejects.toEqual({status});
      expect(request).toHaveBeenCalledTimes(1);expect(wait).not.toHaveBeenCalled();
    }
  });
  it('uses the retry after an SDK abort even when there is no HTTP status',async()=>{
    const request=vi.fn().mockRejectedValueOnce(new DOMException('This operation was aborted','AbortError')).mockResolvedValueOnce('fallback response');
    expect(await requestVision(request,async()=>{})).toBe('fallback response');expect(request.mock.calls.map(a=>a[0])).toEqual([0,1]);
  });
  it('stops after two timeouts and identifies the terminal timeout',async()=>{
    const error=new DOMException('This operation was aborted','AbortError'),request=vi.fn().mockRejectedValue(error);
    await expect(requestVision(request,async()=>{})).rejects.toBe(error);expect(request).toHaveBeenCalledTimes(2);expect(isVisionTimeout(error)).toBe(true);
    expect(failure(new HttpError('Image analysis timed out; photo saved.',504)).status).toBe(504);
  });
  it('retries a reset connection but does not retry an unrelated application error',async()=>{
    const request=vi.fn().mockRejectedValueOnce(new TypeError('fetch failed',{cause:{code:'ECONNRESET'}})).mockResolvedValueOnce('response');
    expect(await requestVision(request,async()=>{})).toBe('response');
    const invalid=vi.fn().mockRejectedValue(new Error('Invalid image schema'));
    await expect(requestVision(invalid,async()=>{})).rejects.toThrow('Invalid image schema');expect(invalid).toHaveBeenCalledTimes(1);
  });
  it('switches to the configured fallback model on HTTP 429 quota exhaustion',async()=>{
    const used:string[]=[];
    const wait=vi.fn().mockResolvedValue(undefined);
    const result=await requestVision(async attempt=>{
      const model=attempt===0?'gemini-3.5-flash':'gemini-3.5-flash-lite';used.push(model);
      if(attempt===0)throw {status:429};
      return {model};
    },wait,{hasFallbackModel:true});
    expect(used).toEqual(['gemini-3.5-flash','gemini-3.5-flash-lite']);
    expect(result.model).toBe('gemini-3.5-flash-lite');
    expect(wait).toHaveBeenCalledWith(400);
  });
  it('returns a temporary outage as HTTP 503 rather than blaming the upload',async()=>{
    const response=failure(new HttpError('Temporarily busy; your image is saved.',503));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({error:'Temporarily busy; your image is saved.'});
  });
});
