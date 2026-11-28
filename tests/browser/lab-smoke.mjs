// Real browser + provider check; no fabricated vision or reconstruction response.
import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const directory=new URL('../../artifacts/web-lab-verification/',import.meta.url);
await mkdir(directory,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1440,height:1050},deviceScaleFactor:1});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
  await page.goto('http://127.0.0.1:3100');
  await page.getByRole('heading',{name:'A closer look at your jewelry.'}).waitFor();
  await page.screenshot({path:new URL('empty-desktop.png',directory).pathname.slice(1),fullPage:true});
  await page.getByLabel('Upload jewelry image').setInputFiles('C:/Users/25002/Desktop/Seshu/rind/rings/ring_solitaire_brilliant_bezel_jens.jpg');
  const analysisResponse=page.waitForResponse(r=>r.url().endsWith('/analyze')&&r.request().method()==='POST',{timeout:180000});
  await page.getByRole('button',{name:'Create image study'}).click();
  const response=await analysisResponse,data=await response.json();
  assert.equal(response.status(),200,JSON.stringify(data));
  assert.equal(data.analysis.category,'ring');assert.equal(data.analysis.stones.length,1,'Controlled solitaire should have one visible stone');
  assert(data.analysis.stones.every(s=>Object.values(s.dimensionsMm).every(v=>v===null)),'Unscaled photograph must not gain fabricated millimeter dimensions');
  await page.getByRole('button',{name:'Study created'}).waitFor({timeout:60000});
  await page.screenshot({path:new URL('study-desktop.png',directory).pathname.slice(1),fullPage:true});
  await page.getByRole('button',{name:'Multi-view & wireframe'}).click();
  await page.getByRole('heading',{name:'Mesh architecture'}).waitFor({timeout:30000});
  await page.screenshot({path:new URL('views-desktop.png',directory).pathname.slice(1),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Mobile page must fit its viewport');
  await page.screenshot({path:new URL('views-mobile.png',directory).pathname.slice(1),fullPage:true});
  await page.setViewportSize({width:1440,height:1050});
  await page.getByRole('button',{name:'Metal 3D',exact:true}).click();
  await page.getByLabel('I reviewed the mask and understand the proxy views contain inferred geometry.').check();
  const queued=page.waitForResponse(r=>r.url().endsWith('/jobs')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Queue metal reconstruction'}).click();
  const jobResponse=await queued,job=await jobResponse.json();assert.equal(jobResponse.status(),202,JSON.stringify(job));
  assert.equal(job.status,'queued');
  await page.screenshot({path:new URL('queued-desktop.png',directory).pathname.slice(1),fullPage:true});
  const result={sessionId:data.id,jobId:job.id,analysisModel:data.analysisModel,gemstoneCount:data.analysis.stones.length,uiPageErrors:errors,vision:'real_request_passed',proxyViews:'real_WebGL_renders_passed',mobileOverflow:false,trellis:'queued_not_yet_run',sessionUrl:`http://127.0.0.1:3100/?session=${data.id}`};
  assert.equal(errors.length,0,errors.join('\n'));await writeFile(new URL('result.json',directory),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
