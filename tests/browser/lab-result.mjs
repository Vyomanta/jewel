import {chromium} from '@playwright/test';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const root=new URL('../../artifacts/web-lab-verification/',import.meta.url);
const first=JSON.parse(await readFile(new URL('result.json',root),'utf8'));
const resultZip=`C:/Users/25002/Downloads/jewelry-result-${first.jobId}.zip`;
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1440,height:1050},deviceScaleFactor:1});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(first.sessionUrl);
 let job=await (await fetch(`http://127.0.0.1:3100/api/jobs/${first.jobId}`)).json();
 if(job.status==='queued'){
  await page.getByRole('button',{name:'Import result ZIP'}).waitFor({timeout:30000});
  const imported=page.waitForResponse(r=>r.url().endsWith('/import')&&r.request().method()==='POST');
  await page.getByLabel('Import Colab result',{exact:true}).setInputFiles(resultZip);
  const response=await imported;job=await response.json();assert.equal(response.status(),200,JSON.stringify(job));
 }
 assert.equal(job.id,first.jobId);assert.equal(job.status,'completed');assert(job.report.glbReloaded);
 await page.getByRole('button',{name:'Download styled GLB'}).waitFor({timeout:45000});
 await page.waitForFunction(()=>!document.querySelector('.viewer-card button.primary')?.disabled,{timeout:45000});
 await page.getByLabel('Metal material',{exact:true}).selectOption('Gold');
 await page.getByLabel('Studio lighting',{exact:true}).selectOption('Dramatic');
 await page.screenshot({path:new URL('metal-desktop.png',root).pathname.slice(1),fullPage:true});
 const downloaded=page.waitForEvent('download');await page.getByRole('button',{name:'Download styled GLB'}).click();const file=await downloaded;await file.saveAs(new URL('styled-metal.glb',root).pathname.slice(1));
 const bytes=await readFile(new URL('styled-metal.glb',root));assert.equal(bytes.toString('ascii',0,4),'glTF');assert.equal(bytes.readUInt32LE(8),bytes.length);
 const jsonLength=bytes.readUInt32LE(12),gltf=JSON.parse(bytes.toString('utf8',20,20+jsonLength));assert(gltf.extensionsUsed.includes('KHR_lights_punctual'),'Styled export must preserve studio punctual lights');assert(gltf.materials.some(m=>m.pbrMetallicRoughness?.metallicFactor===1));
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));await page.screenshot({path:new URL('metal-mobile.png',root).pathname.slice(1),fullPage:true});
 // Re-importing an already completed result must not overwrite it or create a fresh success.
 const form=new FormData();form.append('result',new File([await readFile(resultZip)],'duplicate.zip',{type:'application/zip'}));const duplicate=await fetch(`http://127.0.0.1:3100/api/jobs/${first.jobId}/import`,{method:'POST',body:form});assert.equal(duplicate.status,400);
 assert.equal(errors.length,0,errors.join('\n'));
 const final={...first,trellis:'real_fresh_inference_passed',resultImport:'matched_photo_revision_lease_and_checksum',viewer:'real_GLB_loaded',lighting:'Gold and Dramatic controls exercised',styledExport:'valid_GLB_with_KHR_lights_punctual',duplicateResultRejected:true,uiPageErrors:errors,report:job.report};await writeFile(new URL('result.json',root),JSON.stringify(final,null,2));console.log(JSON.stringify({sessionId:first.sessionId,jobId:first.jobId,inferenceSeconds:job.report.inferenceSeconds,faces:job.report.faces,components:job.report.components,watertight:job.report.watertight,viewer:'passed',styledGLB:'passed',mobileOverflow:false,duplicateResultRejected:true},null,2));
}finally{await browser.close();}
