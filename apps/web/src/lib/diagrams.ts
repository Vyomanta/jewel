import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type {LabSession,Stone} from './lab-schema';
import {stonePolygon} from './lab-schema';
import {assetUrl,sessionDir,hash} from './store';
import {cutOutlineSvg} from './cut-profile';
import {buildMetalSeatConditioning} from './vision/metal-conditioning';
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const frame=(body:string,width=1000,height=1000)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${body}</svg>`;
const normalized=(body:string,width:number,height:number)=>frame(body).replace('width="1000" height="1000" viewBox',`width="${width}" height="${height}" viewBox`);
export function maskSvg(stones:Stone[],width:number,height:number,inset:number){return normalized(`<defs><mask id="cut"><rect width="1000" height="1000" fill="white"/>${stones.map(s=>`<polygon points="${stonePolygon(s,inset).map(p=>p.join(',')).join(' ')}" fill="black"/>`).join('')}</mask></defs><rect width="1000" height="1000" fill="white" mask="url(#cut)"/>`,width,height);}
export async function diagrams(session:LabSession){
  const a=session.analysis!;const directory=sessionDir(session.id);
  const image=(await readFile(path.join(directory,'reference.png'))).toString('base64');
  const annotations=[...a.parts.map(p=>({...p,color:'#468574'})),...a.stones.map(s=>({...s,color:'#ac753b'}))].map(p=>{
    const [y0,x0,y1,x1]=p.box;
    return `<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" rx="4" fill="none" stroke="${p.color}" stroke-width="3"/><text x="${x0+4}" y="${Math.max(18,y0-7)}" font-family="Arial" font-size="18" font-weight="bold" fill="${p.color}" stroke="white" stroke-width="3" paint-order="stroke">${esc(p.id+' · '+p.label)}</text>`;
  }).join('');
  const overlay=normalized(`<rect width="1000" height="1000" fill="#faf8f4"/><image href="data:image/png;base64,${image}" width="1000" height="1000" preserveAspectRatio="none"/>${annotations}`,session.width,session.height);
  const lines=a.parts.map(p=>p.curve.length>=2?`<polyline points="${p.curve.map(t=>t.join(',')).join(' ')}" fill="none" stroke="#468574" stroke-width="4"/>`:`<rect x="${p.box[1]}" y="${p.box[0]}" width="${p.box[3]-p.box[1]}" height="${p.box[2]-p.box[0]}" fill="none" stroke="#8aa196" stroke-dasharray="8 6" stroke-width="2"/>`).join('');
  const stoneContours=a.stones.map(s=>`<polygon points="${stonePolygon(s).map(p=>p.join(',')).join(' ')}" stroke="#b28b50" fill="#f5e9d5" fill-opacity=".5" stroke-width="3"/><text x="${s.box[1]}" y="${Math.max(20,s.box[0]-8)}" font-size="20" font-family="Arial" fill="#82653c">${esc(s.id)}</text>`).join('');
  const structure=normalized(`<rect width="1000" height="1000" fill="#faf8f4"/>${lines}${stoneContours}<text x="30" y="970" font-size="18" font-family="Arial" fill="#777">Visible 2D contours and part regions · not hidden 3D geometry</text>`,session.width,session.height);
  const rows=Math.max(1,a.stones.length),height=Math.max(350,100+rows*130);
  const crops=await Promise.all(a.stones.map(async s=>{
    const left=Math.min(session.width-1,Math.floor(s.box[1]/1000*session.width)),top=Math.min(session.height-1,Math.floor(s.box[0]/1000*session.height));
    const width=Math.max(1,Math.min(session.width-left,Math.ceil((s.box[3]-s.box[1])/1000*session.width))),height=Math.max(1,Math.min(session.height-top,Math.ceil((s.box[2]-s.box[0])/1000*session.height)));
    return (await sharp(path.join(directory,'reference.png')).extract({left,top,width,height}).resize(96,96,{fit:'contain',background:'#faf8f4'}).png().toBuffer()).toString('base64');
  }));
  const sizes=frame(`<rect width="1000" height="${height}" fill="#faf8f4"/><text x="35" y="45" font-size="24" font-family="Arial" fill="#333">Gemstone size &amp; shape study</text>${a.stones.map((s,i)=>{
    const y=105+i*130;const [y0,x0,y1,x1]=s.box;const ratio=(x1-x0)/(y1-y0);
    const rx=Math.min(46,46*ratio),ry=Math.min(46,46/ratio);
    const outline=cutOutlineSvg(s.cut,100,y,rx,ry);
    const dims=s.dimensionsMm.length&&s.dimensionsMm.width?`${s.dimensionsMm.length} × ${s.dimensionsMm.width} mm · estimated`:`${Math.round((x1-x0)/1000*session.width)} × ${Math.round((y1-y0)/1000*session.height)} px · physical size unknown`;
    return `<g fill="none" stroke="#b28b50" stroke-width="2">${outline}</g><image x="810" y="${y-48}" width="96" height="96" href="data:image/png;base64,${crops[i]}"/><text x="190" y="${y-20}" font-size="22" font-family="Arial" fill="#333">${esc(s.id+' · '+s.cut+' · '+s.role)}</text><text x="190" y="${y+15}" font-size="20" font-family="Arial" fill="#777">${esc(dims)}</text><text x="190" y="${y+43}" font-size="16" font-family="Arial" fill="#888">${esc(s.label)} · model confidence ${Math.round(s.confidence*100)}%</text>`;
  }).join('')}${!a.stones.length?'<text x="35" y="120" font-size="22" font-family="Arial" fill="#777">No gemstones detected with this image.</text>':''}`,1000,height);
  const assets=[['annotations.svg',overlay,'Component map','Gemini-detected regions on your photograph'],['structure.svg',structure,'Architectural study','Visible contours and structural part regions'],['gemstones.svg',sizes,'Gemstone study','Detected cuts, roles and size evidence']] as const;
  for(const [name,svg] of assets)await writeFile(path.join(/* turbopackIgnore: true */ directory,name),svg);
  // Candidate mask previews: transparent cutout + prong-safe recessed metal-seat preview.
  const refBuffer=await readFile(path.join(directory,'reference.png'));
  const mask=await sharp(Buffer.from(maskSvg(a.stones,session.width,session.height,0.08))).png().toBuffer();
  await sharp(refBuffer).ensureAlpha().composite([{input:mask,blend:'dest-in'}]).png().toFile(path.join(directory,'metal-mask-preview.png'));
  const seat=await buildMetalSeatConditioning(refBuffer,session.width,session.height,a.stones,a.ring.settingType);
  await writeFile(path.join(directory,'metal-seat-preview.png'),seat.png);
  return assets.map(([name,svg,title,detail])=>({name:title,url:`${assetUrl(session.id,name)}?v=${hash(svg).slice(0,16)}`,detail}));
}
