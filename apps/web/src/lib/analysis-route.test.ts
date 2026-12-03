import {beforeEach,describe,it,expect,vi} from 'vitest';
import type {LabSession} from './lab-schema';
import {HttpError} from './http';
const state=vi.hoisted(()=>({session:{} as LabSession,analyze:vi.fn()}));
vi.mock('./store',()=>({getSession:async()=>structuredClone(state.session),saveSession:async(s:LabSession)=>{state.session=structuredClone(s);},locked:async(fn:()=>unknown)=>fn()}));
vi.mock('./vision',()=>({analyze:state.analyze}));
vi.mock('./diagrams',()=>({diagrams:async()=>[]}));
import {POST} from '../app/api/sessions/[id]/analyze/route';
const context={params:Promise.resolve({id:'saved-photo'})};
beforeEach(()=>{
  vi.clearAllMocks();state.session={id:'saved-photo',createdAt:'',imageUrl:'',originalUrl:'',width:100,height:100,sha256:'source-hash',referenceDiameter:null};
});
describe('analysis status reflects provider availability',()=>{
  it('records an inconclusive gate and retry metadata on a provider outage',async()=>{
    state.analyze.mockRejectedValueOnce(new HttpError('Provider is busy; photograph saved.',503));
    const response=await POST(new Request('http://localhost/analyze',{method:'POST'}),context);
    expect(response.status).toBe(503);expect((await response.json()).retryable).toBe(true);
    expect(state.session.analysisGate?.status).toBe('inconclusive');expect(state.session.analysisRetryable).toBe(true);expect(state.session.sha256).toBe('source-hash');
  });
  it('returns pending for an active request without starting a duplicate provider call',async()=>{
    state.session.analysisStatus='processing';state.session.analysisStartedAt=new Date().toISOString();
    const response=await POST(new Request('http://localhost/analyze',{method:'POST'}),context);
    expect(response.status).toBe(202);expect(state.analyze).not.toHaveBeenCalled();
  });
  it('keeps an actual quality rejection distinct from a temporary provider error',async()=>{
    state.analyze.mockRejectedValueOnce(new Error('Analysis verification needs more image evidence'));
    const response=await POST(new Request('http://localhost/analyze',{method:'POST'}),context);
    expect(response.status).toBe(400);expect(state.session.analysisRetryable).toBe(false);expect(state.session.analysisGate?.status).toBe('failed');
  });
});
