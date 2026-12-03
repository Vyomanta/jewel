'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { LabSession } from '@/lib/lab-schema';
import { CUSTOMIZABLE_MAIN_CUTS, type CustomizableCut } from '@/lib/reconstruction/adaptive-head';
import {
  buildRepeatingJewelry3D,
  extractRepeatingJewelryDNA,
  type RepeatingJewelryDNA,
} from '@/lib/parametric/repeating-jewelry';
import { createStudioDiamondEnvTexture } from '@/lib/shaders/diamond-tracer';
import { auditAndEnforceManufacturingQA } from '@/lib/parametric/jewelry-expert';
import ManufacturingQaCard, { type ParametricCadExportLinks } from './ManufacturingQaCard';

const GEM_SWATCHES = [
  { name: 'Royal Blue Sapphire', hex: '#1248a8' },
  { name: 'White Diamond', hex: '#f4fbff' },
  { name: 'Emerald', hex: '#0d7a46' },
  { name: 'Ruby', hex: '#b8143b' },
  { name: 'Pink Sapphire', hex: '#c81d66' },
  { name: 'Canary Yellow', hex: '#f5c736' },
  { name: 'Amethyst', hex: '#6e3bc9' },
] as const;

const METAL_PRESETS = [
  { name: 'Platinum / 18K White Gold', hex: '#e8ecf0' },
  { name: '18K Yellow Gold', hex: '#e6c278' },
  { name: '18K Rose Gold', hex: '#e0a387' },
] as const;

export default function RepeatingJewelryStudio({
  session,
  onCadExported,
}: {
  session: LabSession;
  onCadExported?: (links: ParametricCadExportLinks) => void;
}) {
  const initialDna = useMemo(() => extractRepeatingJewelryDNA(session.analysis), [session.analysis]);
  const [dna, setDna] = useState<RepeatingJewelryDNA>(initialDna);
  const [backdrop, setBackdrop] = useState<'black' | 'white'>('black');
  const [stoneCount, setStoneCount] = useState(0);
  const [error, setError] = useState('');
  const [exportingCad, setExportingCad] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportResult, setExportResult] = useState<ParametricCadExportLinks | null>(null);

  const qaEval = useMemo(
    () => auditAndEnforceManufacturingQA({ kind: 'repeating', dna }, { autoFix: true }),
    [dna],
  );

  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    diamondEnv: THREE.DataTexture;
    holder: THREE.Group;
    disposeBuilt?: () => void;
  } | null>(null);

  useEffect(() => {
    setDna(extractRepeatingJewelryDNA(session.analysis));
  }, [session.id, session.analysisRevision]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let cancelled = false;
    let raf = 0;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setError('WebGL is unavailable in this browser.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#07080b');
    const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 2000);
    camera.position.set(0, -18, 260);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = 40;
    controls.maxDistance = 650;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTex = pmrem.fromScene(room, 0.04).texture;
    scene.environment = envTex;
    const diamondEnv = createStudioDiamondEnvTexture();

    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(90, 140, 180);
    const fill = new THREE.DirectionalLight(0xe6f0ff, 1.7);
    fill.position.set(-120, 60, 100);
    const rim = new THREE.DirectionalLight(0xffffff, 2.0);
    rim.position.set(0, 90, -160);
    scene.add(key, fill, rim, new THREE.HemisphereLight(0xffffff, 0x303038, 1.1));

    const holder = new THREE.Group();
    holder.name = 'Repeating_Jewelry_Holder';
    scene.add(holder);

    engineRef.current = { renderer, scene, camera, controls, diamondEnv, holder };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const loop = () => {
      if (cancelled) return;
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      engineRef.current?.disposeBuilt?.();
      engineRef.current = null;
      controls.dispose();
      diamondEnv.dispose();
      envTex.dispose();
      room.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.scene.background = new THREE.Color(backdrop === 'black' ? '#07080b' : '#f2efe9');
  }, [backdrop]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.disposeBuilt?.();
    e.holder.clear();

    const built = buildRepeatingJewelry3D(dna, { diamondEnv: e.diamondEnv });
    e.holder.add(built.root);
    e.disposeBuilt = built.dispose;
    setStoneCount(built.totalStoneCount);

    const box = new THREE.Box3().setFromObject(built.root);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 40);
    e.camera.position.set(0, -maxDim * 0.12, maxDim * 1.95);
    e.controls.target.set(0, 0, 0);
    e.controls.update();
  }, [dna]);

  function saveBlob(blob: Blob, name: string) {
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  async function downloadGlb() {
    const e = engineRef.current;
    if (!e) return;
    const clone = e.holder.clone(true);
    clone.traverse(o => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.ShaderMaterial && o.userData?.exportMaterial instanceof THREE.Material) {
        o.material = o.userData.exportMaterial;
      }
    });
    const glb = await new GLTFExporter().parseAsync(clone, { binary: true });
    if (glb instanceof ArrayBuffer) {
      saveBlob(new Blob([glb], { type: 'model/gltf-binary' }), `modular-${dna.category}-${dna.layout}.glb`);
    }
  }

  function downloadStl() {
    const e = engineRef.current;
    if (!e) return;
    const metalOnly = e.holder.getObjectByName('Modular_Metal_Assembly');
    if (!metalOnly) return;
    const res = new STLExporter().parse(metalOnly, { binary: true });
    const bytes = new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
    saveBlob(new Blob([bytes], { type: 'model/stl' }), `modular-${dna.category}-metal-mm.stl`);
  }

  return (
    <div className="viewer-card">
      <div className="panel" style={{ marginBottom: '0.6rem', padding: '0.7rem 0.9rem' }}>
        <p className="eyebrow" style={{ margin: 0 }}>
          1-MOTIF MODULAR {dna.category.toUpperCase()} ENGINE · {dna.unitCount} UNITS · {stoneCount} SEATED GEMSTONES (MILLIMETERS)
        </p>
        <p className="muted tiny" style={{ margin: '0.25rem 0 0' }}>
          Procedural interpretation of one motif repeated along a wrist or collar curve. This concept is separate from verified photo reconstruction and requires review.
        </p>
      </div>

      <div ref={mountRef} className="viewer-canvas" aria-label="Interactive modular necklace or bracelet 3D viewer" />
      {error && <p className="error">{error}</p>}

      <div className="viewer-controls">
        <label>
          Backdrop
          <select value={backdrop} onChange={e => setBackdrop(e.target.value as 'black' | 'white')}>
            <option value="black">Black Velvet</option>
            <option value="white">Studio White</option>
          </select>
        </label>
        <label>
          Metal Alloy
          <select
            value={dna.metalColorHex}
            onChange={e => {
              const p = METAL_PRESETS.find(m => m.hex === e.target.value);
              setDna(prev => ({ ...prev, metalColorHex: e.target.value, metalName: p?.name ?? prev.metalName }));
            }}
          >
            {METAL_PRESETS.map(m => (
              <option key={m.hex} value={m.hex}>{m.name}</option>
            ))}
          </select>
        </label>
        <label>
          Center Gem Cut
          <select
            value={dna.centerCut}
            onChange={e => setDna(prev => ({ ...prev, centerCut: e.target.value as CustomizableCut }))}
          >
            {CUSTOMIZABLE_MAIN_CUTS.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Center Gem Color
          <select
            value={dna.centerColorHex}
            onChange={e => setDna(prev => ({ ...prev, centerColorHex: e.target.value }))}
          >
            {GEM_SWATCHES.map(g => (
              <option key={g.hex} value={g.hex}>{g.name}</option>
            ))}
          </select>
        </label>
        <label>
          Cluster Count ({dna.unitCount})
          <input
            type="range"
            min={10}
            max={44}
            step={1}
            value={dna.unitCount}
            onChange={e => setDna(prev => ({ ...prev, unitCount: Number(e.target.value) }))}
          />
        </label>
        <label>
          Focal Size ({dna.focalStoneWidthMm.toFixed(1)} mm)
          <input
            type="range"
            min={2.6}
            max={11.0}
            step={0.2}
            value={dna.focalStoneWidthMm}
            onChange={e => setDna(prev => ({ ...prev, focalStoneWidthMm: Number(e.target.value) }))}
          />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={dna.hasHalo}
            onChange={e => setDna(prev => ({ ...prev, hasHalo: e.target.checked, haloStoneCount: e.target.checked ? Math.max(10, prev.haloStoneCount) : 0 }))}
          />
          Diamond Halos
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={dna.graduated}
            onChange={e => setDna(prev => ({ ...prev, graduated: e.target.checked }))}
          />
          Graduated Front Drop
        </label>
      </div>

      <ManufacturingQaCard
        qa={qaEval.report}
        exporting={exportingCad}
        exportError={exportError}
        exportResult={exportResult}
        canExportServer={Boolean(session?.id)}
        onExportCad={async () => {
          setExportingCad(true);
          setExportError('');
          try {
            const response = await fetch(`/api/sessions/${session.id}/parametric-cad`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                kind: 'repeating',
                dna,
                enforceSafeTolerances: true,
                targetMetal: dna.metalName,
              }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error ?? 'Failed to export shopkeeper CAD.');
            const links: ParametricCadExportLinks = {
              zipUrl: data.zipUrl,
              master3dmUrl: data.master3dmUrl,
              masterStepUrl: data.masterStepUrl,
              stlUrl: data.stlUrl,
              brepCount: data.cadReport?.roundTrip3dm?.brepCount ?? 0,
              stoneCount: data.cadReport?.stoneCount ?? stoneCount,
              autoAdjustments: data.qaReport?.autoAdjustments ?? [],
            };
            setExportResult(links);
            onCadExported?.(links);
          } catch (err) {
            setExportError((err as Error).message);
          } finally {
            setExportingCad(false);
          }
        }}
      />

      <div className="button-row" style={{ marginTop: '0.65rem' }}>
        <button className="secondary" onClick={downloadGlb}>Download Modular 3D GLB</button>
        <button className="secondary" onClick={downloadStl}>Download Millimeter Metal STL</button>
      </div>
    </div>
  );
}
