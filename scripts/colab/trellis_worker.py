import base64, hashlib, inspect, json, os, shutil, subprocess, sys, time, traceback
from pathlib import Path
root=Path(sys.argv[1]);job=json.loads((root/'request.json').read_text());report={'status':'initializing','mode':job['mode'],'manufacturingReady':False,'physicalScaleKnown':False}
def save(stage):
 report['stage']=stage;(root/'result.json').write_text(json.dumps(report,indent=2));print(stage,flush=True)
try:
 if job['mode']=='single':
  for stone in job['stones']:
   points=stone.get('contour',[])
   if len(points)>=3:
    y0,x0,y1,x1=stone['box'];mx=(x1-x0)*.12;my=(y1-y0)*.12
    outside=sum(x<x0-mx or x>x1+mx or y<y0-my or y>y1+my for x,y in points)
    if outside/len(points)>.2:raise ValueError(stone['id']+': removal contour is outside the gemstone box; review the mask before inference')
 save('Checking the pinned TRELLIS environment')
 source=Path('/content/jewel-trellis-src');expected='193e0502b5cb3eb5997ec457d5340e95d09b158e'
 commit=subprocess.check_output(['git','-C',str(source),'rev-parse','HEAD'],text=True).strip()
 assert commit==expected,'TRELLIS checkout differs from the verified version'
 assert not subprocess.check_output(['git','-C',str(source),'status','--porcelain'],text=True).strip(),'TRELLIS source has unreviewed modifications'
 project=Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD')
 manifest=json.loads((project/'trellis_cache/checkpoint_manifest.json').read_text())
 assert manifest['repo']=='microsoft/TRELLIS-image-large' and manifest['revision']=='25e0d31ffbebe4b5a97464dd851910efc3002d96'
 checkpoint=Path('/content/jewel-checkpoint');marker=checkpoint/'.verified-revision'
 if not marker.exists():
  save('Staging and checking model files')
  checkpoint.mkdir(exist_ok=True)
  for item in manifest['files']:
   rel=Path(item['path']);assert not rel.is_absolute() and '..' not in rel.parts
   target=checkpoint/rel;target.parent.mkdir(parents=True,exist_ok=True)
   if not target.exists():shutil.copy2(Path(manifest['checkpoint_path'])/rel,target)
   digest=hashlib.sha256()
   with target.open('rb') as f:
    for block in iter(lambda:f.read(8*1024*1024),b''):digest.update(block)
   assert target.stat().st_size==item['bytes'] and digest.hexdigest()==item['sha256'],str(rel)
  marker.write_text(manifest['revision'])
 assert marker.read_text()==manifest['revision']
 import numpy as np
 import torch,rembg,trimesh
 from PIL import Image,ImageDraw
 from trellis.pipelines import TrellisImageTo3DPipeline
 assert torch.cuda.is_available(),'Select a T4 GPU runtime before running this cell'
 report.update(sourceCommit=commit,checkpointRevision=manifest['revision'],torch=torch.__version__,cuda=torch.version.cuda,gpu=torch.cuda.get_device_name(0),runMultiImage=callable(getattr(TrellisImageTo3DPipeline,'run_multi_image',None)),pipelineSource=inspect.getfile(TrellisImageTo3DPipeline))
 save('Loading TRELLIS and image conditioning')
 started=time.perf_counter();pipeline=TrellisImageTo3DPipeline.from_pretrained(str(checkpoint));pipeline.cuda();report['loadSeconds']=time.perf_counter()-started
 save('Preparing the metal input')
 images=[]
 if job['mode']=='single':
  original=Image.open(root/'original.png').convert('RGBA')
  if np.all(np.array(original.getchannel('A'))==255):original=rembg.remove(original.convert('RGB'),session=rembg.new_session('u2net'))
  mask=Image.new('L',original.size,255);draw=ImageDraw.Draw(mask)
  for stone in job['stones']:
   points=stone.get('contour',[])
   if len(points)<3:
    y0,x0,y1,x1=stone['box'];points=[[(x0+x1)/2+(x1-x0)/2*np.cos(t),(y0+y1)/2+(y1-y0)/2*np.sin(t)] for t in np.linspace(0,2*np.pi,24,endpoint=False)]
   center=np.array(points).mean(axis=0);points=center+(np.array(points)-center)*(1-job['maskInset'])
   draw.polygon([(float(x)/1000*original.width,float(y)/1000*original.height) for x,y in points],fill=0)
  pixels=np.array(original);pixels[:,:,3]=np.minimum(pixels[:,:,3],np.array(mask));pixels[pixels[:,:,3]==0,:3]=0
  prepared=Image.fromarray(pixels);prepared.save(root/'metal-input.png');images=[pipeline.preprocess_image(prepared)]
 else:
  assert report['runMultiImage'],'This deployed pipeline has no run_multi_image()'
  images=[pipeline.preprocess_image(Image.open(root/(name+'.png'))) for name in ['front','side','top','rear']]
 for i,image in enumerate(images):image.save(root/('processed-'+str(i)+'.png'))
 options=dict(seed=42,formats=['mesh'],preprocess_image=False,sparse_structure_sampler_params={'steps':12,'cfg_strength':7.5},slat_sampler_params={'steps':12,'cfg_strength':3})
 report['settings']=options;save('Reconstructing metal on the GPU')
 torch.cuda.synchronize();torch.cuda.reset_peak_memory_stats();started=time.perf_counter()
 with torch.inference_mode():
  result=pipeline.run(images[0],**options) if job['mode']=='single' else pipeline.run_multi_image(images,mode=job['mode'],**options)
 torch.cuda.synchronize();report.update(inferenceSeconds=time.perf_counter()-started,peakAllocatedGiB=torch.cuda.max_memory_allocated()/2**30,peakReservedGiB=torch.cuda.max_memory_reserved()/2**30)
 save('Checking and exporting the generated mesh')
 mesh=result['mesh'][0];vertices=mesh.vertices.detach().cpu().numpy();faces=mesh.faces.detach().cpu().numpy()
 assert len(vertices) and len(faces) and np.isfinite(vertices).all(),'Empty or non-finite mesh'
 assert faces.min()>=0 and faces.max()<len(vertices),'Invalid mesh indices'
 export=trimesh.Trimesh(vertices=vertices,faces=faces,process=False);export.export(root/'metal.glb')
 assert trimesh.load(root/'metal.glb',force='scene').geometry,'GLB reload failed'
 report.update(status='completed',vertices=len(vertices),faces=len(faces),watertight=bool(export.is_watertight),components=len(export.split(only_watertight=False)),units='uncalibrated model coordinates',glbReloaded=True,proxyRevision=job.get('proxyRevision'),inputSha256=hashlib.sha256((root/'original.png').read_bytes()).hexdigest())
 save('Mesh generated; visual and mechanical review required')
except Exception as e:
 report.update(status='failed',error=str(e),traceback=traceback.format_exc());save('Reconstruction failed');raise
