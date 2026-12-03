import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {validatePlacedAssembly} from './verified-assembly';
import {AnalysisSchema} from '../lab-schema';
import type {PlacedStone3D} from './stone-placement';

const analysis=AnalysisSchema.parse({category:'earring',title:'Stud',summary:'One round diamond stud',quality:{suitable:true,reasons:[]},ring:{bandWidthMm:null,bandThicknessMm:null,profile:'',settingType:'prong',prongCount:4},stones:[{id:'G001',label:'Diamond',role:'center',cut:'round',box:[200,200,800,800],contour:[],dimensionsMm:{length:null,width:null,depth:null},confidence:.9}],parts:[],warnings:[]});
const stone=():PlacedStone3D=>({id:'G001',role:'center',cut:'round',position:[0,.12,0],normal:[0,1,0],width:.25,length:.25,depth:.2,color:'#f4fbff',surfaceSnapped:true,placementBasis:'observed'});
describe('verified assembly uses actual mesh support and reviewed identities',()=>{
  const metal=new THREE.Group();metal.add(new THREE.Mesh(new THREE.BoxGeometry(1,.2,1)));
  it('accepts a supported stone, rejects a floating stone despite client snapped=true',()=>{
    expect(validatePlacedAssembly([stone()],analysis,metal).quality.gate3Pass).toBe(true);
    const floating=stone();floating.position=[0,4,0];
    expect(validatePlacedAssembly([floating],analysis,metal).quality.gate3Pass).toBe(false);
  });
  it('rejects missing, duplicate, and unexplained gemstones',()=>{
    expect(validatePlacedAssembly([],analysis,metal).defects).toContain('Missing gemstone G001');
    expect(validatePlacedAssembly([stone(),stone()],analysis,metal).quality.gate3Pass).toBe(false);
    const extra=stone();extra.id='fake';
    expect(validatePlacedAssembly([stone(),extra],analysis,metal).defects).toContain('Unexplained gemstone fake');
  });
  it('allows a genuinely stone-free design without inventing diamonds',()=>{
    expect(validatePlacedAssembly([],{...analysis,stones:[]},metal).quality.gate3Pass).toBe(true);
  });
  it('supports a center diamond seated inside an open hollow 4-prong basket with diagonal corner prongs',()=>{
    const hollowBasket=new THREE.Group();
    for(const [px,pz] of [[-0.11,-0.11],[0.11,-0.11],[-0.11,0.11],[0.11,0.11]]){
      const prong=new THREE.Mesh(new THREE.BoxGeometry(0.05,0.22,0.05));
      prong.position.set(px,0,pz);
      hollowBasket.add(prong);
    }
    const seated=stone();
    seated.position=[0,0.08,0];
    expect(validatePlacedAssembly([seated],analysis,hollowBasket).quality.gate3Pass).toBe(true);
    const floatingAbove=stone();
    floatingAbove.position=[0,0.9,0];
    expect(validatePlacedAssembly([floatingAbove],analysis,hollowBasket).quality.gate3Pass).toBe(false);
  });
  it('does not falsely fail when Pass-2 duplicates a center box or zone-packs pave stones',()=>{
    const multi=AnalysisSchema.parse({
      category:'ring',title:'Halo',summary:'Oval halo ring',quality:{suitable:true,reasons:[]},
      ring:{bandWidthMm:2,bandThicknessMm:1.8,profile:'round',settingType:'prong',prongCount:4},
      stones:[
        {id:'G001',label:'Center',role:'center',cut:'oval',box:[300,300,700,700],contour:[],dimensionsMm:{length:null,width:null,depth:null},confidence:.95},
        {id:'G002',label:'Center crop dup',role:'center',cut:'oval',box:[305,305,695,695],contour:[],dimensionsMm:{length:null,width:null,depth:null},confidence:.9},
        {id:'G003',label:'Halo',role:'halo',cut:'round',box:[250,250,310,310],contour:[],dimensionsMm:{length:null,width:null,depth:null},confidence:.85},
      ],
      parts:[],warnings:[],
    });
    const centerPlaced:PlacedStone3D={...stone(),id:'G001',cut:'oval'};
    const packedHalo:PlacedStone3D={...stone(),id:'H_0',role:'halo',position:[0.25,0.12,0],width:0.08,length:0.08,depth:0.06};
    const res=validatePlacedAssembly([centerPlaced,packedHalo],multi,metal);
    expect(res.defects).toEqual([]);
    expect(res.quality.gate3Pass).toBe(true);
  });
});
