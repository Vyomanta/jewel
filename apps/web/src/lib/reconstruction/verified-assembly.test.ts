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
});
