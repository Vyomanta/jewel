import sharp from 'sharp';
import {GoogleGenAI} from '@google/genai';
import {z} from 'zod';
import {requestVision,visionModelCandidates} from '../vision-request';

type Region = {id:number; left:number; top:number; width:number; height:number; pixels:Int32Array};
type Frame = {width:number; height:number; rgb:Buffer};
export async function readFrame(image:Buffer):Promise<Frame>{
  const {data,info}=await sharp(image,{limitInputPixels:4_194_304}).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true});
  return {width:info.width,height:info.height,rgb:data};
}

// Propose enclosed light regions at native resolution. Metal edges separate neighboring
// seats. A proposal is never a stone classification; the magnified patch must be inspected.
export function enclosedRegions({width,height,rgb}:Frame):Region[]{
  const eligible=new Uint8Array(width*height);
  for(let i=0;i<eligible.length;i++){
    const r=rgb[3*i]!,g=rgb[3*i+1]!,b=rgb[3*i+2]!;
    if(Math.min(r,g,b)>52 && Math.max(r,g,b)-Math.min(r,g,b)<38 && r-b<23)eligible[i]=1;
  }
  const queue=new Int32Array(eligible.length),regions:Region[]=[];
  const scale=Math.min(width,height)/1024;
  for(let start=0;start<eligible.length;start++){
    if(!eligible[start])continue;
    let n=1,x0=width,y0=height,x1=0,y1=0;
    queue[0]=start;eligible[start]=0;
    for(let k=0;k<n;k++){
      const i=queue[k]!,x=i%width,y=Math.floor(i/width);
      x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
      for(const neighbor of [x>0?i-1:-1,x+1<width?i+1:-1,i-width,i+width]){
        if(neighbor>=0&&eligible[neighbor]){eligible[neighbor]=0;queue[n++]=neighbor;}
      }
    }
    const w=x1-x0+1,h=y1-y0+1;
    if(x0===0||y0===0||x1===width-1||y1===height-1||Math.min(w,h)<6*scale||Math.max(w,h)>68*scale||
       n<52*scale*scale||n/(w*h)<0.27||Math.max(w/h,h/w)>4)continue;
    regions.push({id:regions.length+1,left:x0,top:y0,width:w,height:h,pixels:queue.slice(0,n)});
  }
  return regions;
}

// Bitmap labels keep the printed IDs legible on hosts without system fonts.
function numberLabel(id:number){
  const digits=['75557','26227','71747','71717','55711','74717','74757','71111','75757','75717'];
  const rgb=Buffer.alloc(100*23*3,51),chars=String(id),left=50-Math.floor((chars.length*12-3)/2);
  for(let i=0;i<chars.length;i++){
    const glyph=digits[Number(chars[i])]!;
    for(let y=0;y<5;y++)for(let x=0;x<3;x++){
      if(!(Number(glyph[y])&(4>>x)))continue;
      for(let dy=0;dy<3;dy++){
        const start=((y*3+dy+4)*100+left+i*12+x*3)*3;
        rgb.fill(255,start,start+9);
      }
    }
  }
  return rgb;
}

export async function closeupSheet(image:Buffer,frame:Frame,regions:Region[]){
  const cell=104,columns=6,rows=Math.ceil(regions.length/columns);
  const tiles=await Promise.all(regions.map(async(r,index)=>{
    const padding=Math.max(3,Math.round(Math.max(r.width,r.height)*0.19));
    const left=Math.max(0,r.left-padding),top=Math.max(0,r.top-padding);
    const crop=await sharp(image).extract({left,top,width:Math.min(frame.width,r.left+r.width+padding)-left,height:Math.min(frame.height,r.top+r.height+padding)-top})
      .resize(100,80,{fit:'contain',background:'#555'}).png().toBuffer();
    return [{input:crop,left:index%columns*cell,top:Math.floor(index/columns)*cell},
      {input:numberLabel(r.id),raw:{width:100,height:23,channels:3 as const},left:index%columns*cell,top:Math.floor(index/columns)*cell+80}];
  }));
  return sharp({create:{width:columns*cell,height:rows*cell,channels:3,background:'#333'}}).composite(tiles.flat()).jpeg({quality:94}).toBuffer();
}

const IDs=z.object({stones:z.array(z.number().int()),emptySeats:z.array(z.number().int())});
async function classify(sheet:Buffer,ids:number[]){
  const primary=process.env.GEMINI_CRITIC_MODEL||process.env.GEMINI_FALLBACK_MODEL||process.env.GEMINI_MODEL||'gemini-3.5-flash';
  const fallback=primary===process.env.GEMINI_FALLBACK_MODEL?process.env.GEMINI_MODEL:process.env.GEMINI_FALLBACK_MODEL;
  const models=visionModelCandidates(primary,fallback);
  const ai=new GoogleGenAI({apiKey:process.env.GEMINI_API_KEY!,httpOptions:{timeout:35_000,retryOptions:{attempts:1}}});
  return requestVision(async attempt=>{
    const model=models[attempt]!;
    const response=await ai.models.generateContent({model,contents:[{role:'user',parts:[
      {text:'Each numbered macro crop comes from one generated jewelry semi-mount. Classify ONLY the central bounded region in each crop. stones = IDs with visibly faceted residual diamond/crystal, including angular slivers with actual facets. emptySeats = IDs of already empty SMALL drilled seats with a visible metal rim and an unobstructed opening, suitable as visual references. Omit smooth flat metal, engraved texture, specular highlights, uncertain or cropped features, large gaps and background. No extrapolation or count targets. Return two disjoint arrays of the printed integers.'},
      {inlineData:{mimeType:'image/jpeg',data:sheet.toString('base64')}}]}],config:{responseMimeType:'application/json',responseJsonSchema:{type:'object',properties:{stones:{type:'array',items:{type:'integer'}},emptySeats:{type:'array',items:{type:'integer'}}},required:['stones','emptySeats']},temperature:0,maxOutputTokens:2048}});
    let value:unknown;
    try{value=JSON.parse(response.text||'null');}catch{throw Object.assign(new Error('Truncated close-up classification.'),{status:502});}
    const parsed=IDs.safeParse(value);
    if(!parsed.success)throw Object.assign(new Error('Incomplete close-up classification.'),{status:502});
    const result=parsed.data;
    if([...result.stones,...result.emptySeats].some(id=>!ids.includes(id))||result.stones.some(id=>result.emptySeats.includes(id)))throw Object.assign(new Error('Ambiguous IDs in the close-up inspection.'),{status:502});
    return {...result,model,tokens:response.usageMetadata?.totalTokenCount??null};
  },undefined,{hasFallbackModel:models.length>1,maxAttempts:Math.min(2,models.length)});
}

export async function inspectRegions(image:Buffer,frame:Frame,regions:Region[]){
  if(!regions.length||regions.length>240)throw new Error('The image does not have a safely distinguishable set of small enclosed seats.');
  const batches=[];
  for(let i=0;i<regions.length;i+=36)batches.push(regions.slice(i,i+36));
  const results=[];
  for(let i=0;i<batches.length;i+=3){
    results.push(...await Promise.all(batches.slice(i,i+3).map(async batch=>classify(await closeupSheet(image,frame,batch),batch.map(r=>r.id)))));
  }
  return results;
}

// Transfer only pixels INSIDE confirmed stone interiors. The surrounding original
// pixels, including the candidate's prongs and rims, are copied byte-for-byte.
export function transferSeatInteriors(frame:Frame,regions:Region[],stoneIds:number[],seatIds:number[]){
  const output=Buffer.from(frame.rgb), edits:{stone:number;reference:number}[]=[];
  const luminance=(p:number)=>(frame.rgb[p*3]!+frame.rgb[p*3+1]!+frame.rgb[p*3+2]!)/3;
  const donors=regions.filter(r=>{
    if(!seatIds.includes(r.id)||r.width/r.height<0.55||r.width/r.height>1.8||r.pixels.length/(r.width*r.height)<0.55)return false;
    // An open gap can also be white. Require a bright heart and an actual darker inner rim.
    const tones=Array.from(r.pixels,luminance).sort((a,b)=>a-b);
    return tones[Math.floor(tones.length/2)]!>228 && tones[Math.floor(tones.length*0.08)]!<207;
  });
  const rowsOf=(r:Region)=>{
    const rows:number[][]=Array.from({length:r.height},()=>[]);
    for(const p of r.pixels)rows[Math.floor(p/frame.width)-r.top]!.push(p);
    return rows.map(row=>row.sort((a,b)=>a-b));
  };
  for(const r of regions.filter(region=>stoneIds.includes(region.id))){
    const cost=(d:Region)=>Math.abs(Math.log(d.width/r.width))+Math.abs(Math.log(d.height/r.height))+
      0.2*Math.hypot(d.left-r.left,d.top-r.top)/Math.min(frame.width,frame.height);
    const d=donors.slice().sort((a,b)=>cost(a)-cost(b))[0];
    if(!d)continue;
    const targetRows=rowsOf(r),sourceRows=rowsOf(d);
    for(let y=0;y<targetRows.length;y++){
      const target=targetRows[y]!,source=sourceRows[Math.round(y*(d.height-1)/(r.height-1))]!;
      for(let x=0;x<target.length;x++){
        const p=target[x]!,src=source[Math.round(x*(source.length-1)/Math.max(1,target.length-1))]!;
        frame.rgb.copy(output,p*3,src*3,src*3+3);
      }
    }
    edits.push({stone:r.id,reference:d.id});
  }
  return {output,edits};
}
