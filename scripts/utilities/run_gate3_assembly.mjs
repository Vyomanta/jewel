import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

const pairs = [
  {
    name: 'WhatsApp_Image_2026-10-21_at_10_28_56_PM_1_',
    glb: 'artifacts/gate2-trellis2/2026-11-22/WhatsApp_Image_2026-10-21_at_10_28_56_PM_1_/metal.glb',
    analysis: 'artifacts/step1-eval/2026-11-22-flash/WhatsApp_Image_2026-10-21_at_10_28_56_PM_1_/analysis.json',
  },
  {
    name: 'WhatsApp_Image_2026-10-21_at_10_28_55_PM',
    glb: 'artifacts/gate2-trellis2/2026-11-22/WhatsApp_Image_2026-10-21_at_10_28_55_PM/metal.glb',
    analysis: 'artifacts/step1-eval/2026-11-22-flash/WhatsApp_Image_2026-10-21_at_10_28_55_PM/analysis.json',
  },
];

const threeDir = path.resolve('node_modules/three');
const fileMap = new Map();
pairs.forEach((p, i) => {
  fileMap.set(`/model-${i}.glb`, path.resolve(p.glb));
  fileMap.set(`/analysis-${i}.json`, path.resolve(p.analysis));
});

const html = `<!doctype html><html><body style="margin:0;background:#f5f2ec">
<canvas id="c" width="1200" height="300"></canvas>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

function symmetricEigen3x3(a00, a01, a02, a11, a12, a22) {
  const A = [[a00, a01, a02], [a01, a11, a12], [a02, a12, a22]];
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let iter = 0; iter < 24; iter++) {
    let p = 0, q = 1, maxOff = Math.abs(A[0][1]);
    if (Math.abs(A[0][2]) > maxOff) { p = 0; q = 2; maxOff = Math.abs(A[0][2]); }
    if (Math.abs(A[1][2]) > maxOff) { p = 1; q = 2; maxOff = Math.abs(A[1][2]); }
    if (maxOff < 1e-12) break;
    const app = A[p][p], aqq = A[q][q], apq = A[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = Math.sign(tau || 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t), s = t * c;
    A[p][p] = app - t * apq; A[q][q] = aqq + t * apq; A[p][q] = A[q][p] = 0;
    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const arp = A[r][p], arq = A[r][q];
        A[r][p] = A[p][r] = c * arp - s * arq;
        A[r][q] = A[q][r] = s * arp + c * arq;
      }
      const vrp = V[r][p], vrq = V[r][q];
      V[r][p] = c * vrp - s * vrq; V[r][q] = s * vrp + c * vrq;
    }
  }
  const ev = [A[0][0], A[1][1], A[2][2]];
  let m = 0; if (ev[1] < ev[m]) m = 1; if (ev[2] < ev[m]) m = 2;
  return new THREE.Vector3(V[0][m], V[1][m], V[2][m]).normalize();
}

function estimateFrame(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxExtent = Math.max(size.x, size.y, size.z, 1e-4);
  const pts = [];
  const tmp = new THREE.Vector3();
  let totalVerts = 0;
  root.traverse(o => { if (o.isMesh && o.geometry?.attributes?.position) totalVerts += o.geometry.attributes.position.count; });
  const stride = Math.max(1, Math.floor(totalVerts / 12000));
  root.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += stride) {
      tmp.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).sub(center);
      pts.push(tmp.clone());
    }
  });
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of pts) { xx += p.x*p.x; xy += p.x*p.y; xz += p.x*p.z; yy += p.y*p.y; yz += p.y*p.z; zz += p.z*p.z; }
  const n = Math.max(1, pts.length);
  const holeAxis = symmetricEigen3x3(xx/n, xy/n, xz/n, yy/n, yz/n, zz/n);
  const ref = Math.abs(holeAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, holeAxis).normalize();
  const v = new THREE.Vector3().crossVectors(holeAxis, u).normalize();

  const bins = 36, maxR = new Float64Array(bins), count = new Float64Array(bins), allR = [];
  for (const p of pts) {
    const pu = p.dot(u), pv = p.dot(v), r = Math.hypot(pu, pv);
    if (r < maxExtent * 0.15) continue;
    allR.push(r);
    const idx = Math.floor(((Math.atan2(pv, pu) + Math.PI) / (2 * Math.PI)) * bins) % bins;
    if (r > maxR[idx]) maxR[idx] = r;
    count[idx] += 1;
  }
  let bestBin = 0, bestScore = -1, maxC = Math.max(1, ...count);
  for (let i = 0; i < bins; i++) {
    const prev = (i + bins - 1) % bins, next = (i + 1) % bins;
    const score = ((maxR[prev] + 2 * maxR[i] + maxR[next]) / 4) * (0.7 + 0.3 * ((count[prev] + 2 * count[i] + count[next]) / (4 * maxC)));
    if (score > bestScore) { bestScore = score; bestBin = i; }
  }
  const ang = ((bestBin + 0.5) / bins) * 2 * Math.PI - Math.PI;
  const crownAxis = new THREE.Vector3().addScaledVector(u, Math.cos(ang)).addScaledVector(v, Math.sin(ang)).normalize();
  const shoulderAxis = new THREE.Vector3().crossVectors(crownAxis, holeAxis).normalize();
  allR.sort((a, b) => a - b);
  const outerRadius = allR.length ? allR[Math.floor(allR.length * 0.72)] : maxExtent * 0.45;
  const basis = new THREE.Matrix4().makeBasis(shoulderAxis, crownAxis, holeAxis);
  return { center, outerRadius, maxExtent, toCanonical: basis.clone().transpose() };
}

function cutOutline(cut) {
  if (cut === 'princess' || cut === 'baguette') return [[-1,-1],[1,-1],[1,1],[-1,1]];
  if (cut === 'emerald' || cut === 'radiant' || cut === 'asscher') return [[-0.65,-1],[0.65,-1],[1,-0.65],[1,0.65],[0.65,1],[-0.65,1],[-1,0.65],[-1,-0.65]];
  return Array.from({ length: 16 }, (_, i) => {
    const t = i * Math.PI / 8, c = Math.cos(t), s = Math.sin(t);
    if (cut === 'cushion') return [Math.sign(c)*Math.abs(c)**0.5, Math.sign(s)*Math.abs(s)**0.5];
    if (cut === 'pear') return [s*(0.65+0.35*c), -c];
    if (cut === 'marquise') return [c, Math.sign(s)*(1-Math.abs(c))**0.65];
    return [c, s];
  });
}

function makeGemGeometry(cut) {
  let outline = cutOutline(cut);
  const area = outline.reduce((sum, [x, y], i) => { const nx = outline[(i + 1) % outline.length]; return sum + x * nx[1] - nx[0] * y; }, 0);
  if (area < 0) outline = [...outline].reverse();
  const steps = [[0.53, 0.34], [1.0, 0.03], [1.0, -0.03]];
  const rings = steps.map(([sc, h]) => outline.map(([x, z]) => [x * sc * 0.5, h, z * sc * 0.5]));
  const tris = [];
  const push = (a, b, c) => tris.push(...a, ...b, ...c);
  const n = outline.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    push([0, 0.34, 0], rings[0][j], rings[0][i]);
    for (let k = 0; k < rings.length - 1; k++) {
      push(rings[k][i], rings[k][j], rings[k + 1][j]);
      push(rings[k][i], rings[k + 1][j], rings[k + 1][i]);
    }
    push(rings[rings.length - 1][i], rings[rings.length - 1][j], [0, -0.62, 0]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
  geo.computeVertexNormals();
  return geo;
}

function guessGemColor(stone, summary) {
  const txt = (stone.label + ' ' + summary).toLowerCase();
  if (stone.role === 'center' || stone.role === 'accent') {
    if (txt.includes('yellow') || txt.includes('citrine')) return '#ffe478';
    if (txt.includes('pink') || txt.includes('morganite')) return '#f7a6c4';
    if (txt.includes('ruby')) return '#c81d45';
    if (txt.includes('sapphire') || txt.includes('blue')) return '#2868d8';
  }
  return '#f4fbff';
}

window.assembleRing = async (modelUrl, analysisUrl) => {
  const analysis = await (await fetch(analysisUrl)).json();
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(modelUrl);
  const rawMetal = gltf.scene;

  const frame = estimateFrame(rawMetal);
  const assembly = new THREE.Group();
  assembly.name = 'jewel_assembly';

  const metalGroup = new THREE.Group();
  metalGroup.name = 'metal';
  rawMetal.position.sub(frame.center);
  const pivot = new THREE.Group();
  pivot.applyMatrix4(frame.toCanonical);
  pivot.add(rawMetal);
  metalGroup.add(pivot);

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xe2e4e8,
    metalness: 0.94,
    roughness: 0.16,
  });
  const metalMeshes = [];
  metalGroup.traverse(o => {
    if (o.isMesh) {
      o.geometry.computeVertexNormals();
      o.material = metalMat;
      metalMeshes.push(o);
    }
  });
  assembly.add(metalGroup);
  assembly.updateMatrixWorld(true);

  const raycaster = new THREE.Raycaster();
  const R = frame.outerRadius;
  const stones = analysis.stones || [];
  const boxSpan = s => ({ w: Math.max(1, s.box[3] - s.box[1]), h: Math.max(1, s.box[2] - s.box[0]), cx: (s.box[1] + s.box[3]) / 2 });
  const snap = (dir, fallbackR, embed, zSpread = 0.08) => {
    const d = dir.clone().normalize();
    const zOffsets = [0, -zSpread, zSpread, -zSpread * 2, zSpread * 2];
    let bestPoint = null, bestProj = -Infinity;
    for (const dz of zOffsets) {
      const origin = d.clone().multiplyScalar(frame.maxExtent * 1.4).add(new THREE.Vector3(0, 0, dz * frame.maxExtent));
      raycaster.set(origin, d.clone().negate());
      const hits = raycaster.intersectObjects(metalMeshes, false);
      if (hits.length) {
        const p = hits[0].point;
        const proj = p.dot(d);
        if (proj > bestProj) { bestProj = proj; bestPoint = p.clone(); }
      }
    }
    if (bestPoint) return { pos: bestPoint.addScaledVector(d, -embed), snapped: true };
    return { pos: d.clone().multiplyScalar(fallbackR), snapped: false };
  };

  // Measure actual 3D head width and top Y from the canonical mesh vertices.
  let hMinX = Infinity, hMaxX = -Infinity, hMaxY = -Infinity;
  const tmpV = new THREE.Vector3();
  for (const m of metalMeshes) {
    const pos = m.geometry.attributes.position;
    const stride = Math.max(1, Math.floor(pos.count / 10000));
    for (let i = 0; i < pos.count; i += stride) {
      tmpV.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (tmpV.y > R * 0.82 && Math.abs(tmpV.x) < R * 0.65) {
        if (tmpV.x < hMinX) hMinX = tmpV.x;
        if (tmpV.x > hMaxX) hMaxX = tmpV.x;
        if (tmpV.y > hMaxY) hMaxY = tmpV.y;
      }
    }
  }
  const headWidth = Number.isFinite(hMaxY) && hMaxX > hMinX ? hMaxX - hMinX : null;
  const headTopY = Number.isFinite(hMaxY) ? hMaxY : null;

  const placed = [];
  if (stones.length) {
    const centerStone = stones.find(s => s.role === 'center') || stones[0];
    const cs = boxSpan(centerStone);
    const rb = analysis.photoContext?.ringBox;
    const ringSpan = rb ? Math.max(rb[2] - rb[0], rb[3] - rb[1], 200) : 700;
    const rawW = 2 * R * Math.min(0.38, Math.max(0.16, cs.w / ringSpan));
    const cWidth = headWidth ? Math.min(rawW, headWidth * 0.82) : rawW;
    const cLen = cWidth * Math.min(1.5, Math.max(0.75, cs.h / cs.w));
    const cDepth = cWidth * 0.62;
    const cSnap = snap(new THREE.Vector3(0, 1, 0), R * 1.08, -cDepth * 0.06);
    if (headTopY !== null) cSnap.pos.y = Math.max(cSnap.pos.y, headTopY - cDepth * 0.06);
    placed.push({ s: centerStone, pos: cSnap.pos, normal: new THREE.Vector3(0, 1, 0), w: cWidth, l: cLen, d: cDepth, snapped: cSnap.snapped });

    const others = stones.filter(s => s.id !== centerStone.id);
    const shoulders = others.filter(s => s.role === 'shoulder');
    const paves = others.filter(s => s.role === 'pave');
    const accents = others.filter(s => s.role === 'accent');

    shoulders.forEach((s, idx) => {
      const sp = boxSpan(s);
      const side = sp.cx < cs.cx ? -1 : sp.cx > cs.cx ? 1 : (idx % 2 === 0 ? -1 : 1);
      const w = Math.min(cWidth * 0.62, Math.max(cWidth * 0.26, cWidth * (sp.w / cs.w)));
      const l = w * Math.min(1.5, Math.max(0.75, sp.h / sp.w));
      const theta = side * ((cWidth * 0.56 + w * 0.45) / Math.max(R, 1e-3));
      const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
      const sn = snap(dir, R * 1.02, w * 0.04, 0.10);
      placed.push({ s, pos: sn.pos, normal: dir, w, l, d: w * 0.58, snapped: sn.snapped });
    });

    if (paves.length) {
      const half = Math.ceil(paves.length / 2);
      const startA = Math.min(0.58, (cWidth * 0.68) / Math.max(R, 1e-3));
      const endA = Math.min(1.42, startA + 0.92);
      const mw = Math.min(cWidth * 0.16, Math.max(R * 0.055, ((endA - startA) * R) / Math.max(4, half) * 0.72));
      paves.forEach((s, i) => {
        const side = i < half ? -1 : 1;
        const slot = i < half ? i : i - half;
        const cnt = i < half ? half : Math.max(1, paves.length - half);
        const theta = side * (startA + (cnt > 1 ? slot / (cnt - 1) : 0) * (endA - startA));
        const dir = new THREE.Vector3(Math.sin(theta), Math.cos(theta), 0).normalize();
        const sn = snap(dir, R * 0.98, mw * 0.16, 0.10);
        placed.push({ s, pos: sn.pos, normal: dir, w: mw, l: mw, d: mw * 0.58, snapped: sn.snapped });
      });
    }

    accents.forEach(s => {
      const w = Math.max(R * 0.06, cWidth * 0.15);
      const isInner = s.label.toLowerCase().includes('inner') || s.label.toLowerCase().includes('inside');
      let pos = new THREE.Vector3(0, -R * 0.88, 0);
      let snapped = false;
      if (isInner) {
        raycaster.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -1, 0));
        const hits = raycaster.intersectObjects(metalMeshes, false);
        if (hits.length) { pos = hits[0].point.clone().add(new THREE.Vector3(0, w * 0.15, 0)); snapped = true; }
      }
      placed.push({ s, pos, normal: new THREE.Vector3(0, 1, 0), w, l: w, d: w * 0.55, snapped });
    });
  }

  const gemsGroup = new THREE.Group();
  gemsGroup.name = 'gemstones';
  const up = new THREE.Vector3(0, 1, 0);
  for (const p of placed) {
    const color = guessGemColor(p.s, analysis.summary || '');
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color),
      metalness: 0.05,
      roughness: 0.04,
      transmission: 0.88,
      ior: 2.417,
      thickness: p.d * 2.5,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.2,
    });
    const mesh = new THREE.Mesh(makeGemGeometry(p.s.cut), mat);
    mesh.name = p.s.id;
    mesh.position.copy(p.pos);
    mesh.quaternion.setFromUnitVectors(up, p.normal.clone().normalize());
    mesh.scale.set(p.w, p.d, p.l);
    gemsGroup.add(mesh);
  }
  assembly.add(gemsGroup);

  // Render 4-angle studio preview
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(1200, 300, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f5f2ec');
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const renderCopy = assembly.clone();
  const sBox = new THREE.Box3().setFromObject(renderCopy);
  const sCenter = sBox.getCenter(new THREE.Vector3());
  const sMax = Math.max(...sBox.getSize(new THREE.Vector3()).toArray(), 1e-4);
  renderCopy.position.sub(sCenter);
  renderCopy.scale.setScalar(1.45 / sMax);
  scene.add(renderCopy);

  const cam = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  const views = [[0, 0.35, 2.5], [1.9, 0.9, 1.6], [0, 2.5, 0.35], [-1.9, 0.9, -1.6]];
  renderer.setScissorTest(true);
  views.forEach(([x, y, z], i) => {
    cam.position.set(x, y, z);
    cam.lookAt(0, 0, 0);
    renderer.setViewport(i * 300, 0, 300, 300);
    renderer.setScissor(i * 300, 0, 300, 300);
    renderer.render(scene, cam);
  });
  const previewDataUrl = canvas.toDataURL('image/png');

  // Export assembled.glb with separate named metal + G001..G### gemstones
  const exporter = new GLTFExporter();
  const glbBuf = await new Promise((resolve, reject) =>
    exporter.parse(assembly, resolve, reject, { binary: true })
  );
  const bytes = new Uint8Array(glbBuf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));

  return {
    previewDataUrl,
    glbBase64: btoa(bin),
    placed: placed.map(p => ({
      id: p.s.id, role: p.s.role, cut: p.s.cut,
      position: [Number(p.pos.x.toFixed(4)), Number(p.pos.y.toFixed(4)), Number(p.pos.z.toFixed(4))],
      normal: [Number(p.normal.x.toFixed(4)), Number(p.normal.y.toFixed(4)), Number(p.normal.z.toFixed(4))],
      widthUnits: Number(p.w.toFixed(4)), lengthUnits: Number(p.l.toFixed(4)), depthUnits: Number(p.d.toFixed(4)),
      surfaceSnapped: p.snapped,
    })),
  };
};
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url || '/';
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(html); }
    if (url.startsWith('/three/')) {
      const data = await readFile(path.join(threeDir, url.slice('/three/'.length)));
      res.writeHead(200, { 'content-type': 'application/javascript' }); return res.end(data);
    }
    if (fileMap.has(url)) {
      const data = await readFile(fileMap.get(url));
      res.writeHead(200, { 'content-type': url.endsWith('.json') ? 'application/json' : 'model/gltf-binary' });
      return res.end(data);
    }
    res.writeHead(404); res.end('Not found');
  } catch (e) { res.writeHead(500); res.end(String(e)); }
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
  const outRoot = path.resolve('artifacts/gate3-assembled/2026-11-22');
  await mkdir(outRoot, { recursive: true });
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof window.assembleRing === 'function');
    const result = await page.evaluate(([m, a]) => window.assembleRing(m, a), [`/model-${i}.glb`, `/analysis-${i}.json`]);
    const dir = path.join(outRoot, p.name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'assembled-4view.png'), Buffer.from(result.previewDataUrl.split(',')[1], 'base64'));
    await writeFile(path.join(dir, 'assembled.glb'), Buffer.from(result.glbBase64, 'base64'));

    const analysis = JSON.parse(await readFile(path.resolve(p.analysis), 'utf8'));
    const spec = {
      schemaVersion: '1.0.0',
      generatedAt: new Date().toISOString(),
      category: analysis.category,
      title: analysis.title,
      summary: analysis.summary,
      design: {
        shankStyle: analysis.ring.shankStyle ?? 'unknown',
        settingType: analysis.ring.settingType,
        prongCount: analysis.ring.prongCount,
        stoneZoneCount: analysis.stoneZones?.length ?? 0,
      },
      gemstones: result.placed,
      quality: {
        visualAssetReady: true,
        manufacturingReady: false,
        physicalScaleKnown: false,
        snappedCount: result.placed.filter(x => x.surfaceSnapped).length,
        totalStones: result.placed.length,
        warnings: [...analysis.warnings, 'Visual 3D reference asset for marketplace preview; manufacturing requires verified millimeter CAD sign-off.'],
      },
      assets: {
        metalGlb: p.glb,
        assembledGlb: path.join('artifacts/gate3-assembled/2026-11-22', p.name, 'assembled.glb'),
        preview4View: path.join('artifacts/gate3-assembled/2026-11-22', p.name, 'assembled-4view.png'),
      },
    };
    await writeFile(path.join(dir, 'marketplace-spec.json'), JSON.stringify(spec, null, 2));
    console.log('GATE3_DONE:', p.name, `stones=${result.placed.length}`, `snapped=${spec.quality.snappedCount}`, dir);
  }
} finally {
  await browser.close();
  server.close();
}
