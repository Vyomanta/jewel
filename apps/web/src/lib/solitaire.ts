import * as THREE from 'three';
import {Brush, Evaluator, ADDITION, SUBTRACTION} from 'three-bvh-csg';
import {z} from 'zod';
import type {LabSession} from './lab-schema';

export const SolitaireSchema=z.object({version:z.literal(1),innerDiameter:z.number().min(12).max(26),
  bandWidth:z.number().min(3).max(7),bandThickness:z.number().min(1.4).max(3),
  stoneDiameter:z.number().min(4).max(8),bezelThickness:z.number().min(.3).max(.75),
  finish:z.enum(['Platinum','Yellow gold','Rose gold']),roughness:z.number().min(.08).max(.4),
  showStone:z.boolean(),view:z.enum(['three-quarter','front','side']),
  physicalScaleKnown:z.literal(false)});
export type SolitaireDesign=z.infer<typeof SolitaireSchema>;
export function supportsSolitaire(session:LabSession){const a=session.analysis;return a?.category==='ring'&&a.ring.settingType==='bezel'&&a.stones.length===1&&a.stones[0]?.cut==='round';}
export function initialSolitaire(session:LabSession):SolitaireDesign{
  return {version:1,innerDiameter:Math.max(12,Math.min(26,session.referenceDiameter??18)),bandWidth:4.6,
    bandThickness:1.9,stoneDiameter:6.2,bezelThickness:.42,finish:'Platinum',roughness:.18,
    showStone:true,view:'three-quarter',physicalScaleKnown:false};
}

/** Flat table, explicit crown/star/bezel/girdle/pavilion faces. +Y is the table.
 * An idealized brilliant-style design, not a cut certification or optical simulation. */
export function brilliantTriangles():number[]{
  const out:number[]=[],tau=Math.PI*2;
  const ring=(n:number,r:number,y:number,offset=0)=>Array.from({length:n},(_,i)=>new THREE.Vector3(r*Math.cos(tau*i/n+offset),y,r*Math.sin(tau*i/n+offset)));
  const table=ring(8,.28,.165),stars=ring(8,.38,.165*(.5-.38*Math.cos(Math.PI/8))/.22,Math.PI/8);
  const girdle=ring(32,.5,0),lower=ring(32,.5,-.012),pavilion=ring(8,.29,-.25),culet=new THREE.Vector3(0,-.43,0);
  const tri=(a:THREE.Vector3,b:THREE.Vector3,c:THREE.Vector3)=>{
    const normal=new THREE.Vector3().crossVectors(b.clone().sub(a),c.clone().sub(a));
    const radial=a.clone().add(b).add(c).multiplyScalar(1/3).sub(new THREE.Vector3(0,-.1,0));
    if(normal.dot(radial)<0)[b,c]=[c,b];out.push(...a.toArray(),...b.toArray(),...c.toArray());
  };
  for(let i=0;i<8;i++){
    const j=(i+1)%8,k=i*4;
    tri(new THREE.Vector3(0,.165,0),table[j]!,table[i]!);
    tri(table[i]!,table[j]!,stars[i]!);
    const previous=stars[(i+7)%8]!;
    tri(table[i]!,previous,girdle[k]!);tri(table[i]!,girdle[k]!,stars[i]!);
    for(let q=0;q<4;q++){
      const a=(k+q)%32,b=(a+1)%32;
      tri(stars[i]!,girdle[a]!,girdle[b]!);
      tri(girdle[a]!,lower[a]!,lower[b]!);tri(girdle[a]!,lower[b]!,girdle[b]!);
      tri(pavilion[i]!,lower[a]!,lower[b]!);
    }
    tri(pavilion[i]!,pavilion[j]!,lower[(k+4)%32]!);
    tri(culet,pavilion[i]!,pavilion[j]!);
  }
  return out;
}

export function gemstoneGeometry(){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(brilliantTriangles(),3));g.computeVertexNormals();return g;}

function lathe(points:THREE.Vector2[]){
  // All Boolean operands need outward winding, including the shank's closed
  // inner/outer profile. A reversed shank turns a cut into an invalid complement.
  const area=points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length]!;return sum+p.x*q.y-q.x*p.y;},0);
  const g=new THREE.LatheGeometry(area<0?[...points].reverse():points,128);g.clearGroups();return g;
}
export function designDimensions(d:SolitaireDesign){const inner=d.innerDiameter/2,outer=inner+d.bandThickness;
  const girdle=inner+.43*d.stoneDiameter+.5;
  return {inner,outer,girdle,table:girdle+.165*d.stoneDiameter,culet:girdle-.43*d.stoneDiameter,clearance:.1};}

/** Smooth band + unioned bezel minus a pavilion cavity. Generated in assumed mm.
 * One named metal object and one named gemstone; source TRELLIS geometry is untouched. */
export function buildSolitaire(d:SolitaireDesign,stoneId='G001'){
  const p=SolitaireSchema.parse(d),{inner,outer,girdle,table,culet,clearance}=designDimensions(p),w=p.bandWidth/2;
  const profile=new THREE.Shape();
  profile.moveTo(inner,-w+.3);profile.lineTo(inner,w-.3);
  profile.quadraticCurveTo(inner,w,inner+.3,w);
  profile.bezierCurveTo(outer-.55,w,outer,w*.65,outer,0);
  profile.bezierCurveTo(outer,-w*.65,outer-.55,-w,inner+.3,-w);
  profile.quadraticCurveTo(inner,-w,inner,-w+.3);
  const band=new Brush(lathe(profile.getSpacedPoints(48)));band.updateMatrixWorld();
  const r=p.stoneDiameter/2,wall=p.bezelThickness,bottom=inner+.1,top=girdle+.10;
  // The bezel's axis is +Z, while the shank's finger axis is +Y.
  const shellProfile=new THREE.Shape();shellProfile.moveTo(0,bottom);
  shellProfile.lineTo(r+wall*.85,bottom);
  shellProfile.bezierCurveTo(r+wall+.18,bottom+.35,r+wall+.12,top-.25,r+wall,top-.06);
  shellProfile.quadraticCurveTo(r+wall-.03,top,r+wall-.1,top);
  shellProfile.lineTo(0,top);shellProfile.closePath();
  const shell=new Brush(lathe(shellProfile.getSpacedPoints(24)));shell.rotation.x=Math.PI/2;shell.updateMatrixWorld();
  const evaluator=new Evaluator();evaluator.useGroups=false;evaluator.attributes=['position','normal'];
  const union=evaluator.evaluate(band,shell,ADDITION);union.updateMatrixWorld();
  // Clearance follows the pavilion envelope. The cutter opens into the finger bore.
  const cavityPoints=[new THREE.Vector2(0,inner-.4),new THREE.Vector2(.2,inner-.4),
    new THREE.Vector2(.2,culet-.08),new THREE.Vector2(.29*p.stoneDiameter+clearance,girdle-.25*p.stoneDiameter),
    new THREE.Vector2(r+clearance,girdle-.012*p.stoneDiameter),new THREE.Vector2(r+clearance,table+.5),
    new THREE.Vector2(0,table+.5),new THREE.Vector2(0,inner-.4)];
  const cutter=new Brush(lathe(cavityPoints));cutter.rotation.x=Math.PI/2;cutter.updateMatrixWorld();
  const result=evaluator.evaluate(union,cutter,SUBTRACTION);
  const metal=new THREE.Mesh(result.geometry,new THREE.MeshPhysicalMaterial({color:0xd7d9dc,metalness:1,roughness:p.roughness,clearcoat:.18,clearcoatRoughness:.12}));
  metal.name='Metal — domed band and hollow bezel';metal.userData={role:'metal',source:'photo-guided procedural reconstruction',physicalScaleKnown:false};
  const stone=new THREE.Mesh(gemstoneGeometry(),new THREE.MeshPhysicalMaterial({color:0xf8fbff,metalness:0,roughness:.018,transmission:1,ior:2.417,thickness:p.stoneDiameter*.5,dispersion:.15,envMapIntensity:1.2}));
  stone.name=`Gemstone ${stoneId} — separate brilliant-style diamond`;stone.rotation.x=Math.PI/2;stone.scale.setScalar(p.stoneDiameter);stone.position.z=girdle;stone.visible=p.showStone;
  stone.userData={role:'gemstone',stoneId,cut:'round',source:'procedural faceted geometry',physicalScaleKnown:false};
  const assembly=new THREE.Group();assembly.name='Refined solitaire — inferred design preview';assembly.add(metal,stone);
  assembly.userData={source:'photo-guided procedural design; not a new TRELLIS inference',units:'assumed millimeters',physicalScaleKnown:false,manufacturingReady:false,design:p,
    dimensions:{...designDimensions(p),clearanceBasis:'nominal radial clearance; mechanical fit unvalidated'},sourceMeshModified:false};
  for(const g of [band.geometry,shell.geometry,union.geometry,cutter.geometry])if(g!==result.geometry)g.dispose();
  return {assembly,metal,stone};
}
