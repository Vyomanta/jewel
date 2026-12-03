'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { LabSession } from '@/lib/lab-schema';
import { CUSTOMIZABLE_MAIN_CUTS, type CustomizableCut } from '@/lib/reconstruction/adaptive-head';
import { RING_SIZES, ringSizeToMm } from '@/lib/reconstruction/ring-calibration';
import { createStudioDiamondEnvTexture } from '@/lib/shaders/diamond-tracer';
import {
  extractRingDNAFromAnalysis,
  METAL_SWATCHES,
  SIDE_STONE_CUTS,
  type ParametricRingDNA,
  type ParametricShankStyle,
  type SideStoneCut,
} from '@/lib/parametric/ring-dna';
import { buildParametricRing } from '@/lib/parametric/ring-builder';
import { auditAndEnforceManufacturingQA } from '@/lib/parametric/jewelry-expert';
import ManufacturingQaCard, { type ParametricCadExportLinks } from './ManufacturingQaCard';

const GEM_SWATCHES = [
  { name: 'White Diamond', hex: '#f4fbff' },
  { name: 'Canary Yellow', hex: '#ffe66d' },
  { name: 'Pink Diamond', hex: '#f9c6d4' },
  { name: 'Blue Sapphire', hex: '#4f9eff' },
  { name: 'Emerald', hex: '#3bc982' },
  { name: 'Ruby', hex: '#e83d5d' },
  { name: 'Amethyst', hex: '#a86bf5' },
] as const;

type Props = {
  session?: LabSession | null;
  ringSizeUs: number;
  targetMetal: string;
  onRingSizeChange?: (size: number) => void;
  onCadExported?: (links: ParametricCadExportLinks) => void;
};

export default function ParametricRingStudio({
  session,
  ringSizeUs,
  targetMetal,
  onRingSizeChange,
  onCadExported,
}: Props) {
  const initialDna = useMemo(
    () => extractRingDNAFromAnalysis(session?.analysis, ringSizeUs, targetMetal),
    // Initialize from the active session once; user edits live inside `dna` state
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session?.id, session?.analysisRevision],
  );

  const [dna, setDna] = useState<ParametricRingDNA>(initialDna);
  const [backdrop, setBackdrop] = useState<'black' | 'white'>('black');
  const [exposure, setExposure] = useState(1.25);
  const [roughness, setRoughness] = useState(0.08);
  const [selectedStoneIds, setSelectedStoneIds] = useState<string[]>([]);
  const [stoneIdCatalog, setStoneIdCatalog] = useState<{ halo: string[]; side: string[] }>({ halo: [], side: [] });
  const [stats, setStats] = useState({ totalStones: 0, haloStones: 0, sideStones: 0, centerWidthMm: 6.5, centerLengthMm: 6.5 });
  const [error, setError] = useState('');
  const [exportingCad, setExportingCad] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportResult, setExportResult] = useState<ParametricCadExportLinks | null>(null);

  const qaEval = useMemo(
    () => auditAndEnforceManufacturingQA({ kind: 'ring', dna }, { autoFix: true }),
    [dna],
  );

  useEffect(() => {
    setDna(initialDna);
    setSelectedStoneIds([]);
    setExportResult(null);
  }, [initialDna]);

  const mountRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    ringContainer: THREE.Group;
    diamondEnv: THREE.DataTexture;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
  } | null>(null);

  // Initialize Three.js WebGL stage once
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
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 400);
    camera.position.set(16, 22, 24);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 3.5, 0);
    controls.minDistance = 8;
    controls.maxDistance = 120;
    controls.update();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTex = pmrem.fromScene(room, 0.04).texture;
    scene.environment = envTex;
    const diamondEnv = createStudioDiamondEnvTexture();

    const key = new THREE.DirectionalLight(0xffffff, 3.4);
    key.position.set(25, 35, 35);
    const fill = new THREE.DirectionalLight(0xe6f0ff, 1.8);
    fill.position.set(-30, 18, -22);
    const rim = new THREE.DirectionalLight(0xffffff, 2.2);
    rim.position.set(0, 26, -35);
    scene.add(key, fill, rim, new THREE.HemisphereLight(0xffffff, 0x303038, 1.1));

    const ringContainer = new THREE.Group();
    ringContainer.name = 'ParametricRingContainer';
    scene.add(ringContainer);

    engineRef.current = { renderer, scene, ringContainer, diamondEnv, camera, controls };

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
      disposeGroup(ringContainer);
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

  // Rebuild parametric ring instantaneously whenever DNA, roughness, or selection changes
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    disposeGroup(e.ringContainer);
    const built = buildParametricRing(dna, {
      diamondEnv: e.diamondEnv,
      roughness,
      selectedStoneIds,
    });
    e.ringContainer.add(built.root);
    setStoneIdCatalog({ halo: built.stoneIds.halo, side: built.stoneIds.side });
    setStats({
      totalStones: built.stats.totalStones,
      haloStones: built.stats.haloStones,
      sideStones: built.stats.sideStones,
      centerWidthMm: built.stats.centerWidthMm,
      centerLengthMm: built.stats.centerLengthMm,
    });
  }, [dna, roughness, selectedStoneIds]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.scene.background = new THREE.Color(backdrop === 'black' ? '#07080b' : '#f2efe9');
    e.renderer.toneMappingExposure = exposure;
  }, [backdrop, exposure]);

  function disposeGroup(group: THREE.Group) {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse(o => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
          if (o.userData.exportMaterial instanceof THREE.Material) {
            o.userData.exportMaterial.dispose();
          }
        }
      });
    }
  }

  function handlePointerDown(ev: React.PointerEvent<HTMLDivElement>) {
    pointerDownRef.current = { x: ev.clientX, y: ev.clientY };
  }

  function handlePointerUp(ev: React.PointerEvent<HTMLDivElement>) {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!start || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 5) return;
    const e = engineRef.current;
    const el = mountRef.current;
    if (!e || !el) return;
    const rect = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, e.camera);
    const gems = e.ringContainer.getObjectByName('Parametric_Gemstones');
    if (!gems) return;
    const selectable = gems.children.filter(
      c => c instanceof THREE.Mesh && c.userData?.stoneId && c.userData?.stoneRole !== 'center',
    );
    const hits = rc.intersectObjects(selectable, false);
    if (hits.length === 0) {
      if (!ev.shiftKey) setSelectedStoneIds([]);
      return;
    }
    const id = String(hits[0]!.object.userData.stoneId);
    setSelectedStoneIds(prev => {
      if (ev.shiftKey) return prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      return prev.length === 1 && prev[0] === id ? [] : [id];
    });
  }

  function applyColorToSelected(hex: string) {
    if (selectedStoneIds.length === 0) return;
    setDna(prev => {
      const next = { ...prev.stoneColorOverrides };
      for (const id of selectedStoneIds) next[id] = hex;
      return { ...prev, stoneColorOverrides: next };
    });
  }

  function setAllMetalHex(hex: string) {
    setDna(prev => ({
      ...prev,
      metal: { shankHex: hex, headHex: hex, haloHex: hex },
    }));
  }

  function saveBlob(blob: Blob, filename: string) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function downloadGlb() {
    const e = engineRef.current;
    if (!e) return;
    const clone = e.ringContainer.clone(true);
    clone.traverse(o => {
      if (o instanceof THREE.Mesh && o.userData.exportMaterial instanceof THREE.Material) {
        o.material = o.userData.exportMaterial;
      }
    });
    const glb = await new GLTFExporter().parseAsync(clone, { binary: true });
    if (glb instanceof ArrayBuffer) {
      saveBlob(new Blob([glb], { type: 'model/gltf-binary' }), `parametric-${dna.center.cut}-us${dna.ringSizeUs}.glb`);
    }
  }

  function downloadMetalStl() {
    const e = engineRef.current;
    if (!e) return;
    const metal = e.ringContainer.getObjectByName('Parametric_Metal_Assembly');
    if (!metal) return;
    const stl = new STLExporter().parse(metal, { binary: true }) as DataView;
    const bytes = new Uint8Array(stl.buffer, stl.byteOffset, stl.byteLength).slice();
    saveBlob(new Blob([bytes], { type: 'model/stl' }), `parametric-metal-${dna.center.cut}-us${dna.ringSizeUs}.stl`);
  }

  return (
    <div className="viewer-card">
      <div
        ref={mountRef}
        className="viewer-canvas"
        aria-label="Interactive parametric modular 3D ring"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        style={{ cursor: 'pointer' }}
      />
      {error && <p className="error">{error}</p>}

      {/* Click-to-color side/halo diamond bar */}
      <div
        className="panel"
        style={{
          marginTop: '0.55rem',
          padding: '0.65rem 0.9rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '0.5rem',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ fontSize: '0.82rem' }}>
          {selectedStoneIds.length > 0 ? (
            <>
              <strong>Selected ({selectedStoneIds.length}):</strong> {selectedStoneIds.slice(0, 4).join(', ')}
              {selectedStoneIds.length > 4 ? ` +${selectedStoneIds.length - 4} more` : ''} — pick color:
            </>
          ) : (
            <span className="muted">
              Click any halo or side diamond in 3D to change its color (Shift+click for multiple)
            </span>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem' }}>
          {selectedStoneIds.length > 0 &&
            GEM_SWATCHES.map(sw => (
              <button
                key={sw.hex}
                type="button"
                title={sw.name}
                onClick={() => applyColorToSelected(sw.hex)}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  background: sw.hex,
                  border: '1.5px solid #888',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            ))}
          {selectedStoneIds.length > 0 && (
            <input
              type="color"
              aria-label="Custom color for selected diamonds"
              value={dna.stoneColorOverrides[selectedStoneIds[0]!] ?? '#f4fbff'}
              onChange={e => applyColorToSelected(e.target.value)}
              style={{ width: 26, height: 24, padding: 0, border: 'none', cursor: 'pointer' }}
            />
          )}
          {stoneIdCatalog.side.length > 0 && (
            <button
              type="button"
              className="secondary"
              style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
              onClick={() => setSelectedStoneIds(stoneIdCatalog.side)}
            >
              Select All Side ({stoneIdCatalog.side.length})
            </button>
          )}
          {stoneIdCatalog.halo.length > 0 && (
            <button
              type="button"
              className="secondary"
              style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
              onClick={() => setSelectedStoneIds(stoneIdCatalog.halo)}
            >
              Select All Halo ({stoneIdCatalog.halo.length})
            </button>
          )}
          {selectedStoneIds.length > 0 && (
            <button
              type="button"
              className="secondary"
              style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
              onClick={() => setSelectedStoneIds([])}
            >
              Clear
            </button>
          )}
          {Object.keys(dna.stoneColorOverrides).length > 0 && (
            <button
              type="button"
              className="secondary"
              style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
              onClick={() => setDna(p => ({ ...p, stoneColorOverrides: {} }))}
            >
              Reset Colors
            </button>
          )}
        </div>
      </div>

      {/* Main Parametric Controls */}
      <div className="panel" style={{ marginTop: '0.65rem', padding: '0.9rem' }}>
        <p className="eyebrow" style={{ marginBottom: '0.5rem' }}>
          1. CENTER DIAMOND + FULL MORPHING HEAD &amp; HALO RIM ({stats.centerWidthMm} × {stats.centerLengthMm} mm)
        </p>
        <div className="viewer-controls" style={{ padding: '0.35rem 0', borderTop: 0 }}>
          <label>
            Center Shape (Morphs Halo + Prongs)
            <select
              aria-label="Center diamond shape"
              value={dna.center.cut}
              onChange={e =>
                setDna(p => ({ ...p, center: { ...p.center, cut: e.target.value as CustomizableCut } }))
              }
            >
              {CUSTOMIZABLE_MAIN_CUTS.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            Center Width ({dna.center.widthMm.toFixed(1)} mm)
            <input
              type="range"
              min="4.5"
              max="9.5"
              step="0.1"
              value={dna.center.widthMm}
              onChange={e =>
                setDna(p => ({ ...p, center: { ...p.center, widthMm: +e.target.value } }))
              }
            />
          </label>
          <label>
            Head Setting
            <select
              aria-label="Center head setting"
              value={dna.center.settingStyle}
              onChange={e =>
                setDna(p => ({
                  ...p,
                  center: { ...p.center, settingStyle: e.target.value as 'prong' | 'bezel' },
                }))
              }
            >
              <option value="prong">Adaptive Prongs / V-Prong</option>
              <option value="bezel">Contoured Bezel</option>
            </select>
          </label>
          {dna.center.settingStyle === 'prong' && (
            <label>
              Prongs
              <select
                aria-label="Center prong count"
                value={dna.center.prongCount}
                onChange={e =>
                  setDna(p => ({ ...p, center: { ...p.center, prongCount: +e.target.value as 4 | 6 } }))
                }
              >
                <option value={4}>4-prong</option>
                <option value={6}>6-prong</option>
              </select>
            </label>
          )}
          <label>
            Center Gem Color
            <select
              aria-label="Center gemstone color"
              value={dna.center.color}
              onChange={e => setDna(p => ({ ...p, center: { ...p.center, color: e.target.value } }))}
            >
              {GEM_SWATCHES.map(sw => (
                <option key={sw.hex} value={sw.hex}>
                  {sw.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="eyebrow" style={{ margin: '0.75rem 0 0.4rem' }}>
          2. MORPHING HALO &amp; SIDE SMALLER DIAMONDS (SHAPE + AUTO-FITTED PRONGS)
        </p>
        <div className="viewer-controls" style={{ padding: '0.35rem 0', borderTop: 0 }}>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={dna.halo.enabled}
              onChange={e => setDna(p => ({ ...p, halo: { ...p.halo, enabled: e.target.checked } }))}
            />
            Contoured Halo ({stats.haloStones})
          </label>
          {dna.halo.enabled && (
            <>
              <label>
                Halo Stone Shape
                <select
                  aria-label="Halo stone shape"
                  value={dna.halo.stoneCut}
                  onChange={e =>
                    setDna(p => ({ ...p, halo: { ...p.halo, stoneCut: e.target.value as SideStoneCut } }))
                  }
                >
                  {SIDE_STONE_CUTS.map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Halo Size ({dna.halo.meleeMm.toFixed(2)} mm)
                <input
                  type="range"
                  min="1.0"
                  max="2.0"
                  step="0.05"
                  value={dna.halo.meleeMm}
                  onChange={e => setDna(p => ({ ...p, halo: { ...p.halo, meleeMm: +e.target.value } }))}
                />
              </label>
            </>
          )}
          <label className="checkbox">
            <input
              type="checkbox"
              checked={dna.sideStones.enabled}
              onChange={e =>
                setDna(p => ({ ...p, sideStones: { ...p.sideStones, enabled: e.target.checked } }))
              }
            />
            Side Pavé ({stats.sideStones})
          </label>
          {dna.sideStones.enabled && (
            <>
              <label>
                Side Layout
                <select
                  aria-label="Side stone layout"
                  value={dna.sideStones.mode ?? 'pave'}
                  onChange={e => {
                    const mode = e.target.value as 'pave' | 'three_stone';
                    setDna(p => ({
                      ...p,
                      sideStones: {
                        ...p.sideStones,
                        mode,
                        countPerSide: mode === 'three_stone' ? 1 : Math.max(4, p.sideStones.countPerSide),
                        stoneMm: mode === 'three_stone' ? Math.max(3.2, Number((p.center.widthMm * 0.56).toFixed(1))) : Math.min(2.1, p.sideStones.stoneMm),
                      },
                    }));
                    setExportResult(null);
                  }}
                >
                  <option value="pave">Shoulder Pavé Row</option>
                  <option value="three_stone">Three-Stone Flanking Baskets</option>
                </select>
              </label>
              <label>
                Side Cut
                <select
                  aria-label="Side diamond shape"
                  value={dna.sideStones.cut}
                  onChange={e => {
                    setDna(p => ({
                      ...p,
                      sideStones: { ...p.sideStones, cut: e.target.value as SideStoneCut },
                    }));
                    setExportResult(null);
                  }}
                >
                  {SIDE_STONE_CUTS.map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              {(dna.sideStones.mode ?? 'pave') === 'pave' && (
                <label>
                  Per Side ({dna.sideStones.countPerSide})
                  <input
                    type="range"
                    min="2"
                    max="14"
                    step="1"
                    value={dna.sideStones.countPerSide}
                    onChange={e => {
                      setDna(p => ({
                        ...p,
                        sideStones: { ...p.sideStones, countPerSide: +e.target.value },
                      }));
                      setExportResult(null);
                    }}
                  />
                </label>
              )}
              <label>
                Side Size ({dna.sideStones.stoneMm.toFixed(2)} mm)
                <input
                  type="range"
                  min={(dna.sideStones.mode ?? 'pave') === 'three_stone' ? '2.5' : '1.1'}
                  max={(dna.sideStones.mode ?? 'pave') === 'three_stone' ? '6.0' : '2.3'}
                  step={(dna.sideStones.mode ?? 'pave') === 'three_stone' ? '0.1' : '0.05'}
                  value={dna.sideStones.stoneMm}
                  onChange={e => {
                    setDna(p => ({
                      ...p,
                      sideStones: { ...p.sideStones, stoneMm: +e.target.value },
                    }));
                    setExportResult(null);
                  }}
                />
              </label>
            </>
          )}
        </div>

        <p className="eyebrow" style={{ margin: '0.75rem 0 0.4rem' }}>
          3. BAND PROFILE, TWO-TONE METALS &amp; EXACT MILLIMETER RING SIZE
        </p>
        <div className="viewer-controls" style={{ padding: '0.35rem 0', borderTop: 0 }}>
          <label>
            Ring Size
            <select
              aria-label="Parametric ring size"
              value={dna.ringSizeUs}
              onChange={e => {
                const sz = +e.target.value;
                setDna(p => ({ ...p, ringSizeUs: sz, innerDiameterMm: ringSizeToMm(sz) }));
                onRingSizeChange?.(sz);
              }}
            >
              {RING_SIZES.map(r => (
                <option key={r.us} value={r.us}>
                  US {r.us} ({r.innerDiameterMm} mm)
                </option>
              ))}
            </select>
          </label>
          <label>
            Shank Style
            <select
              aria-label="Shank style"
              value={dna.shank.style}
              onChange={e =>
                setDna(p => ({ ...p, shank: { ...p.shank, style: e.target.value as ParametricShankStyle } }))
              }
            >
              <option value="straight">Straight Classic</option>
              <option value="tapered">Tapered Shoulder</option>
              <option value="cathedral">Cathedral Arch</option>
              <option value="split">Split Shank (V-Arms)</option>
            </select>
          </label>
          <label>
            All Metal Preset
            <select
              aria-label="All metal preset"
              value={dna.metal.shankHex}
              onChange={e => setAllMetalHex(e.target.value)}
            >
              {METAL_SWATCHES.map(m => (
                <option key={m.hex} value={m.hex}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Halo / Head Metal (Two-Tone)
            <select
              aria-label="Halo and head metal"
              value={dna.metal.haloHex}
              onChange={e =>
                setDna(p => ({
                  ...p,
                  metal: { ...p.metal, haloHex: e.target.value, headHex: e.target.value },
                }))
              }
            >
              {METAL_SWATCHES.map(m => (
                <option key={m.hex} value={m.hex}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Backdrop
            <select
              aria-label="Studio backdrop"
              value={backdrop}
              onChange={e => setBackdrop(e.target.value as 'black' | 'white')}
            >
              <option value="black">Black Velvet</option>
              <option value="white">Studio White</option>
            </select>
          </label>
          <label>
            Polish ({roughness.toFixed(2)})
            <input
              type="range"
              min="0.04"
              max="0.35"
              step="0.02"
              value={roughness}
              onChange={e => setRoughness(+e.target.value)}
            />
          </label>
        </div>
      </div>

      <ManufacturingQaCard
        qa={qaEval.report}
        exporting={exportingCad}
        exportError={exportError}
        exportResult={exportResult}
        canExportServer={Boolean(session?.id)}
        onExportCad={async () => {
          if (!session?.id) return;
          setExportingCad(true);
          setExportError('');
          try {
            const response = await fetch(`/api/sessions/${session.id}/parametric-cad`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                kind: 'ring',
                dna,
                enforceSafeTolerances: true,
                targetMetal,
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
              stoneCount: data.cadReport?.stoneCount ?? stats.totalStones,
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
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const e = engineRef.current;
            if (e) {
              e.camera.position.set(16, 22, 24);
              e.controls.target.set(0, 3.5, 0);
              e.controls.update();
            }
          }}
        >
          Reset View
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const e = engineRef.current;
            if (e) {
              e.camera.position.set(0, 36, 0.5);
              e.controls.target.set(0, 8, 0);
              e.controls.update();
            }
          }}
        >
          Top-Down Halo View
        </button>
        <button type="button" className="primary" onClick={downloadGlb}>
          Download Parametric GLB (mm)
        </button>
        <button type="button" className="secondary" onClick={downloadMetalStl}>
          Download Metal STL (mm)
        </button>
        <button
          type="button"
          className="text-link"
          onClick={() =>
            saveBlob(
              new Blob([JSON.stringify(dna, null, 2)], { type: 'application/json' }),
              `ring-dna-${dna.center.cut}.json`,
            )
          }
        >
          Download Ring DNA JSON
        </button>
      </div>

      <p className="muted tiny" style={{ marginTop: '0.45rem' }}>
        Parametric Modular CAD Synthesis (true millimeter scale: US {dna.ringSizeUs} = {dna.innerDiameterMm} mm inner
        bore, {stats.totalStones} separated faceted gemstones). Changing center shape morphs the diamond, prongs/V-prongs,
        gallery basket, and halo metal rim together in real time.
      </p>
    </div>
  );
}
