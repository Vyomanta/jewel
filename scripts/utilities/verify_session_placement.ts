import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { gemstoneTriangles } from '../../apps/web/src/lib/assembly';
import { parseGlbToThreeGroup } from '../../apps/web/src/lib/reconstruction/cad-exporter';
import { estimateRingFrame } from '../../apps/web/src/lib/reconstruction/ring-frame';
import { placeStonesOnRingMesh } from '../../apps/web/src/lib/reconstruction/stone-placement';

const sessionId = process.argv[2] ?? '577adcad-3d26-4695-b9f2-3a8136821487';
const dir = path.resolve(process.cwd(), 'artifacts/web-lab/sessions', sessionId);
const files = await readdir(dir);
const glbFile = files.find(f => f.startsWith('metal-') && f.endsWith('.glb'))!;
const glbPath = path.join(dir, glbFile);
const glbBuf = await readFile(glbPath);
const analysis = JSON.parse(await readFile(path.join(dir, 'analysis.json'), 'utf8'));

const model = await parseGlbToThreeGroup(glbBuf);
const rawFrame = estimateRingFrame(model);
const canonical = new THREE.Group();
canonical.add(model);
canonical.applyMatrix4(rawFrame.toCanonical);
canonical.updateMatrixWorld(true);
const canonFrame = estimateRingFrame(canonical);

const { placed, quality } = placeStonesOnRingMesh(canonical, canonFrame, analysis);
console.log('GLB:', glbFile, 'placed:', placed.length, 'overlaps:', quality.overlapPairs.length, 'floating:', quality.floatingStoneIds.length);
const up = new THREE.Vector3(0, 1, 0);
const stones = placed.map(p => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(gemstoneTriangles(p.cut), 3));
  geo.scale(p.width, p.depth, p.length);
  const q = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(...p.normal).normalize());
  const mat = new THREE.Matrix4().compose(new THREE.Vector3(...p.position), q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);
  return { id: p.id, role: p.role, color: p.color, triangles: Array.from(geo.attributes.position!.array) };
});

const outAssembly = path.join(dir, 'verify_assembly.json');
await writeFile(outAssembly, JSON.stringify({ toCanonical: Array.from(rawFrame.toCanonical.elements), stones }));
console.log('Wrote:', outAssembly);
