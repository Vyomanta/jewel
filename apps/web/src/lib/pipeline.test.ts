import {describe,it,expect} from 'vitest';
import {gatePassed,requireGate,type GateRecord} from './pipeline';
import {evaluateStageVerdict} from './vision/stage-verify';
import {evaluateSemimountScore} from './vision/flux-verify';

describe('stage acceptance cannot be replaced by a high score',()=>{
  const good:GateRecord={stage:'metal3d',status:'passed',attempt:1,maxAttempts:3,score:10,defects:[],inputHash:'mesh-a',checkedAt:'2026-12-03'};
  it('rejects missing, stale and mismatched-revision approvals',()=>{
    expect(gatePassed(good,'mesh-a')).toBe(true);
    expect(()=>requireGate(undefined,'Metal')).toThrow();
    expect(()=>requireGate(good,'Metal','mesh-b')).toThrow();
    expect(gatePassed({...good,status:'inconclusive'})).toBe(false);
    expect(gatePassed({...good,status:'stale'})).toBe(false);
  });
  it('does not approve hallucination, uncertainty, or failed checks even at high scores',()=>{
    const verdict={checks:Array.from({length:5},()=>({name:'check',score:2,evidence:'visible'})),hallucinationDetected:false,inconclusive:false,retryStage:'same_stage' as const,defects:[],correction:''};
    expect(evaluateStageVerdict(verdict).pass).toBe(true);
    expect(evaluateStageVerdict({...verdict,hallucinationDetected:true}).pass).toBe(false);
    expect(evaluateStageVerdict({...verdict,inconclusive:true}).pass).toBe(false);
    // Any zero-scored core check must still fail even at 8/10
    expect(evaluateStageVerdict({...verdict,checks:verdict.checks.map((c,i)=>({...c,score:i===0?0:2}))}).pass).toBe(false);
    // Clean 9/10 with minor non-hallucination observation passes
    expect(evaluateStageVerdict({...verdict,checks:verdict.checks.map((c,i)=>({...c,score:i===0?1:2})),defects:['Minor shadow softness']}).pass).toBe(true);
    // Gate 3 (TRELLIS 3D metal) requires >= 9/10: rejects 8/10, passes 9/10
    const score8 = {...verdict,checks:verdict.checks.map((c,i)=>({...c,score:i<2?1:2}))};
    expect(evaluateStageVerdict(score8, 9)).toEqual({totalScore:8,pass:false});
    expect(evaluateStageVerdict({...verdict,checks:verdict.checks.map((c,i)=>({...c,score:i===0?1:2}))}, 9)).toEqual({totalScore:9,pass:true});
  });
  it('rejects deformed heads, leftover stones, and hallucinations while passing clean 9/10 semi-mounts',()=>{
    const v={hallucinationDetected:false,diamondsRemoved:2,metalColorMatch:2,headAndProngFidelity:1,shankAndHoleIntact:2,backgroundClean:2,defects:['Deformed head with circular openings'],refinedFluxPrompt:null};
    expect(evaluateSemimountScore(v)).toEqual({totalScore:9,pass:false});
    expect(evaluateSemimountScore({...v,headAndProngFidelity:2,diamondsRemoved:1}).pass).toBe(false);
    expect(evaluateSemimountScore({...v,headAndProngFidelity:2,metalColorMatch:1}).pass).toBe(false);
    expect(evaluateSemimountScore({...v,headAndProngFidelity:2,hallucinationDetected:true}).pass).toBe(false);
    // Clean hollow semi-mount with minor 1mm micro-pave texture note passes
    expect(evaluateSemimountScore({...v,headAndProngFidelity:2,shankAndHoleIntact:1,defects:['Minor shoulder pave texture softness']}).pass).toBe(true);
    expect(evaluateSemimountScore({...v,headAndProngFidelity:2,defects:[]}).pass).toBe(true);
  });
});
