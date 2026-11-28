import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: node scripts/utilities/render_glb_preview.mjs <model1.glb> [model2.glb ...]');
  process.exit(1);
}

const threeDir = path.resolve('node_modules/three');
const map = new Map();
files.forEach((f, i) => map.set(`/model-${i}.glb`, path.resolve(f)));

const html = `<!doctype html><html><body style="margin:0;background:#f5f2ec">
<canvas id="c" width="1200" height="300"></canvas>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

window.renderGlb = async (url) => {
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1200, 300, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f5f2ec');
  scene.environment = env;

  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  const mat = new THREE.MeshStandardMaterial({ color: 0xd8d8dc, metalness: 0.92, roughness: 0.18 });
  root.traverse(o => { if (o.isMesh) { o.geometry.computeVertexNormals(); o.material = mat; } });

  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  root.position.sub(center);
  root.scale.setScalar(1.4 / maxDim);
  scene.add(root);

  const cam = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  const views = [
    [0, 0.35, 2.6],
    [2.2, 0.4, 1.4],
    [0, 2.5, 0.4],
    [-2.2, 0.4, -1.4],
  ];
  renderer.setScissorTest(true);
  views.forEach(([x, y, z], i) => {
    cam.position.set(x, y, z);
    cam.lookAt(0, 0, 0);
    renderer.setViewport(i * 300, 0, 300, 300);
    renderer.setScissor(i * 300, 0, 300, 300);
    renderer.render(scene, cam);
  });
  return canvas.toDataURL('image/png');
};
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url || '/';
    if (url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(html);
    }
    if (url.startsWith('/three/')) {
      const fp = path.join(threeDir, url.slice('/three/'.length));
      const data = await readFile(fp);
      res.writeHead(200, { 'content-type': 'application/javascript' });
      return res.end(data);
    }
    if (map.has(url)) {
      const data = await readFile(map.get(url));
      res.writeHead(200, { 'content-type': 'model/gltf-binary' });
      return res.end(data);
    }
    res.writeHead(404);
    res.end('Not found');
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 300 } });

try {
  for (let i = 0; i < files.length; i++) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof window.renderGlb === 'function');
    const dataUrl = await page.evaluate(url => window.renderGlb(url), `/model-${i}.glb`);
    const outPath = path.join(path.dirname(path.resolve(files[i])), 'preview-4view.png');
    await writeFile(outPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log('RENDERED:', outPath);
  }
} finally {
  await browser.close();
  server.close();
}
