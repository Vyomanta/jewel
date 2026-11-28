import {createHash,randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,readdir,open,unlink} from 'node:fs/promises';
import path from 'node:path';
import type {LabSession,Job} from './lab-schema';
import {SessionId} from './lab-schema';

// Uploaded runtime artifacts belong outside the deployment's source-file trace.
// On Vercel serverless, /var/task is read-only so default to /tmp/jewel-web-lab unless ARTIFACT_ROOT is configured.
export const root=path.resolve(/* turbopackIgnore: true */ process.env.ARTIFACT_ROOT??(process.env.VERCEL?'/tmp/jewel-web-lab':path.join(process.cwd(),'../../artifacts/web-lab')));
export const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
export function sessionDir(id:string){SessionId.parse(id);return path.join(root,'sessions',id);}
export function jobPath(id:string){SessionId.parse(id);return path.join(root,'jobs',`${id}.json`);}
export async function readJson<T>(p:string):Promise<T>{return JSON.parse(await readFile(p,'utf8')) as T;}
export async function atomicJson(p:string,data:unknown){
  await mkdir(path.dirname(p),{recursive:true});
  const payload=JSON.stringify(data,null,2);
  const temp=`${p}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp,payload);
  for(let attempt=0;attempt<6;attempt++){
    try{await rename(temp,p);return;}catch(e){
      const code=(e as NodeJS.ErrnoException).code;
      if((code==='EPERM'||code==='EBUSY'||code==='EACCES')&&attempt<5){await new Promise(r=>setTimeout(r,35*(attempt+1)));continue;}
      if(code==='EPERM'||code==='EBUSY'||code==='EACCES'){await writeFile(p,payload);await unlink(temp).catch(()=>{});return;}
      await unlink(temp).catch(()=>{});throw e;
    }
  }
}
export async function getSession(id:string){return readJson<LabSession>(path.join(sessionDir(id),'session.json'));}
export async function saveSession(s:LabSession){await atomicJson(path.join(sessionDir(s.id),'session.json'),s);}
export async function getJob(id:string){return readJson<Job>(jobPath(id));}
export async function saveJob(j:Job){await atomicJson(jobPath(j.id),j);}
export async function jobs(){await mkdir(path.join(root,'jobs'),{recursive:true});return Promise.all((await readdir(path.join(root,'jobs'))).filter(x=>x.endsWith('.json')).map(x=>readJson<Job>(path.join(root,'jobs',x))));}
export const assetUrl=(id:string,name:string)=>`/api/assets/${id}/${encodeURIComponent(name)}`;
export async function bridgeToken(){
  const envToken=process.env.JEWEL_BRIDGE_TOKEN?.trim();
  if(envToken)return envToken;
  await mkdir(root,{recursive:true});const p=path.join(root,'bridge-token');
  try {const f=await open(p,'wx');const token=randomBytes(32).toString('hex');await f.writeFile(token);await f.close();return token;}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;return (await readFile(p,'utf8')).trim();}
}
export async function locked<T>(action:()=>Promise<T>):Promise<T>{
  await mkdir(root,{recursive:true});const p=path.join(root,'queue.lock');let acquired=false;
  for(let i=0;i<100;i++){try{const f=await open(p,'wx');await f.close();acquired=true;break;}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;await new Promise(r=>setTimeout(r,30));}}
  if(!acquired)throw new Error('Queue is busy; retry shortly');
  try{return await action();}finally{await unlink(p);}
}
export function publicJob(job:Job){const {leaseId:_,...safe}=job;return safe;}
