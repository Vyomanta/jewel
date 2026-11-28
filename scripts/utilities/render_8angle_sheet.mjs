/**
 * Headless 8-angle Black Velvet 3D verification renderer.
 *
 * Usage:
 *   node scripts/utilities/render_8angle_sheet.mjs \
 *     --glb <ring.glb> \
 *     --out-dir <output_dir> \
 *     [--original <original.jpg>] \
 *     [--semimount <semimount.png>] \
 *     [--metal-hex #f0f2f6]
 *
 * Outputs:
 *   <out-dir>/06_views_8angle/01_front.png .. 08_crown_closeup.png (600x600 each)
 *   <out-dir>/07_8angle_contact_sheet.png (complete visual audit sheet)
 */

import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import sharp from 'sharp';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && i + 1 < argv.length) {
      out[a.slice(2)] = argv[++i];
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.glb || !args['out-dir']) {
  console.error('Usage: node scripts/utilities/render_8angle_sheet.mjs --glb <file.glb> --out-dir <dir>');
  process.exit(1);
}

const glbPath = path.resolve(args.glb);
const outDir = path.resolve(args['out-dir']);
const viewsDir = path.join(outDir, '06_views_8angle');
await mkdir(viewsDir, { recursive: true });

const threeDir = path.resolve('node_modules/three');
const metalHex = args['metal-hex'] || '';
const assemblyJsonPath = args['assembly-json'] ? path.resolve(args['assembly-json']) : '';

const VIEW_SPECS = [
  { name: '01_front', label: '1. Front', pos: [0, 0.15, 2.35], target: [0, 0.02, 0] },
  { name: '02_rear', label: '2. Rear', pos: [0, 0.15, -2.35], target: [0, 0.02, 0] },
  { name: '03_left', label: '3. Left Profile', pos: [-2.35, 0.15, 0], target: [0, 0.02, 0] },
  { name: '04_right', label: '4. Right Profile', pos: [2.35, 0.15, 0], target: [0, 0.02, 0] },
  { name: '05_top', label: '5. Top Down', pos: [0, 2.45, 0.08], target: [0, 0.08, 0] },
  { name: '06_three_quarter_left', label: '6. Hero 3/4 Left', pos: [-1.55, 0.95, 1.55], target: [0, 0.04, 0] },
  { name: '07_three_quarter_right', label: '7. Hero 3/4 Right', pos: [1.55, 0.95, 1.55], target: [0, 0.04, 0] },
  { name: '08_crown_closeup', label: '8. Crown & Pavé Macro', pos: [0.68, 0.92, 0.85], target: [0, 0.34, 0] },
];

const html = `<!doctype html><html><body style="margin:0;background:#07080b">
<canvas id="c" width="600" height="600"></canvas>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

window.render8Views = async (views, metalHex, hasAssembly) => {
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(600, 600, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#07080b');
  scene.environment = env;

  const key = new THREE.DirectionalLight(0xffffff, 3.4); key.position.set(3, 4, 5);
  const fill = new THREE.DirectionalLight(0xe6f0ff, 1.8); fill.position.set(-4, 2, -3);
  const rim = new THREE.DirectionalLight(0xffffff, 2.2); rim.position.set(0, 3, -5);
  scene.add(key, fill, rim, new THREE.HemisphereLight(0xffffff, 0x303038, 1.1));

  const gltf = await new GLTFLoader().loadAsync('/model.glb');
  const metalRoot = gltf.scene;
  metalRoot.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const isGem = /gem|diamond|stone/i.test(o.name) || (o.material.transmission && o.material.transmission > 0.2);
    if (!isGem && o.material.isMeshStandardMaterial) {
      o.material.roughnessMap = null;
      o.material.metalnessMap = null;
      o.material.metalness = 1.0;
      o.material.roughness = 0.08;
      o.material.envMapIntensity = 2.4;
      // Preserve PBR albedo texture for two-tone rings; only tint if no texture map exists
      if (metalHex && !o.material.map) o.material.color.set(metalHex);
      o.material.needsUpdate = true;
    } else if (isGem && o.material.isMeshStandardMaterial) {
      o.material.envMapIntensity = 2.6;
      o.material.needsUpdate = true;
    }
  });

  const root = new THREE.Group();
  if (hasAssembly) {
    const asm = await (await fetch('/assembly.json')).json();
    const m = new THREE.Matrix4().fromArray(asm.toCanonical);
    metalRoot.applyMatrix4(m);
    root.add(metalRoot);
    for (const st of asm.stones || []) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(st.triangles), 3));
      geo.computeVertexNormals();
      const baseCol = new THREE.Color(st.color || '#f4fbff');
      const isWhiteMelee = !st.color || st.color.toLowerCase() === '#f4fbff';
      const mat = new THREE.MeshPhysicalMaterial({
        color: isWhiteMelee ? new THREE.Color('#ffffff') : baseCol,
        emissive: isWhiteMelee ? new THREE.Color('#283244') : baseCol.clone().multiplyScalar(0.16),
        emissiveIntensity: isWhiteMelee ? 0.65 : 0.35,
        metalness: isWhiteMelee ? 0.22 : 0.08,
        roughness: 0.02,
        transmission: isWhiteMelee ? 0.22 : 0.52,
        ior: 2.417,
        thickness: 0.35,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.01,
        envMapIntensity: isWhiteMelee ? 4.4 : 3.4,
        flatShading: true,
      });
      const gemMesh = new THREE.Mesh(geo, mat);
      gemMesh.name = 'Gem_' + st.id;
      root.add(gemMesh);
    }
  } else {
    root.add(metalRoot);
  }

  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  root.position.sub(center);
  root.scale.setScalar(1.35 / maxDim);
  scene.add(root);

  const cam = new THREE.PerspectiveCamera(34, 1, 0.01, 100);
  const results = [];
  for (const v of views) {
    cam.position.set(v.pos[0], v.pos[1], v.pos[2]);
    cam.lookAt(v.target[0], v.target[1], v.target[2]);
    renderer.render(scene, cam);
    results.push({ name: v.name, dataUrl: canvas.toDataURL('image/png') });
  }
  return results;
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
      const data = await readFile(path.join(threeDir, url.slice('/three/'.length)));
      res.writeHead(200, { 'content-type': 'application/javascript' });
      return res.end(data);
    }
    if (url === '/model.glb') {
      const data = await readFile(glbPath);
      res.writeHead(200, { 'content-type': 'model/gltf-binary' });
      return res.end(data);
    }
    if (url === '/assembly.json' && assemblyJsonPath) {
      const data = await readFile(assemblyJsonPath);
      res.writeHead(200, { 'content-type': 'application/json' });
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

try {
  const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  const rendered = await page.evaluate(
    ({ views, hex, hasAsm }) => window.render8Views(views, hex, hasAsm),
    { views: VIEW_SPECS, hex: metalHex, hasAsm: Boolean(assemblyJsonPath) },
  );

  const tiles = [];
  for (let i = 0; i < rendered.length; i++) {
    const item = rendered[i];
    const png = Buffer.from(item.dataUrl.split(',')[1], 'base64');
    await writeFile(path.join(viewsDir, `${item.name}.png`), png);
    const tile = await sharp(png).resize(420, 420).png().toBuffer();
    tiles.push({ input: tile, left: (i % 4) * 420, top: Math.floor(i / 4) * 420 });
  }

  // Optional top reference strip (Original Photo + Verified Semi-Mount)
  let headerHeight = 0;
  const headerTiles = [];
  if (args.original || args.semimount) {
    headerHeight = 420;
    if (args.original) {
      const orig = await sharp(path.resolve(args.original))
        .resize(420, 420, { fit: 'contain', background: { r: 15, g: 16, b: 20, alpha: 1 } })
        .png()
        .toBuffer();
      headerTiles.push({ input: orig, left: 0, top: 0 });
    }
    if (args.semimount) {
      const sm = await sharp(path.resolve(args.semimount))
        .resize(420, 420, { fit: 'contain', background: { r: 15, g: 16, b: 20, alpha: 1 } })
        .png()
        .toBuffer();
      headerTiles.push({ input: sm, left: 420, top: 0 });
    }
    for (const t of tiles) t.top += headerHeight;
  }

  const sheetPath = path.join(outDir, '07_8angle_contact_sheet.png');
  await sharp({
    create: {
      width: 420 * 4,
      height: headerHeight + 420 * 2,
      channels: 4,
      background: { r: 7, g: 8, b: 11, alpha: 1 },
    },
  })
    .composite([...headerTiles, ...tiles])
    .png()
    .toFile(sheetPath);

  console.log(JSON.stringify({ ok: true, viewsDir, sheetPath, viewCount: rendered.length }));
} finally {
  await browser.close();
  server.close();
}
