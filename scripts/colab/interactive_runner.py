"""Run ONE queued local Jewelry Image Lab test from an active Colab notebook.

The browser mediates local file transfer. No GPU web server, tunnel, idle loop,
provider API key or automatic model training is used.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import time
from google.colab import output

BRIDGE_URL = '__JEWEL_BRIDGE_URL__'
BRIDGE_TOKEN = '__JEWEL_BRIDGE_TOKEN__'


def exchange(payload):
    script = '''(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const response = await fetch(URL_VALUE, {method:'POST',
          headers:{'Content-Type':'application/json','X-Jewel-Token':TOKEN_VALUE},
          body:JSON.stringify(PAYLOAD_VALUE),signal:controller.signal});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Local bridge failed');
        return data;
      } finally {clearTimeout(timer);}
    })()'''.replace('URL_VALUE', json.dumps(BRIDGE_URL)).replace('TOKEN_VALUE', json.dumps(BRIDGE_TOKEN)).replace('PAYLOAD_VALUE', json.dumps(payload))
    return output.eval_js(script, timeout_sec=60)


WORKER = '__JEWEL_WORKER_SOURCE__'


def run_next_test():
    job = None
    process = None
    try:
        response = exchange({'action': 'claim'})
        job = response.get('job')
        if not job:
            print(response.get('message', 'Queue a test in the local app first.'))
            return
        print('Running test', job['id'], 'mode:', job['mode'])
        directory = Path('/content/jewel-lab') / job['id']
        directory.mkdir(parents=True, exist_ok=False)
        (directory / 'original.png').write_bytes(base64.b64decode(job.pop('original')))
        for image in job.pop('views'):
            assert image['name'] in ['front', 'side', 'top', 'rear']
            (directory / (image['name'] + '.png')).write_bytes(base64.b64decode(image['data']))
        (directory / 'request.json').write_text(json.dumps(job))
        (directory / 'worker.py').write_text(WORKER)
        python = Path('/content/jewel-trellis-env/bin/python')
        if not python.exists():
            raise RuntimeError('Run the verified environment setup cells before this test.')
        env = os.environ.copy()
        env.update(ATTN_BACKEND='xformers', SPARSE_ATTN_BACKEND='xformers', SPCONV_ALGO='native', PYTHONDONTWRITEBYTECODE='1',
                   PYTHONPATH='/content/jewel-trellis-src', TORCH_HOME='/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache/torch',
                   U2NET_HOME='/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/trellis_cache/rembg', CUDA_HOME='/content/jewel-cuda118', TORCH_CUDA_ARCH_LIST='7.5', MAX_JOBS='2')
        env['PATH'] = '/content/jewel-trellis-env/bin:/content/jewel-cuda118/bin:' + env['PATH']
        env['LD_LIBRARY_PATH'] = '/content/jewel-cuda118/lib:/content/jewel-cuda118/lib64:' + env.get('LD_LIBRARY_PATH', '')
        env['CC']='/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-gcc'
        env['CXX']=env['CUDAHOSTCXX']='/content/jewel-cuda118/bin/x86_64-conda-linux-gnu-g++'
        log = (directory / 'inference.log').open('w')
        process = subprocess.Popen([str(python), '-u', str(directory / 'worker.py'), str(directory)], env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        identity = {'jobId':job['id'], 'leaseId':job['leaseId']}
        deadline = time.monotonic() + 540
        last = None
        while process.poll() is None:
            if time.monotonic() > deadline:
                raise TimeoutError('Inference exceeded the nine-minute worker deadline.')
            report_file = directory / 'result.json'
            if report_file.exists():
                try:
                    stage = json.loads(report_file.read_text()).get('stage')
                    if stage != last:
                        print(stage, flush=True)
                        exchange({'action':'progress', **identity, 'stage':stage})
                        last = stage
                except json.JSONDecodeError:
                    pass
            time.sleep(2)
        log.close()
        report = json.loads((directory / 'result.json').read_text()) if (directory / 'result.json').exists() else {}
        if process.returncode or report.get('status') != 'completed':
            raise RuntimeError(report.get('error') or (directory / 'inference.log').read_text(errors='replace')[-1500:])
        exchange({'action':'progress', **identity, 'stage':'Transferring the fresh GLB to the local viewer'})
        model = (directory / 'metal.glb').read_bytes()
        for offset in range(0, len(model), 240000):
            exchange({'action':'chunk', **identity, 'offset':offset,'data':base64.b64encode(model[offset:offset+240000]).decode()})
        result = exchange({'action':'complete', **identity, 'sha256':hashlib.sha256(model).hexdigest(),'report':report,
                           'processed':base64.b64encode((directory/'processed-0.png').read_bytes()).decode()})
        # Preserve both success and failure artifacts in the mounted project Drive.
        import shutil
        archive = Path('/content/drive/MyDrive/RoyalBrilliance_VisionToCAD/lab-tests') / job['id']
        try:
            shutil.copytree(directory, archive, dirs_exist_ok=False)
            archive_status=str(archive)
        except Exception as error:
            archive_status='Drive archive failed: '+str(error)
        print(json.dumps({'status':'completed','jobId':job['id'],'modelUrl':result['modelUrl'],'inferenceSeconds':report['inferenceSeconds'],'driveArchive':archive_status},indent=2))
    except BaseException as error:
        if process is not None and process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:os.killpg(process.pid, signal.SIGKILL);process.wait()
        if job:
            try:exchange({'action':'failed','jobId':job['id'],'leaseId':job['leaseId'],'error':str(error)[:2900]})
            except Exception:pass
        raise


run_next_test()
