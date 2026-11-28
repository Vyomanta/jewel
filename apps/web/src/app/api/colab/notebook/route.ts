import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {bridgeToken} from '@/lib/store';
export const runtime='nodejs';
export async function GET(request:Request){
  const options=new URL(request.url).searchParams;
  if(!options.has('legacy')&&!options.has('direct')&&!options.has('script')){
    const notebook=await readFile(path.resolve(process.cwd(),'../../experiments/trellis/Jewelry_Lab_Pro_Fresh_Start.ipynb'));
    return new Response(notebook,{headers:{'Content-Type':'application/x-ipynb+json','Content-Disposition':'attachment; filename="Jewelry_Lab_Pro_Fresh_Start.ipynb"','Cache-Control':'no-store'}});
  }
  const base=process.env.JEWEL_LOCAL_URL??'http://127.0.0.1:3100';
  const direct=new URL(request.url).searchParams.has('direct');
  const worker=await readFile(path.resolve(process.cwd(),'../../scripts/colab/trellis_worker.py'),'utf8');
  const template=direct?await readFile(path.resolve(process.cwd(),'../../scripts/colab/interactive_runner.py'),'utf8'):await readFile(path.resolve(process.cwd(),'../../scripts/colab/file_runner.py'),'utf8');
  const source=template.replace("WORKER = '__JEWEL_WORKER_SOURCE__'",`WORKER = ${JSON.stringify(worker)}`).replace('__JEWEL_BRIDGE_URL__',`${base}/api/colab`).replace('__JEWEL_BRIDGE_TOKEN__',direct?await bridgeToken():'');
  if(new URL(request.url).searchParams.has('script'))return new Response(source,{headers:{'Content-Type':'text/x-python','Content-Disposition':'attachment; filename="jewel_colab_runner.py"','Cache-Control':'no-store'}});
  const setup=`from google.colab import drive\nfrom pathlib import Path\nimport subprocess\nif not Path('/content/drive/MyDrive').exists():\n    drive.mount('/content/drive')\nroot=Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/colab_setup/2026-11-18')\nif not Path('/content/jewel-mesh-import-report.json').exists():\n    for name in ['colab_t4_base_install.sh','colab_t4_base_probe.sh','colab_t4_install_toolchain.sh','colab_t4_compile_smoke.sh','colab_t4_pin_source.sh','colab_t4_mesh_dependencies.sh']:\n        subprocess.run(['bash',str(root/name)],check=True)\nprint('Ready for the next queued test. Select T4 before setup.')\n`;
  const notebook={nbformat:4,nbformat_minor:5,metadata:{kernelspec:{name:'python3',display_name:'Python 3'},accelerator:'GPU'},cells:[
    {cell_type:'markdown',metadata:{},source:['# Jewelry image lab — one Colab test\nSelect T4. Run setup if needed. In the local app, queue a reconstruction and download its test bundle. Run the last cell and select that ZIP. Colab generates a fresh GLB and downloads a result ZIP; import that result in the same test in the local app. This uses normal file transfer, requires no local-network access, runs one test and stops. It does not host a web server or keep the GPU alive.\n']},
    {cell_type:'code',metadata:{},execution_count:null,outputs:[],source:setup.split('\n').map(x=>x+'\n')},
    {cell_type:'code',metadata:{},execution_count:null,outputs:[],source:source.split('\n').map(x=>x+'\n')}]};
  return Response.json(notebook,{headers:{'Content-Disposition':'attachment; filename="Jewelry_Image_Lab_Colab.ipynb"','Cache-Control':'no-store'}});
}
