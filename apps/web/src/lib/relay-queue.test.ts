import {describe,it,expect} from 'vitest';
import {nextRelayJob,relayMatchesJob} from './relay-queue';
import type {Job} from './lab-schema';
const now=Date.parse('2026-11-21T16:00:00Z');
const job=(id:string,sessionId:string,ageHours:number,status:Job['status']='queued')=>({id,sessionId,status,createdAt:new Date(now-ageHours*3600000).toISOString()} as Job);
describe('automatic relay queue',()=>{
  it('claims reviewed uploads across studies in queue order',()=>{const a=job('first','study-a',2),b=job('second','study-b',1);expect(nextRelayJob([b,a])?.id).toBe('first');a.status='completed';expect(nextRelayJob([b,a])?.id).toBe('second');});
  it('does not run explicitly paused earlier experiments automatically',()=>expect(nextRelayJob([{...job('old','old-study',72),autoDispatch:false}])).toBeUndefined());
  it('does not impose an age limit on an approved queued upload',()=>expect(nextRelayJob([job('waiting','study',72)])?.id).toBe('waiting'));
  it('preserves an explicit diagnostic selection',()=>expect(nextRelayJob([job('new','a',1),{...job('old','b',72),autoDispatch:false}],{jobId:'old'})?.id).toBe('old'));
  it('does not report a scoped relay as serving another job',()=>{const a=job('a','s',1);expect(relayMatchesJob({jobId:'b'},a)).toBe(false);expect(relayMatchesJob({sessionId:'other'},a)).toBe(false);expect(relayMatchesJob({},a)).toBe(true);});
});
