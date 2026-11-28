import {z} from 'zod';
import {proxyParams,StoneCutSchema,type LabSession,type Stone} from './lab-schema';
import {cutProfile} from './cut-profile';
import {brilliantTriangles} from './solitaire';

const vector=z.tuple([z.number().finite().min(-2).max(2),z.number().finite().min(-2).max(2),z.number().finite().min(-2).max(2)]);
const rotation=z.tuple([z.number().finite().min(-360).max(360),z.number().finite().min(-360).max(360),z.number().finite().min(-360).max(360)]);
export const AssemblySchema=z.object({version:z.literal(1),jobId:z.string().uuid(),analysisRevision:z.string(),
  metalRotation:rotation,stones:z.array(z.object({id:z.string(),cut:StoneCutSchema,
    visible:z.boolean(),color:z.string().regex(/^#[0-9a-f]{6}$/i).default('#f2fbff'),position:vector,rotation, width:z.number().finite().min(.005).max(1.5),length:z.number().finite().min(.005).max(1.5),depth:z.number().finite().min(.005).max(1.5),
    basis:z.enum(['inferred','manual'])})).max(300)});
export type Assembly=z.infer<typeof AssemblySchema>;
export type AssemblyStone=Assembly['stones'][number];

/** Initial layout uses template proportions. It does not register photo pixels to TRELLIS. */
export function initialAssembly(session:LabSession,jobId:string):Assembly{
  const p=proxyParams(session),diameter=p.innerDiameter+2*p.bandThickness;
  return {version:1,jobId,analysisRevision:session.analysisRevision??'',metalRotation:[0,0,0],stones:(session.analysis?.stones??[]).map(s=>{
    const mount=p.mounts?.find(m=>m.id===s.id),width=(mount?.width??s.dimensionsMm.width??1.5)/diameter;
    const length=(mount?.length??s.dimensionsMm.length??width*diameter)/diameter;
    return {id:s.id,cut:s.cut,visible:!!mount,color:'#f2fbff',position:[(mount?.x??0)/diameter,.43+(mount?.z??0)/diameter,0],rotation:[0,0,0],
      width,length,depth:s.dimensionsMm.depth? s.dimensionsMm.depth/diameter:width*.62,basis:'inferred'};
  })};
}

/** Closed idealized crown/girdle/pavilion; facet normals remain sharp. +Y is the table. */
export function gemstoneTriangles(cut:Stone['cut']):number[]{
  if(cut==='round')return brilliantTriangles().map((v,i)=>i%3===1?v/.595:v);
  let outline=cutProfile(cut);
  if(outline.length>24)outline=outline.filter((_,i)=>i%4===0);
  const area=outline.reduce((sum,[x,y],i)=>{const next=outline[(i+1)%outline.length]!;return sum+x*next[1]-next[0]*y;},0);
  if(area<0)outline=[...outline].reverse();
  const steps=['emerald','asscher'].includes(cut)?[[.52,.34],[.8,.22],[1,.025],[1,-.025],[.65,-.25]]:[[.53,.32],[1,.025],[1,-.025]];
  const rings=steps.map(([scale,height])=>outline.map(([x,z])=>[x*scale!/2,height!,z*scale!/2]));
  const triangles:number[]=[];
  const triangle=(a:number[],b:number[],c:number[])=>triangles.push(...a,...b,...c);
  const n=outline.length;
  for(let i=0;i<n;i++){
    const j=(i+1)%n;
    triangle([0,.34,0],rings[0]![j]!,rings[0]![i]!);
    for(let k=0;k<rings.length-1;k++){
      const a=rings[k]![i]!,b=rings[k]![j]!,c=rings[k+1]![i]!,d=rings[k+1]![j]!;
      triangle(a,b,c);triangle(b,d,c);
    }
    triangle(rings.at(-1)![i]!,rings.at(-1)![j]!,[0,-.66,0]);
  }
  return triangles;
}
