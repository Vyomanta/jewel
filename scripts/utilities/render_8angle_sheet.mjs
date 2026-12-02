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
const forceMetalHex = args['force-metal-hex'] === 'true' || args['force-metal-hex'] === '1';
const assemblyJsonPath = args['assembly-json'] ? path.resolve(args['assembly-json']) : '';
const itemCategory = (args.category || 'ring').toLowerCase();
const isFrontalCategory = ['pendant', 'earring', 'brooch', 'cufflink', 'necklace', 'bracelet'].includes(itemCategory);

const VIEW_SPECS = isFrontalCategory
  ? [
      { name: '01_front', label: '1. Front Hero', pos: [0, 0.02, 2.25], target: [0, 0, 0] },
      { name: '02_rear', label: '2. Back Gallery', pos: [0, 0.02, -2.25], target: [0, 0, 0] },
      { name: '03_left', label: '3. Left Profile', pos: [-2.25, 0.02, 0], target: [0, 0, 0] },
      { name: '04_right', label: '4. Right Profile', pos: [2.25, 0.02, 0], target: [0, 0, 0] },
      { name: '05_top', label: '5. Top / Bail View', pos: [0, 2.25, 0.45], target: [0, 0.05, 0] },
      { name: '06_three_quarter_left', label: '6. Hero 3/4 Left', pos: [-1.25, 0.45, 1.85], target: [0, 0, 0] },
      { name: '07_three_quarter_right', label: '7. Hero 3/4 Right', pos: [1.25, 0.45, 1.85], target: [0, 0, 0] },
      { name: '08_crown_closeup', label: '8. Front Setting Macro', pos: [0.22, 0.12, 1.15], target: [0, 0, 0] },
    ]
  : [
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
import { ConvexHull } from 'three/addons/math/ConvexHull.js';

const MAX_PLANES = 96;
function buildJewelryEnvTexture() {
  const w = 256, h = 128;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const elev = (v - 0.5) * Math.PI;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const az = u * Math.PI * 2;
      let lum = 0.08;
      // High-contrast jewelry light-tent softboxes & dark velvet strips for real scintillation
      if (elev > 0.55) lum = 3.2;
      else if (elev > 0.12) {
        const panel = Math.sin(az * 6.0);
        lum = panel > 0.32 ? 2.8 : panel < -0.35 ? 0.06 : 0.45;
      } else if (elev > -0.30) {
        const strip = Math.cos(az * 8.0 + 0.4);
        lum = strip > 0.55 ? 2.4 : 0.10;
      } else {
        lum = 0.12 + 0.25 * Math.max(0, Math.sin(az * 4.0));
      }
      const byte = Math.max(0, Math.min(255, Math.round((lum / (1 + lum * 0.35)) * 255)));
      const idx = (y * w + x) * 4;
      data[idx] = byte; data[idx + 1] = byte; data[idx + 2] = byte; data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createGlslDiamondMaterial(geo, hexColor, envTex) {
  const pos = geo.getAttribute('position');
  const pts = [];
  for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
  const hull = new ConvexHull().setFromPoints(pts);
  const planes = [];
  for (const face of hull.faces) {
    const n = face.normal;
    const d = n.dot(face.edge.head().point);
    if (!planes.some(p => p.n.dot(n) > 0.985 && Math.abs(p.d - d) < 0.015)) {
      planes.push({ n: n.clone(), d });
    }
  }
  const data = new Float32Array(MAX_PLANES * 4);
  const count = Math.min(planes.length, MAX_PLANES);
  for (let i = 0; i < count; i++) {
    data[i * 4] = planes[i].n.x;
    data[i * 4 + 1] = planes[i].n.y;
    data[i * 4 + 2] = planes[i].n.z;
    data[i * 4 + 3] = planes[i].d;
  }
  const tint = new THREE.Color(hexColor || '#f4fbff');
  const isWhite = !hexColor || hexColor.toLowerCase() === '#f4fbff' || hexColor.toLowerCase() === '#ffffff';
  return new THREE.ShaderMaterial({
    uniforms: {
      uEnvironment: { value: envTex },
      uLocalCam: { value: new THREE.Vector3(0, 0, 5) },
      uIor: { value: isWhite ? 2.417 : 2.15 },
      uDispersion: { value: isWhite ? 1.0 : 0.75 },
      uExposure: { value: isWhite ? 1.55 : 1.38 },
      uContrast: { value: 1.25 },
      uHighlight: { value: 1.15 },
      uTint: { value: isWhite ? new THREE.Vector3(0.98, 0.99, 1.0) : new THREE.Vector3(tint.r, tint.g, tint.b) },
      uPlaneCount: { value: count },
      uPlanes: { value: data },
    },
    vertexShader: \`
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    \`,
    fragmentShader: \`
      precision highp float;
      uniform sampler2D uEnvironment;
      uniform vec3 uLocalCam, uTint;
      uniform float uIor, uDispersion, uExposure, uContrast, uHighlight;
      uniform int uPlaneCount;
      uniform vec4 uPlanes[\${MAX_PLANES}];
      varying vec3 vLocal;
      vec3 grayEnv(vec3 d) {
        d = normalize(d);
        vec2 uv = vec2(atan(d.z, d.x) / 6.28318530718 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
        vec3 c = texture2D(uEnvironment, uv).rgb;
        return vec3(dot(c, vec3(0.299, 0.587, 0.114))) * 2.4;
      }
      bool intersectHull(vec3 ro, vec3 rd, out float tN, out vec3 nN, out float tF, out vec3 nF) {
        tN = -1e9; tF = 1e9; nN = vec3(0.0); nF = vec3(0.0);
        for (int i = 0; i < \${MAX_PLANES}; i++) {
          if (i >= uPlaneCount) break;
          vec4 pl = uPlanes[i];
          float denom = dot(pl.xyz, rd);
          float side = dot(pl.xyz, ro) - pl.w;
          if (abs(denom) < 1e-6) { if (side > 0.0) return false; }
          else {
            float t = -side / denom;
            if (denom < 0.0) { if (t > tN) { tN = t; nN = pl.xyz; } }
            else             { if (t < tF) { tF = t; nF = pl.xyz; } }
          }
        }
        return tF >= tN && tF > 0.0;
      }
      float schlick(vec3 ray, vec3 n, float ior) {
        float r0 = (1.0 - ior) / (1.0 + ior); r0 *= r0;
        return clamp(r0 + (1.0 - r0) * pow(1.0 - max(dot(-ray, n), 0.0), 5.0), 0.0, 0.94);
      }
      vec3 traceDiamond(vec3 ro, vec3 rd, float ior) {
        float tN, tF; vec3 nN, nF;
        if (!intersectHull(ro, rd, tN, nN, tF, nF)) return grayEnv(rd);
        vec3 hit = ro + rd * max(tN, 0.0);
        vec3 reflected = grayEnv(reflect(rd, nN));
        vec3 ray = refract(rd, nN, 1.0 / ior);
        vec3 pos = hit;
        vec3 transmitted = vec3(0.0);
        float totalPath = 0.0;
        for (int b = 0; b < 5; b++) {
          float eN, eF; vec3 enN, enF;
          vec3 o = pos + ray * 0.0004;
          if (!intersectHull(o, ray, eN, enN, eF, enF)) break;
          totalPath += max(eF, 0.0);
          vec3 exitPos = o + ray * eF;
          vec3 exitRay = refract(ray, -enF, ior);
          if (length(exitRay) > 0.001) { transmitted = grayEnv(exitRay); break; }
          ray = reflect(ray, enF);
          pos = exitPos;
          if (b == 4) transmitted = grayEnv(ray);
        }
        float f = schlick(rd, nN, ior);
        vec3 sigma = max(vec3(0.0), -log(max(uTint, vec3(0.06))));
        vec3 absorb = exp(-sigma * (0.28 + totalPath * 1.15));
        vec3 body = max(transmitted, vec3(0.42)) * mix(uTint, absorb, 0.55) * 1.25;
        return mix(body, reflected, f * 0.72);
      }
      void main() {
        vec3 rd = normalize(vLocal - uLocalCam);
        float spread = 0.036 * uDispersion;
        vec3 col;
        col.r = traceDiamond(uLocalCam, rd, uIor + spread * 0.25).r;
        col.g = traceDiamond(uLocalCam, rd, uIor + spread * 0.75).g;
        col.b = traceDiamond(uLocalCam, rd, uIor + spread).b;
        col = max(((col - 0.5) * uContrast + 0.5) * uExposure, vec3(0.0));
        vec3 base = col / (1.0 + col);
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 glint = col * smoothstep(0.95, 3.2, l) * uHighlight;
        gl_FragColor = vec4(clamp(base + glint * 0.35, 0.0, 1.0), 1.0);
      }
    \`,
  });
}

window.render8Views = async (views, metalHex, hasAssembly, forceMetalHex) => {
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
      // Preserve PBR albedo texture for two-tone rings unless Gate 4 explicitly overrode metalHex
      if (metalHex && (forceMetalHex || !o.material.map)) {
        if (forceMetalHex) o.material.map = null;
        o.material.color.set(metalHex);
      }
      o.material.needsUpdate = true;
    } else if (isGem && o.material.isMeshStandardMaterial) {
      o.material.envMapIntensity = 2.6;
      o.material.needsUpdate = true;
    }
  });

  const root = new THREE.Group();
  const glslGems = [];
  const gemEnvTex = buildJewelryEnvTexture();
  if (hasAssembly) {
    const asm = await (await fetch('/assembly.json')).json();
    const m = new THREE.Matrix4().fromArray(asm.toCanonical);
    metalRoot.applyMatrix4(m);
    root.add(metalRoot);
    for (const st of asm.stones || []) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(st.triangles), 3));
      geo.computeVertexNormals();
      const mat = createGlslDiamondMaterial(geo, st.color, gemEnvTex);
      const gemMesh = new THREE.Mesh(geo, mat);
      gemMesh.name = 'Gem_' + st.id;
      root.add(gemMesh);
      glslGems.push(gemMesh);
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
  root.updateMatrixWorld(true);

  const cam = new THREE.PerspectiveCamera(34, 1, 0.01, 100);
  const results = [];
  for (const v of views) {
    cam.position.set(v.pos[0], v.pos[1], v.pos[2]);
    cam.lookAt(v.target[0], v.target[1], v.target[2]);
    for (const g of glslGems) {
      g.material.uniforms.uLocalCam.value.copy(g.worldToLocal(cam.position.clone()));
    }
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
    ({ views, hex, hasAsm, forceHex }) => window.render8Views(views, hex, hasAsm, forceHex),
    { views: VIEW_SPECS, hex: metalHex, hasAsm: Boolean(assemblyJsonPath), forceHex: forceMetalHex },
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
