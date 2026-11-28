'use client';
import {useState} from 'react';
import MetalViewer from './MetalViewer';
import RefinedSolitaire from './RefinedSolitaire';
import {supportsSolitaire} from '@/lib/solitaire';
import type {LabSession} from '@/lib/lab-schema';

export default function ModelReview({url,jobId,session}:{url:string;jobId:string;session:LabSession}){
  const supported=supportsSolitaire(session),[source,setSource]=useState(supported?'refined':'original');
  return <>{supported&&<div className="model-source" role="group" aria-label="Model source"><button aria-pressed={source==='refined'} onClick={()=>setSource('refined')}>Refined solitaire preview</button><button aria-pressed={source==='original'} onClick={()=>setSource('original')}>Original TRELLIS result</button></div>}
    {source==='refined'&&supported?<RefinedSolitaire session={session} jobId={jobId}/>:<MetalViewer url={url} session={session} jobId={jobId}/>}</>;
}
