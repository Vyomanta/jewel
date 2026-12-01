import {createHash,randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,readdir,open,unlink,stat} from 'node:fs/promises';
import path from 'node:path';
import {del,list,put} from '@vercel/blob';
import type {LabSession,Job} from './lab-schema';
import {SessionId} from './lab-schema';

// Uploaded runtime artifacts belong outside the deployment's source-file trace.
// When BLOB_READ_WRITE_TOKEN is set (Vercel), all sessions, jobs, and binary artifacts persist in Vercel Blob.
// Otherwise (local dev), everything writes to local disk under ARTIFACT_ROOT / artifacts/web-lab.
export const root=path.resolve(/* turbopackIgnore: true */ process.env.ARTIFACT_ROOT??(process.env.VERCEL?'/tmp/jewel-web-lab':path.join(process.cwd(),'../../artifacts/web-lab')));
let blobSuspended=false;
let cachedBlobOrigin:string|null=null;
function isBlobUnavailable(err:unknown):boolean{
  const msg=err instanceof Error?err.message:String(err??'');
  return /suspended|quota|store.*not.*active|blob.*disabled/i.test(msg);
}
function supabaseConfig(){
  const url=process.env.SUPABASE_URL?.trim().replace(/\/+$/,'');
  const key=(process.env.SUPABASE_SERVICE_ROLE_KEY??process.env.SUPABASE_SECRET_KEY)?.trim();
  const bucket=process.env.SUPABASE_STORAGE_BUCKET?.trim()||'jewel-artifacts';
  return url&&key?{url,key,bucket}:null;
}
function encodeKey(key:string):string{
  return key.split('/').map(encodeURIComponent).join('/');
}
export const useSupabaseStorage=()=>Boolean(supabaseConfig());
export const useVercelBlob=()=>Boolean(!blobSuspended&&process.env.BLOB_READ_WRITE_TOKEN?.trim());
// Kept as `useBlobStorage` so all callers (e.g. chunked Colab uploads) treat any remote object store identically.
export const useBlobStorage=()=>useSupabaseStorage()||useVercelBlob();
export const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
export function sessionDir(id:string){SessionId.parse(id);return path.join(root,'sessions',id);}
export function jobPath(id:string){SessionId.parse(id);return path.join(root,'jobs',`${id}.json`);}

function guessContentType(name:string):string{
  const ext=path.extname(name).toLowerCase();
  const map:Record<string,string>={
    '.json':'application/json',
    '.png':'image/png',
    '.jpg':'image/jpeg',
    '.jpeg':'image/jpeg',
    '.webp':'image/webp',
    '.svg':'image/svg+xml',
    '.glb':'model/gltf-binary',
    '.zip':'application/zip',
    '.3dm':'application/octet-stream',
    '.stl':'model/stl',
  };
  return map[ext]??'application/octet-stream';
}

function normKey(relKey:string):string{
  return relKey.replace(/^\/+/,'').replace(/\\/g,'/');
}

export async function writeStoreFile(relKey:string,data:Buffer|Uint8Array|string,contentType?:string):Promise<void>{
  const key=normKey(relKey);
  const sb=supabaseConfig();
  if(sb){
    const body=typeof data==='string'?data:new Uint8Array(data);
    const res=await fetch(`${sb.url}/storage/v1/object/${encodeURIComponent(sb.bucket)}/${encodeKey(key)}`,{
      method:'POST',
      headers:{
        Authorization:`Bearer ${sb.key}`,
        apikey:sb.key,
        'Content-Type':contentType??guessContentType(key),
        'x-upsert':'true',
      },
      body,
    });
    if(!res.ok)throw new Error(`Supabase Storage write failed (${res.status}): ${(await res.text()).slice(0,240)}`);
    return;
  }
  if(useVercelBlob()){
    try{
      const body=typeof data==='string'?data:Buffer.from(data);
      const res=await put(key,body,{
        access:'public',
        addRandomSuffix:false,
        allowOverwrite:true,
        cacheControlMaxAge:0,
        contentType:contentType??guessContentType(key),
      });
      if(!cachedBlobOrigin&&res.url)cachedBlobOrigin=new URL(res.url).origin;
      return;
    }catch(e){
      if(isBlobUnavailable(e)){blobSuspended=true;console.warn('[store] Vercel Blob unavailable/suspended — falling back to local /tmp storage.');}
      else throw e;
    }
  }
  const full=path.join(root,key);
  await mkdir(path.dirname(full),{recursive:true});
  await writeFile(full,data);
}

export async function readStoreFile(relKey:string):Promise<Buffer>{
  const key=normKey(relKey);
  const sb=supabaseConfig();
  if(sb){
    const res=await fetch(`${sb.url}/storage/v1/object/${encodeURIComponent(sb.bucket)}/${encodeKey(key)}?cb=${Date.now()}`,{
      headers:{Authorization:`Bearer ${sb.key}`,apikey:sb.key},
      cache:'no-store',
    });
    if(res.status===404||res.status===400)throw Object.assign(new Error(`Artifact not found: ${key}`),{code:'ENOENT'});
    if(!res.ok)throw Object.assign(new Error(`Supabase Storage read failed (${res.status}): ${key}`),{code:'ENOENT'});
    return Buffer.from(await res.arrayBuffer());
  }
  if(useVercelBlob()){
    try{
      if(cachedBlobOrigin){
        const direct=await fetch(`${cachedBlobOrigin}/${key}?cb=${Date.now()}`,{cache:'no-store'});
        if(direct.ok)return Buffer.from(await direct.arrayBuffer());
        if(direct.status===404)throw Object.assign(new Error(`Artifact not found: ${key}`),{code:'ENOENT'});
      }
      const {blobs}=await list({prefix:key,limit:10});
      const exact=blobs.find(b=>b.pathname===key);
      if(!exact)throw Object.assign(new Error(`Artifact not found: ${key}`),{code:'ENOENT'});
      if(!cachedBlobOrigin&&exact.url)cachedBlobOrigin=new URL(exact.url).origin;
      const sep=exact.url.includes('?')?'&':'?';
      const res=await fetch(`${exact.url}${sep}cb=${Date.now()}`,{cache:'no-store'});
      if(!res.ok)throw Object.assign(new Error(`Artifact fetch failed (${res.status}): ${key}`),{code:'ENOENT'});
      return Buffer.from(await res.arrayBuffer());
    }catch(e){
      if(isBlobUnavailable(e)){blobSuspended=true;console.warn('[store] Vercel Blob unavailable/suspended — falling back to local /tmp storage.');}
      else throw e;
    }
  }
  return readFile(path.join(root,key));
}

export async function hasStoreFile(relKey:string):Promise<boolean>{
  const key=normKey(relKey);
  const sb=supabaseConfig();
  if(sb){
    const res=await fetch(`${sb.url}/storage/v1/object/${encodeURIComponent(sb.bucket)}/${encodeKey(key)}?cb=${Date.now()}`,{
      method:'GET',
      headers:{Authorization:`Bearer ${sb.key}`,apikey:sb.key,Range:'bytes=0-0'},
      cache:'no-store',
    });
    return res.ok||res.status===206;
  }
  if(useVercelBlob()){
    try{
      if(cachedBlobOrigin){
        const head=await fetch(`${cachedBlobOrigin}/${key}?cb=${Date.now()}`,{method:'HEAD',cache:'no-store'});
        return head.ok;
      }
      const {blobs}=await list({prefix:key,limit:5});
      const found=blobs.find(b=>b.pathname===key);
      if(found&&!cachedBlobOrigin&&found.url)cachedBlobOrigin=new URL(found.url).origin;
      return Boolean(found);
    }catch(e){
      if(isBlobUnavailable(e)){blobSuspended=true;}
      else throw e;
    }
  }
  try{await stat(path.join(root,key));return true;}catch{return false;}
}

export async function listStoreFiles(prefix:string):Promise<string[]>{
  const key=normKey(prefix).replace(/\/+$/,'');
  const sb=supabaseConfig();
  if(sb){
    const res=await fetch(`${sb.url}/storage/v1/object/list/${encodeURIComponent(sb.bucket)}`,{
      method:'POST',
      headers:{Authorization:`Bearer ${sb.key}`,apikey:sb.key,'Content-Type':'application/json'},
      body:JSON.stringify({prefix:key,limit:200,offset:0,sortBy:{column:'name',order:'asc'}}),
    });
    if(!res.ok)return [];
    const items=(await res.json()) as Array<{name:string;id:string|null}>;
    return items.filter(i=>Boolean(i.id)&&i.name&&!i.name.startsWith('.')).map(i=>normKey(key?`${key}/${i.name}`:i.name));
  }
  if(useVercelBlob()){
    try{
      const out:string[]=[];
      let cursor:string|undefined;
      do{
        const res=await list({prefix:key,limit:200,...(cursor?{cursor}:{})});
        for(const b of res.blobs){
          if(!cachedBlobOrigin&&b.url)cachedBlobOrigin=new URL(b.url).origin;
          out.push(b.pathname);
        }
        cursor=res.hasMore?res.cursor:undefined;
      }while(cursor);
      return out;
    }catch(e){
      if(isBlobUnavailable(e)){blobSuspended=true;}
      else throw e;
    }
  }
  const dir=path.join(root,key);
  try{
    const names=await readdir(dir);
    return names.map(n=>normKey(path.posix.join(key,n)));
  }catch{return [];}
}

export async function deleteStoreFile(relKey:string):Promise<void>{
  const key=normKey(relKey);
  const sb=supabaseConfig();
  if(sb){
    await fetch(`${sb.url}/storage/v1/object/${encodeURIComponent(sb.bucket)}`,{
      method:'DELETE',
      headers:{Authorization:`Bearer ${sb.key}`,apikey:sb.key,'Content-Type':'application/json'},
      body:JSON.stringify({prefixes:[key]}),
    }).catch(()=>{});
    return;
  }
  if(useVercelBlob()){
    try{
      const {blobs}=await list({prefix:key,limit:10});
      const exact=blobs.find(b=>b.pathname===key);
      if(exact)await del(exact.url);
      return;
    }catch(e){
      if(isBlobUnavailable(e)){blobSuspended=true;}
      else throw e;
    }
  }
  await unlink(path.join(root,key)).catch(()=>{});
}

export function sessionFileKey(id:string,name:string){SessionId.parse(id);return `sessions/${id}/${name}`;}
export async function readSessionFile(id:string,name:string){return readStoreFile(sessionFileKey(id,name));}
export async function writeSessionFile(id:string,name:string,data:Buffer|Uint8Array|string,contentType?:string){return writeStoreFile(sessionFileKey(id,name),data,contentType);}
export async function hasSessionFile(id:string,name:string){return hasStoreFile(sessionFileKey(id,name));}

export async function readJson<T>(p:string):Promise<T>{return JSON.parse(await readFile(p,'utf8')) as T;}
export async function atomicJson(p:string,data:unknown){
  if(useBlobStorage()){
    const rel=path.relative(root,p);
    await writeStoreFile(rel,JSON.stringify(data,null,2),'application/json');
    return;
  }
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

export async function getSession(id:string):Promise<LabSession>{
  if(useBlobStorage())return JSON.parse((await readSessionFile(id,'session.json')).toString('utf8')) as LabSession;
  return readJson<LabSession>(path.join(sessionDir(id),'session.json'));
}
export async function saveSession(s:LabSession){
  if(useBlobStorage()){await writeSessionFile(s.id,'session.json',JSON.stringify(s,null,2),'application/json');return;}
  await atomicJson(path.join(sessionDir(s.id),'session.json'),s);
}
export async function getJob(id:string):Promise<Job>{
  if(useBlobStorage()){SessionId.parse(id);return JSON.parse((await readStoreFile(`jobs/${id}.json`)).toString('utf8')) as Job;}
  return readJson<Job>(jobPath(id));
}
export async function saveJob(j:Job){
  if(useBlobStorage()){await writeStoreFile(`jobs/${j.id}.json`,JSON.stringify(j,null,2),'application/json');return;}
  await atomicJson(jobPath(j.id),j);
}
export async function jobs():Promise<Job[]>{
  if(useBlobStorage()){
    const keys=(await listStoreFiles('jobs/')).filter(k=>k.endsWith('.json'));
    const loaded=await Promise.all(keys.map(async k=>{try{return JSON.parse((await readStoreFile(k)).toString('utf8')) as Job;}catch{return null;}}));
    return loaded.filter((j):j is Job=>Boolean(j));
  }
  await mkdir(path.join(root,'jobs'),{recursive:true});
  return Promise.all((await readdir(path.join(root,'jobs'))).filter(x=>x.endsWith('.json')).map(x=>readJson<Job>(path.join(root,'jobs',x))));
}
export const assetUrl=(id:string,name:string)=>`/api/assets/${id}/${encodeURIComponent(name)}`;
export async function bridgeToken(){
  const envToken=process.env.JEWEL_BRIDGE_TOKEN?.trim();
  if(envToken)return envToken;
  await mkdir(root,{recursive:true});const p=path.join(root,'bridge-token');
  try {const f=await open(p,'wx');const token=randomBytes(32).toString('hex');await f.writeFile(token);await f.close();return token;}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;return (await readFile(p,'utf8')).trim();}
}
export async function locked<T>(action:()=>Promise<T>):Promise<T>{
  if(useBlobStorage())return action();
  await mkdir(root,{recursive:true});const p=path.join(root,'queue.lock');let acquired=false;
  for(let i=0;i<100;i++){try{const f=await open(p,'wx');await f.close();acquired=true;break;}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;await new Promise(r=>setTimeout(r,30));}}
  if(!acquired)throw new Error('Queue is busy; retry shortly');
  try{return await action();}finally{await unlink(p);}
}
export function publicJob(job:Job){const {leaseId:_,...safe}=job;return safe;}
