/** Start the ordinary automatic relay; never pin a job or stop after one image. */
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
const root=fileURLToPath(new URL('../../',import.meta.url));
const read=async name=>{try{return JSON.parse(await readFile(path.join(root,'artifacts/colab-relay',name),'utf8'));}catch{return {};}};
const saved=await read('launch-config.json'),connection=await read('connection.json');
const notebook=new URL(process.argv[2]||saved.notebookUrl||connection.url||'https://colab.research.google.com/drive/1U1U-Tm_TncgvKz1PgKBZRmWsnC3mRqNu');
if(notebook.protocol!=='https:'||notebook.hostname!=='colab.research.google.com'||!notebook.pathname.startsWith('/drive/'))throw new Error('Use the saved Colab Drive notebook URL.');
notebook.hash='';
const candidates=[process.env.JEWEL_RELAY_PYTHON,saved.python,path.join(root,'.venv/Scripts/python.exe'),
  process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'uv/cache/archive-v0/DNy8_b2l-7FBVj85/Scripts/python.exe'),'python'].filter(Boolean);
const python=candidates.find(candidate=>{const result=spawnSync(candidate,['-c','import colab_mcp; import mcp'],{windowsHide:true,timeout:10000,stdio:'ignore'});return result.status===0;});
if(!python)throw new Error('Colab MCP Python environment not found. Set JEWEL_RELAY_PYTHON to its Python executable.');
console.log('Starting automatic Colab transfer for reviewed uploads. Leave the prepared notebook open.');
const child=spawn(python,['scripts/utilities/colab_relay.py','--notebook-url',notebook.toString()],{cwd:root,stdio:'inherit',windowsHide:true});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('exit',code=>{process.exitCode=code??1;});
