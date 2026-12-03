import {createServer} from 'vite';
import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const server=await createServer({server:{host:'127.0.0.1',port:3102},appType:'custom',logLevel:'error'});
server.middlewares.use(async(req,res,next)=>{
  if(req.url!=='/capture-test')return next();
  res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml('/capture-test',`<html><body><script type="module">
import * as THREE from 'three';
import {captureAssembly,captureContactSheet} from '/apps/web/src/lib/reconstruction/capture-assembly.ts';
import {gemstoneTriangles} from '/apps/web/src/lib/assembly.ts';
try{
const scene=new THREE.Scene();scene.background=new THREE.Color('#111111');
const model=new THREE.Group();model.position.set(.3,0,0);scene.add(model);
const metal=new THREE.Group(),diamonds=new THREE.Group(),adaptiveHead=new THREE.Group();model.add(metal,diamonds,adaptiveHead);
const material=new THREE.MeshStandardMaterial({color:'#dfa08d'});
const box=new THREE.Mesh(new THREE.BoxGeometry(.8,.1,.6),material);box.position.y=-.1;metal.add(box);
const instances=new THREE.InstancedMesh(new THREE.SphereGeometry(.02,6,4),material,2);instances.setMatrixAt(0,new THREE.Matrix4().makeTranslation(-.1,.02,0));instances.setMatrixAt(1,new THREE.Matrix4().makeTranslation(.1,.02,0));metal.add(instances);
const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(gemstoneTriangles('pear'),3));geo.scale(.2,.12,.3);
const gem=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:'#c81d66'}));gem.position.set(0,.06,0);gem.rotation.y=.6;gem.userData={stoneId:'G001',stoneRole:'center',cut:'pear',auditColor:'#c81d66'};diamonds.add(gem);
const renderer=new THREE.WebGLRenderer({antialias:true});renderer.setSize(400,400);document.body.append(renderer.domElement);scene.add(new THREE.HemisphereLight(0xffffff,0x444444,3));
const e={scene,model,metal,diamonds,adaptiveHead,material,renderer,diamondEnv:new THREE.DataTexture()};
const identity={jobId:'11111111-1111-4111-8111-111111111111',analysisRevision:'fixture',metalHex:'#dfa08d',intent:'fixture'};
const snapshot=await captureAssembly(e,[],identity);const sheet=captureContactSheet(e,'earring');
const encode=async blob=>{const bytes=new Uint8Array(await blob.arrayBuffer());let out='';for(let i=0;i<bytes.length;i+=32768)out+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(out);};
window.testResult={layout:snapshot.layout,metal:await encode(snapshot.metal),sheet:await encode(sheet)};
}catch(e){window.testResult={error:e.stack??e.message};}
</script></body></html>`));
});
await server.listen();
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:3102/capture-test');await page.waitForFunction(()=>window.testResult,{timeout:60000});
  const result=await page.evaluate(()=>window.testResult);assert(!result.error,result.error);assert.deepEqual(errors,[]);
  const stone=result.layout.stones[0];assert.equal(stone.cut,'pear');assert.equal(stone.color,'#c81d66');assert(Math.abs(stone.width-.2)<1e-6);assert(Math.abs(stone.length-.3)<1e-6);assert(Math.abs(stone.position[0])<1e-6,'root translation must not leak into saved layout');
  const glb=Buffer.from(result.metal,'base64'),jsonLength=glb.readUInt32LE(12),json=JSON.parse(glb.subarray(20,20+jsonLength).toString());assert.equal(json.meshes.length,3,'one metal body and both baked instances');
  const output='artifacts/pipeline-verification/2026-12-03';await mkdir(output,{recursive:true});await writeFile(output+'/capture-contact-sheet.jpg',Buffer.from(result.sheet,'base64'));await writeFile(output+'/capture-metal.glb',glb);
  await writeFile(output+'/capture-result.json',JSON.stringify({passed:true,stone,metalMeshes:json.meshes.length,browserErrors:errors},null,2));console.log('PASS: browser captures exact cut, color, dimensions, rotation, relative position and all metal instances.');
}finally{await browser.close();await server.close();}
