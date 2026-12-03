import sharp from 'sharp';
import type {LabSession} from '../lab-schema';

/** Same normalized primary-piece crop used by the worker; the original stays immutable. */
export async function primaryEvidence(session:LabSession,image:Buffer):Promise<Buffer>{
  const box=session.analysis?.jewelry?.hasPairedItem?session.analysis.photoContext?.ringBox:null;
  if(!box)return image;
  const meta=await sharp(image).metadata();const w=meta.width!,h=meta.height!;
  const left=Math.max(0,Math.min(w-1,Math.floor(box[1]*w/1000))),top=Math.max(0,Math.min(h-1,Math.floor(box[0]*h/1000)));
  const right=Math.max(left+1,Math.min(w,Math.ceil(box[3]*w/1000))),bottom=Math.max(top+1,Math.min(h,Math.ceil(box[2]*h/1000)));
  return sharp(image).extract({left,top,width:right-left,height:bottom-top}).png().toBuffer();
}
