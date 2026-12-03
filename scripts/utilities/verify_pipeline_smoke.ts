/** Real provider smoke check on preserved evidence. No GPU generation and no production job mutation. */
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {AnalysisSchema} from '../../apps/web/src/lib/lab-schema';
import {analysisOverlay,verifyAnalysis,verifyMetal3d} from '../../apps/web/src/lib/vision/stage-verify';

const env=await readFile('apps/web/.env.local','utf8');
for(const line of env.split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);if(m&&!process.env[m[1]!])process.env[m[1]!]=m[2]!.replace(/^['"]|['"]$/g,'');}
const source=path.resolve('artifacts/full-4gate-run/2026-11-27/02_halo_oval_pave');
const out=path.resolve('artifacts/pipeline-verification/2026-12-03');await mkdir(out,{recursive:true});
const original=await readFile(path.join(source,'01_original.jpg'));
const analysis=AnalysisSchema.parse(JSON.parse(await readFile(path.join(source,'04_analysis.json'),'utf8')));
const overlay=await analysisOverlay(original,analysis);await writeFile(path.join(out,'analysis-overlay.png'),overlay);
const runs=await Promise.allSettled([
  verifyAnalysis(original,overlay,analysis),
  verifyMetal3d(original,await readFile(path.join(source,'02_semimount_gate1.png')),await readFile(path.join(out,'metal-proof.png')),'ring',JSON.parse(await readFile(path.join(out,'current-integrity.json'),'utf8'))),
]);
const records=runs.map((r,i)=>({stage:i===0?'analysis':'metal3d',...(r.status==='fulfilled'?{verdict:r.value}:{error:String(r.reason)})}));
await writeFile(path.join(out,'live-vision-smoke.json'),JSON.stringify(records,null,2));
console.log(JSON.stringify(records.map(r=>({stage:r.stage,...('verdict' in r?{pass:r.verdict!.pass,score:r.verdict!.totalScore,defects:r.verdict!.defects,usage:r.verdict!.usage}:{error:r.error})})),null,2));
