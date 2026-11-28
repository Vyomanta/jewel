import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {cutProfile,cutOutlineSvg} from './cut-profile';
import {StoneSchema,proxyParams,type LabSession,type Stone} from './lab-schema';
import {buildProxy} from './proxy';
describe('cut evidence and inferred mounting proxy',()=>{
  it('distinguishes cushion, pear and round outlines without inventing facet edges',()=>{
    expect(cutProfile('cushion')).not.toEqual(cutProfile('round'));
    expect(cutProfile('pear')).not.toEqual(cutProfile('round'));
    for(const cut of StoneSchema.shape.cut.options){expect(cutProfile(cut).length).toBeGreaterThanOrEqual(4);expect(cutProfile(cut).flat().every(Number.isFinite)).toBe(true);}
    expect(cutOutlineSvg('pear',0,0,1,1)).toContain('data-cut="pear"');
  });
  it('builds metal allowances for a cushion and two pear shoulders, while flagging an unsupported accent',()=>{
    const stone=(id:string,role:Stone['role'],cut:Stone['cut'],box:Stone['box']):Stone=>({id,role,cut,box,contour:[],label:id,dimensionsMm:{length:null,width:null,depth:null},confidence:.7});
    const session:LabSession={id:'test',createdAt:'',imageUrl:'',originalUrl:'',width:800,height:800,sha256:'',referenceDiameter:null,analysis:{category:'ring',title:'',summary:'',quality:{suitable:true,reasons:[]},ring:{bandWidthMm:null,bandThicknessMm:null,profile:'',settingType:'prong',prongCount:4},parts:[],warnings:[],stones:[stone('G001','center','cushion',[100,100,500,500]),stone('G002','shoulder','pear',[50,500,250,650]),stone('G003','shoulder','pear',[500,50,700,200]),stone('G004','accent','round',[800,800,830,830])]}};
    const params=proxyParams(session);expect(params.mounts?.map(m=>m.cut)).toEqual(['cushion','pear','pear']);expect(params.omittedStoneIds).toEqual(['G004']);
    const {group,material}=buildProxy(params);expect(group.children.filter(c=>c.name.includes('mounting rail'))).toHaveLength(3);
    group.traverse(o=>{if(o instanceof THREE.Mesh){expect(Array.from(o.geometry.attributes.position!.array).every(Number.isFinite)).toBe(true);expect(o.name).not.toMatch(/diamond geometry|gemstone mesh/i);o.geometry.dispose();}});material.dispose();
    expect(session.analysis!.stones.every(s=>s.dimensionsMm.width===null)).toBe(true);
  });
});
