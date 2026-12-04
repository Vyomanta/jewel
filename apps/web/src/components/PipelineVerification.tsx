'use client';
import {useEffect,useState} from 'react';
import type {PipelineGates} from '@/lib/pipeline';
import type {LabSession} from '@/lib/lab-schema';

export default function PipelineVerification({session,jobId}:{session:LabSession|null;jobId?:string|undefined}){
  const [gates,setGates]=useState<PipelineGates>({});
  useEffect(()=>{
    if(!session)return;
    let stopped=false;
    const refresh=async()=>{
      try{
        const current=await fetch(`/api/sessions/${session.id}`,{cache:'no-store'}).then(r=>r.json());
        const result=jobId?await fetch(`/api/jobs/${jobId}/audit`,{cache:'no-store'}).then(r=>r.json()):{};
        if(!stopped){const analysis=current.analysisGate??(current.analysisStatus?{stage:'analysis',status:current.analysisStatus==='failed'?'inconclusive':'checking',attempt:1,maxAttempts:3,score:null,defects:current.analysisError?[current.analysisError]:[],inputHash:current.sha256,checkedAt:current.analysisStartedAt??current.createdAt,actionTaken:current.analysisStatus==='failed'?'Retry this saved photo; the upload is preserved.':'Reading the saved photograph…'}:undefined);setGates({...result.gates,...(analysis?{analysis}:{})});}
      }catch{/* Keep last recorded verdict; no optimistic pass. */}
    };
    void refresh();const timer=setInterval(refresh,6000);window.addEventListener('jewel-pipeline-updated',refresh);
    return()=>{stopped=true;clearInterval(timer);window.removeEventListener('jewel-pipeline-updated',refresh);};
  },[session?.id,jobId,session?.analysisRevision]);
  if(!session)return null;
  const stages=[['analysis','1a · Vision'],['mask','1b · Pixel Mask'],['semimount','2 · Metal Image'],['metal3d','3 · 3D Metal (9/10)'],['assembly','4 · CAD Diamonds'],['export','5 · .3dm / .step']] as const;
  return <section className="panel" aria-label="Pipeline verification" style={{margin:'12px 0'}}><strong>Output verification</strong><div style={{display:'flex',flexWrap:'wrap',gap:12,marginTop:8}}>{stages.map(([key,label])=>{
    const gate=gates[key];return <details key={key} style={{flex:'1 1 150px',border:'1px solid #bbb',borderRadius:8,padding:8}}>
      <summary>{gate?.status==='passed'?'✓':gate?.status==='failed'?'✕':'○'} {label}<br/><small>{gate?.status??'waiting'}{gate?.score!=null?` · ${gate.score}/10`:''}</small></summary>
      {gate&&<><p className="tiny">Check {gate.attempt}/{gate.maxAttempts}</p>{gate.defects.map((d,i)=><p className="tiny" key={i}>{d}</p>)}{gate.actionTaken&&<p className="tiny">{gate.actionTaken}</p>}{gate.proofUrl&&<a href={gate.proofUrl} target="_blank" rel="noreferrer">Inspect evidence</a>}</>}
    </details>;
  })}</div></section>;
}
