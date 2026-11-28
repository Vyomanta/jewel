import {describe,it,expect} from 'vitest';
import sharp from 'sharp';
import {stonePolygon,type Stone} from './lab-schema';
import {maskSvg} from './diagrams';
import {rawBody} from './http';
const stone:Stone={id:'G001',label:'Center',role:'center',cut:'round',box:[200,300,800,700],contour:[[300,200],[700,200],[700,800],[300,800]],dimensionsMm:{length:null,width:null,depth:null},confidence:.7};
describe('Image-to-mask boundaries',()=>{
  it('shrinks a reviewed contour around its centroid without changing frame',()=>{expect(stonePolygon(stone,.25)).toEqual([[350,275],[650,275],[650,725],[350,725]]);});
  it('keeps fallback masks inside the supplied stone image box',()=>{const points=stonePolygon({...stone,contour:[]},.1);expect(points.length).toBe(20);expect(points.every(([x,y])=>x>=300&&x<=700&&y>=200&&y<=800)).toBe(true);});
  it('cuts transparent stone pixels at the correct location on a non-square photograph',async()=>{
    const raw=await sharp(Buffer.from(maskSvg([stone],400,200,0))).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const alpha=(x:number,y:number)=>raw.data[(y*400+x)*4+3];
    expect(raw.info.width).toBe(400);expect(raw.info.height).toBe(200);
    expect(alpha(200,100)).toBe(0);expect(alpha(20,100)).toBe(255);expect(alpha(200,10)).toBe(255);
  });
  it('bounds a streamed body even when content-length is missing',async()=>{const request=new Request('http://localhost/test',{method:'POST',body:'abcdef'});await expect(rawBody(request,3)).rejects.toThrow('Request too large');});
});
