'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { LabSession } from '@/lib/lab-schema';
import { CUSTOMIZABLE_MAIN_CUTS, type CustomizableCut } from '@/lib/reconstruction/adaptive-head';
import { createStudioDiamondEnvTexture } from '@/lib/shaders/diamond-tracer';
import { METAL_SWATCHES } from '@/lib/parametric/ring-dna';
import {
  EARRING_BACKINGS,
  EARRING_STYLES,
  extractEarringDNAFromAnalysis,
  type EarringBacking,
  type EarringStyle,
  type ParametricEarringDNA,
} from '@/lib/parametric/earring-dna';
import { buildParametricEarring } from '@/lib/parametric/earring-builder';
import { auditAndEnforceManufacturingQA } from '@/lib/parametric/jewelry-expert';
import ManufacturingQaCard, { type ParametricCadExportLinks } from './ManufacturingQaCard';

const GEM_SWATCHES = [
  { name: 'White Diamond', hex: '#f4fbff' },
  { name: 'Canary Yellow', hex: '#ffe66d' },
  { name: 'Pink Diamond', hex: '#f9c6d4' },
  { name: 'Blue Sapphire', hex: '#1248a8' },
  { name: 'Emerald', hex: '#0d7a46' },
  { name: 'Ruby', hex: '#b8143b' },
  { name: 'Amethyst', hex: '#8a56e8' },
] as const;

type Props = {
  session?: LabSession | null;
  targetMetal: string;
  onCadExported?: (links: ParametricCadExportLinks) => void;
};

export default function ParametricEarringStudio({ session, targetMetal, onCadExported }: Props) {
  const initialDna = useMemo(
    () => extractEarringDNAFromAnalysis(session?.analysis, targetMetal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session?.id, session?.analysisRevision],
  );

  const [dna, setDna] = useState<ParametricEarringDNA>(initialDna);
  const [backdrop, setBackdrop] = useState<'black' | 'white'>('black');
  const [roughness, setRoughness] = useState(0.08);
  const [stoneCount, setStoneCount] = useState(0);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportResult, setExportResult] = useState<ParametricCadExportLinks | null>(null);

  useEffect(() => {
    setDna(initialDna);
    setExportResult(null);
  }, [initialDna]);

  const qaEval = useMemo(
    () => auditAndEnforceManufacturingQA({ kind: 'earring', dna }, { autoFix: true }),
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
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);
    camera.position.set(10, 6, 42);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = 10;
    controls.maxDistance = 160;
    controls.update();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTex = pmrem.fromScene(room, 0.04).texture;
    scene.environment = envTex;
    const diamondEnv = createStudioDiamondEnvTexture();

    const key = new THREE.DirectionalLight(0xffffff, 3.4);
    key.position.set(25, 35, 40);
    const fill = new THREE.DirectionalLight(0xe6f0ff, 1.8);
    fill.position.set(-30, 18, 20);
    const rim = new THREE.DirectionalLight(0xffffff, 2.2);
    rim.position.set(0, 26, -35);
    scene.add(key, fill, rim, new THREE.HemisphereLight(0xffffff, 0x303038, 1.1));

    const holder = new THREE.Group();
    holder.name = 'Parametric_Earring_Holder';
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

    const built = buildParametricEarring(dna, { diamondEnv: e.diamondEnv, roughness });
    e.holder.add(built.root);
    e.disposeBuilt = built.dispose;
    setStoneCount(built.stats.totalStones);

    const box = new THREE.Box3().setFromObject(built.root);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 14);
    e.controls.target.copy(center);
    e.camera.position.set(center.x + maxDim * 0.35, center.y + maxDim * 0.2, center.z + maxDim * 1.9);
    e.controls.update();
  }, [dna, roughness]);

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
      saveBlob(new Blob([glb], { type: 'model/gltf-binary' }), `parametric-earring-${dna.style}.glb`);
    }
  }

  function downloadMetalStl() {
    const e = engineRef.current;
    if (!e) return;
    const metalOnly = e.holder.getObjectByName('Parametric_Metal_Assembly');
    if (!metalOnly) return;
    const res = new STLExporter().parse(metalOnly, { binary: true });
    const bytes = new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
    saveBlob(new Blob([bytes], { type: 'model/stl' }), `parametric-earring-${dna.style}-metal-mm.stl`);
  }

  async function exportShopkeeperCad() {
    if (!session?.id) return;
    setExporting(true);
    setExportError('');
    try {
      const response = await fetch(`/api/sessions/${session.id}/parametric-cad`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'earring',
          dna,
          enforceSafeTolerances: true,
          targetMetal: dna.metal.name,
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
      setExporting(false);
    }
  }

  const isHoop = dna.style === 'hoop' || dna.style === 'huggie';

  return (
    <div className="viewer-card">
      <div className="panel" style={{ marginBottom: '0.6rem', padding: '0.7rem 0.9rem' }}>
        <p className="eyebrow" style={{ margin: 0 }}>
          PARAMETRIC NURBS EARRING STUDIO · {dna.style.replace('_', ' ').toUpperCase()} ({dna.pairMode.toUpperCase()}) · {stoneCount} GEMSTONES (MILLIMETERS)
        </p>
        <p className="muted tiny" style={{ margin: '0.25rem 0 0' }}>
          Instant millimeter-calibrated CAD synthesis with precision posts, hinges, and baskets. Exports native Rhino NURBS `.3dm` + ISO `.step` + `.stl` for your CAD vendor.
        </p>
      </div>

      <div ref={mountRef} className="viewer-canvas" aria-label="Interactive parametric 3D earring viewer" />
      {error && <p className="error">{error}</p>}

      <div className="viewer-controls">
        <label>
          Earring Style
          <select
            value={dna.style}
            onChange={e => {
              const style = e.target.value as EarringStyle;
              setDna(prev => ({
                ...prev,
                style,
                backing: style === 'hoop' || style === 'huggie' ? 'hinged_latch' : prev.backing === 'hinged_latch' ? 'post_butterfly' : prev.backing,
                halo: { ...prev.halo, enabled: style === 'halo_stud' ? true : prev.halo.enabled },
              }));
              setExportResult(null);
            }}
          >
            {EARRING_STYLES.map(s => (
              <option key={s} value={s}>
                {s.replace('_', ' ').replace(/\b\w/g, m => m.toUpperCase())}
              </option>
            ))}
          </select>
        </label>

        <label>
          Pair / Single
          <select
            value={dna.pairMode}
            onChange={e => {
              setDna(prev => ({ ...prev, pairMode: e.target.value as 'pair' | 'single' }));
              setExportResult(null);
            }}
          >
            <option value="pair">Matched Pair (2)</option>
            <option value="single">Single Earring (1)</option>
          </select>
        </label>

        <label>
          Metal Alloy
          <select
            value={dna.metal.hex}
            onChange={e => {
              const sw = METAL_SWATCHES.find(m => m.hex === e.target.value);
              setDna(prev => ({ ...prev, metal: { hex: e.target.value, name: sw?.label ?? prev.metal.name } }));
              setExportResult(null);
            }}
          >
            {METAL_SWATCHES.map(m => (
              <option key={m.hex} value={m.hex}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        {!isHoop && (
          <>
            <label>
              Backing Type
              <select
                value={dna.backing}
                onChange={e => {
                  setDna(prev => ({ ...prev, backing: e.target.value as EarringBacking }));
                  setExportResult(null);
                }}
              >
                {EARRING_BACKINGS.filter(b => b !== 'hinged_latch').map(b => (
                  <option key={b} value={b}>
                    {b.replace('_', ' ').replace(/\b\w/g, m => m.toUpperCase())}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Center Cut
              <select
                value={dna.center.cut}
                onChange={e => {
                  setDna(prev => ({ ...prev, center: { ...prev.center, cut: e.target.value as CustomizableCut } }));
                  setExportResult(null);
                }}
              >
                {CUSTOMIZABLE_MAIN_CUTS.map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Stone Size ({dna.center.widthMm.toFixed(1)} mm)
              <input
                type="range"
                min={2.5}
                max={10.0}
                step={0.2}
                value={dna.center.widthMm}
                onChange={e => {
                  setDna(prev => ({ ...prev, center: { ...prev.center, widthMm: Number(e.target.value) } }));
                  setExportResult(null);
                }}
              />
            </label>

            <label>
              Setting Style
              <select
                value={dna.center.settingStyle}
                onChange={e => {
                  setDna(prev => ({ ...prev, center: { ...prev.center, settingStyle: e.target.value as 'prong' | 'bezel' } }));
                  setExportResult(null);
                }}
              >
                <option value="prong">Prong Basket</option>
                <option value="bezel">Full Bezel</option>
              </select>
            </label>

            <label>
              Prongs
              <select
                value={dna.center.prongCount}
                onChange={e => {
                  setDna(prev => ({ ...prev, center: { ...prev.center, prongCount: Number(e.target.value) as 4 | 6 } }));
                  setExportResult(null);
                }}
              >
                <option value={4}>4 Prongs</option>
                <option value={6}>6 Prongs</option>
              </select>
            </label>

            <label className="checkbox">
              <input
                type="checkbox"
                checked={dna.halo.enabled}
                onChange={e => {
                  setDna(prev => ({
                    ...prev,
                    style: prev.style === 'stud' && e.target.checked ? 'halo_stud' : prev.style === 'halo_stud' && !e.target.checked ? 'stud' : prev.style,
                    halo: { ...prev.halo, enabled: e.target.checked },
                  }));
                  setExportResult(null);
                }}
              />
              Diamond Halo
            </label>
          </>
        )}

        {dna.style === 'drop' && (
          <label>
            Drop Length ({dna.drop.dropLengthMm.toFixed(0)} mm)
            <input
              type="range"
              min={10}
              max={32}
              step={1}
              value={dna.drop.dropLengthMm}
              onChange={e => {
                setDna(prev => ({ ...prev, drop: { ...prev.drop, dropLengthMm: Number(e.target.value) } }));
                setExportResult(null);
              }}
            />
          </label>
        )}

        {isHoop && (
          <>
            <label>
              Hoop Diameter ({dna.hoop.outerDiameterMm.toFixed(1)} mm)
              <input
                type="range"
                min={10}
                max={42}
                step={0.5}
                value={dna.hoop.outerDiameterMm}
                onChange={e => {
                  setDna(prev => ({ ...prev, hoop: { ...prev.hoop, outerDiameterMm: Number(e.target.value) } }));
                  setExportResult(null);
                }}
              />
            </label>

            <label>
              Hoop Width ({dna.hoop.tubeWidthMm.toFixed(1)} mm)
              <input
                type="range"
                min={1.6}
                max={5.0}
                step={0.2}
                value={dna.hoop.tubeWidthMm}
                onChange={e => {
                  setDna(prev => ({ ...prev, hoop: { ...prev.hoop, tubeWidthMm: Number(e.target.value) } }));
                  setExportResult(null);
                }}
              />
            </label>

            <label className="checkbox">
              <input
                type="checkbox"
                checked={dna.hoop.paveEnabled}
                onChange={e => {
                  setDna(prev => ({ ...prev, hoop: { ...prev.hoop, paveEnabled: e.target.checked } }));
                  setExportResult(null);
                }}
              />
              Front Pavé Diamonds
            </label>
          </>
        )}

        <label>
          Gem Color
          <select
            value={dna.center.color}
            onChange={e => {
              setDna(prev => ({ ...prev, center: { ...prev.center, color: e.target.value } }));
              setExportResult(null);
            }}
          >
            {GEM_SWATCHES.map(g => (
              <option key={g.hex} value={g.hex}>
                {g.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Backdrop
          <select value={backdrop} onChange={e => setBackdrop(e.target.value as 'black' | 'white')}>
            <option value="black">Black Velvet</option>
            <option value="white">Studio White</option>
          </select>
        </label>

        <label>
          Polish ({roughness.toFixed(2)})
          <input type="range" min={0.04} max={0.35} step={0.02} value={roughness} onChange={e => setRoughness(Number(e.target.value))} />
        </label>
      </div>

      <ManufacturingQaCard
        qa={qaEval.report}
        exporting={exporting}
        exportError={exportError}
        exportResult={exportResult}
        onExportCad={exportShopkeeperCad}
        canExportServer={Boolean(session?.id)}
      />

      <div className="button-row" style={{ marginTop: '0.65rem' }}>
        <button type="button" className="secondary" onClick={downloadGlb}>
          Download Parametric GLB (mm)
        </button>
        <button type="button" className="secondary" onClick={downloadMetalStl}>
          Download Metal STL (mm)
        </button>
      </div>
    </div>
  );
}
