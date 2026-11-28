import {z} from 'zod';
export class HttpError extends Error {
  constructor(message:string,public readonly status:number){super(message);}
}
export function failure(error:unknown){
  if(error instanceof HttpError)return Response.json({error:error.message},{status:error.status});
  if(error instanceof z.ZodError)return Response.json({error:'Invalid request or component data.',details:error.issues.map(i=>i.message)},{status:400});
  if((error as NodeJS.ErrnoException)?.code==='ENOENT')return Response.json({error:'Session or artifact not found.'},{status:404});
  return Response.json({error:error instanceof Error?error.message:'Operation failed.'},{status:400});
}
export async function rawBody(request:Request,max=1024*1024){
  if(Number(request.headers.get('content-length')??0)>max)throw new Error('Request too large.');
  const reader=request.body?.getReader();if(!reader)throw new Error('Missing request body.');
  const chunks:Uint8Array[]=[];let total=0;
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw new Error('Request too large.');}chunks.push(value);}
  return Buffer.concat(chunks);
}
export async function body(request:Request,max=1024*1024){return JSON.parse((await rawBody(request,max)).toString('utf8')) as unknown;}
