"""Jewelry Image Lab: one explicit input-bundle / output-bundle test in Colab."""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import time
import uuid
import zipfile
from google.colab import files

WORKER = '__JEWEL_WORKER_SOURCE__'


def run_uploaded_bundle(bundle_path=None):
    if bundle_path is None:
        print('Choose the test ZIP downloaded from the Jewelry Image Lab.')
        uploaded=files.upload()
        if len(uploaded)!=1:
            raise ValueError('Upload exactly one test ZIP.')
        bundle_path=next(iter(uploaded))
    with zipfile.ZipFile(bundle_path) as archive:
        info=archive.getinfo('payload.json')
        if info.file_size>25*1024*1024:
            raise ValueError('Test payload exceeds the prototype size limit.')
        payload=json.loads(archive.read(info))
    assert payload['version']==1
    job=payload['job']
    uuid.UUID(job['id']);uuid.UUID(job['sessionId']);uuid.UUID(job['leaseId'])
    assert job['mode'] in ['single','stochastic','multidiffusion']
    assert 0<=job['maskInset']<=0.35 and len(job['stones'])<=100
    directory=Path('/content/jewel-lab')/job['id']
    directory.mkdir(parents=True,exist_ok=False)
    (directory/'original.png').write_bytes(base64.b64decode(job.pop('original')))
    for image in job.pop('views'):
        assert image['name'] in ['front','side','top','rear']
        (directory/(image['name']+'.png')).write_bytes(base64.b64decode(image['data']))
    (directory/'request.json').write_text(json.dumps(job))
    (directory/'worker.py').write_text(WORKER)
    python=Path('/content/jewel-trellis-env/bin/python')
    if not python.exists():
        raise RuntimeError('Run the environment setup cell first, then queue a fresh test.')
    env=os.environ.copy()
    env.update(ATTN_BACKEND='xformers',SPARSE_ATTN_BACKEND='xformers',SPCONV_ALGO='native',PYTHONDONTWRITEBYTECODE='1',
               PYTHONPATH='/content/jewel-trellis-src',TORCH_HOME='/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache/torch',
               U2NET_HOME='/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache/rembg',CUDA_HOME='/content/jewel-cuda118',TORCH_CUDA_ARCH_LIST='7.5',MAX_JOBS='2')
    env['PATH']='/content/jewel-trellis-env/bin:/content/jewel-cuda118/bin:'+env['PATH']
    env['LD_LIBRARY_PATH']='/content/jewel-cuda118/lib:/content/jewel-cuda118/lib64:'+env.get('LD_LIBRARY_PATH','')
    env['CC']='/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-gcc'
    env['CXX']=env['CUDAHOSTCXX']='/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-g++'
    print('Running one fresh test:',job['id'],'mode:',job['mode'],flush=True)
    process=None
    try:
        with (directory/'inference.log').open('w') as log:
            process=subprocess.Popen([str(python),'-u',str(directory/'worker.py'),str(directory)],env=env,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
            deadline=time.monotonic()+540;last=None
            while process.poll() is None:
                if time.monotonic()>deadline:
                    raise TimeoutError('Nine-minute worker deadline exceeded.')
                p=directory/'result.json'
                if p.exists():
                    try:
                        stage=json.loads(p.read_text()).get('stage')
                        if stage!=last:print(stage,flush=True);last=stage
                    except json.JSONDecodeError:pass
                time.sleep(2)
        report=json.loads((directory/'result.json').read_text()) if (directory/'result.json').exists() else {}
        if process.returncode or report.get('status')!='completed':
            raise RuntimeError(report.get('error') or (directory/'inference.log').read_text(errors='replace')[-1500:])
        model=directory/'metal.glb'
        result={'version':1,'jobId':job['id'],'sessionId':job['sessionId'],'analysisRevision':job['analysisRevision'],'leaseId':job['leaseId'],
                'modelSha256':hashlib.sha256(model.read_bytes()).hexdigest(),'report':report}
        (directory/'transfer-result.json').write_text(json.dumps(result,indent=2))
        destination=Path('/content')/('jewelry-result-'+job['id']+'.zip')
        with zipfile.ZipFile(destination,'w',zipfile.ZIP_DEFLATED) as archive:
            archive.write(directory/'transfer-result.json','result.json')
            archive.write(model,'metal.glb')
            archive.write(directory/'processed-0.png','processed.png')
            archive.write(directory/'inference.log','inference.log')
        drive=Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/lab-tests')/job['id']
        try:shutil.copytree(directory,drive);shutil.copy2(destination,drive/destination.name)
        except Exception as error:print('Drive archive warning:',str(error))
        print(json.dumps({'status':'completed','jobId':job['id'],'inferenceSeconds':report['inferenceSeconds'],'vertices':report['vertices'],'faces':report['faces']},indent=2))
        print('Download the result ZIP, then import it in the same test in the local app.')
        files.download(str(destination))
    except BaseException:
        if process is not None and process.poll() is None:
            os.killpg(process.pid,signal.SIGTERM)
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:os.killpg(process.pid,signal.SIGKILL);process.wait()
        print('The test failed. Inspect',directory/'inference.log','and queue a new test after fixing the error.')
        raise


run_uploaded_bundle()
