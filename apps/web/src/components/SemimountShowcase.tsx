'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { gemstoneTriangles } from '@/lib/assembly';
import { CUSTOMIZABLE_MAIN_CUTS, type CustomizableCut } from '@/lib/reconstruction/adaptive-head';
import type { Stone } from '@/lib/lab-schema';
import {
  bindDiamondTracerRenderHook,
  createDiamondTracerMaterial,
  createStudioDiamondEnvTexture,
} from '@/lib/shaders/diamond-tracer';

type ShowcaseStoneSpec = {
  id: string;
  label: string;
  cut: Stone['cut'];
  position: [number, number, number];
  /** Euler XYZ in degrees applied in 'ZYX' order (local Y aims tip, world Z tilts along shank). */
  rotationDeg: [number, number, number];
  width: number;
  length: number;
  depth: number;
  color: string;
};

/**
 * Measured directly from artifacts/semimount-trellis2/2026-11-22/threestone_semimount/metal.glb
 * after normalizing by maxExtent and rotating -28.92 deg around Z so the yellow-gold
 * 4-prong cushion basket stands upright at X=0, +Y.
 */
const METAL_UPRIGHT_ROT_Z_DEG = -28.92;

const DEFAULT_THREESTONE_GEMS: ShowcaseStoneSpec[] = [
  {
    id: 'G001',
    label: 'Center Canary Yellow Cushion',
    cut: 'cushion',
    position: [0.004, 0.456, -0.002],
    rotationDeg: [0, 0, 0],
    width: 0.228,
    length: 0.238,
    depth: 0.145,
    color: '#ffeb75',
  },
  {
    id: 'G002',
    label: 'Left White Trillion Shoulder',
    cut: 'trillion',
    position: [-0.172, 0.422, -0.002],
    rotationDeg: [0, 90, 28],
    width: 0.128,
    length: 0.118,
    depth: 0.072,
    color: '#ffffff',
  },
  {
    id: 'G003',
    label: 'Right White Trillion Shoulder',
    cut: 'trillion',
    position: [0.172, 0.422, -0.002],
    rotationDeg: [0, -90, -28],
    width: 0.128,
    length: 0.118,
    depth: 0.072,
    color: '#ffffff',
  },
  {
    id: 'G004',
    label: 'Inner-Band Yellow Secret Diamond',
    cut: 'round',
    position: [0.0, -0.408, -0.005],
    rotationDeg: [0, 0, 0],
    width: 0.044,
    length: 0.044,
    depth: 0.026,
    color: '#ffe866',
  },
];

const GEM_PRESETS: { label: string; hex: string }[] = [
  { label: 'Canary Yellow', hex: '#ffeb75' },
  { label: 'White Diamond', hex: '#ffffff' },
  { label: 'Pink Diamond', hex: '#ff9ec4' },
  { label: 'Emerald', hex: '#28a866' },
  { label: 'Sapphire', hex: '#2868d8' },
  { label: 'Ruby', hex: '#c81d45' },
];

export default function SemimountShowcase() {
  const mount = useRef<HTMLDivElement>(null);
  const engine = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    root: THREE.Group;
    metal: THREE.Group;
    diamonds: THREE.Group;
    diamondEnv: THREE.DataTexture;
    overrideMat: THREE.MeshStandardMaterial;
    key: THREE.DirectionalLight;
    fill: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
  } | null>(null);

  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [showDiamonds, setShowDiamonds] = useState(true);
  const [centerCut, setCenterCut] = useState<CustomizableCut>('cushion');
  const [centerColor, setCenterColor] = useState('#ffeb75');
  const [centerScale, setCenterScale] = useState(1.0);
  const [centerYOffset, setCenterYOffset] = useState(0);
  const [metalMode, setMetalMode] = useState<'Original Two-Tone PBR' | 'Platinum' | 'Yellow Gold' | 'Rose Gold'>('Original Two-Tone PBR');
  const [metalnessBoost, setMetalnessBoost] = useState(0.94);
  const [roughness, setRoughness] = useState(0.12);
  const [exposure, setExposure] = useState(1.15);
  const [lighting, setLighting] = useState<'Studio' | 'Dramatic' | 'Soft'>('Studio');
  const [backdrop, setBackdrop] = useState<'Studio White' | 'Dark Velvet'>('Studio White');

  useEffect(() => {
    const el = mount.current;
    if (!el) return;
    let cancelled = false;
    let frame = 0;
    setError('');
    setLoaded(false);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setError('WebGL is unavailable in this browser.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f4f3f0');
    const camera = new THREE.PerspectiveCamera(34, 1, 0.005, 50);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.35;
    controls.maxDistance = 6;

    const diamondEnv = createStudioDiamondEnvTexture(512, 256);
    const pmrem = new THREE.PMREMGenerator(renderer);
    // Use the same high-contrast jewelry light-tent HDR environment for crisp chrome/gold metal reflections
    const envTarget = pmrem.fromEquirectangular(diamondEnv);
    const envTex = envTarget.texture;
    scene.environment = envTex;
    const room = new RoomEnvironment();

    const key = new THREE.DirectionalLight(0xfffaf2, 3.2);
    key.position.set(2.5, 4.0, 3.5);
    const fill = new THREE.DirectionalLight(0xdce8ff, 1.6);
    fill.position.set(-3.5, 1.8, 2.0);
    const rim = new THREE.DirectionalLight(0xffffff, 2.0);
    rim.position.set(0.5, 2.5, -3.5);
    scene.add(key, fill, rim, new THREE.HemisphereLight(0xffffff, 0x2a2620, 0.9));

    const overrideMat = new THREE.MeshStandardMaterial({
      color: 0xe6e8ec,
      metalness: 0.95,
      roughness: 0.16,
      envMapIntensity: 1.7,
    });

    let loadedModel: THREE.Group | undefined;

    new GLTFLoader().load(
      '/api/showcase/threestone',
      gltf => {
        if (cancelled) {
          gltf.scene.traverse(o => {
            if (o instanceof THREE.Mesh) o.geometry.dispose();
          });
          return;
        }
        loadedModel = gltf.scene;
        loadedModel.traverse(o => {
          if (o instanceof THREE.Mesh) {
            o.userData.originalMaterial = o.material;
            if (o.material instanceof THREE.MeshStandardMaterial) {
              // Preserve the two-tone white-gold/yellow-gold albedo map while removing baked
              // matte roughness/metalness maps so polished studio metal reflections shine cleanly.
              o.material.metalnessMap = null;
              o.material.roughnessMap = null;
              o.material.metalness = 0.94;
              o.material.roughness = 0.12;
              o.material.envMapIntensity = 1.65;
              o.material.needsUpdate = true;
            }
          }
        });

        const bounds = new THREE.Box3().setFromObject(loadedModel);
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const extent = Math.max(size.x, size.y, size.z) || 1;
        loadedModel.position.sub(center);

        const normalized = new THREE.Group();
        normalized.add(loadedModel);
        normalized.scale.setScalar(1 / extent);
        normalized.rotation.z = THREE.MathUtils.degToRad(METAL_UPRIGHT_ROT_Z_DEG);

        const metalGroup = new THREE.Group();
        metalGroup.name = 'TRELLIS.2 Hollow Semi-Mount Metal';
        metalGroup.add(normalized);

        const diamondsGroup = new THREE.Group();
        diamondsGroup.name = 'GLSL Faceted Diamonds';

        const root = new THREE.Group();
        root.name = 'Three-Stone Hollow Semi-Mount + GLSL Diamonds';
        root.add(metalGroup, diamondsGroup);
        scene.add(root);

        camera.position.set(0.85, 0.72, 1.38);
        controls.target.set(0, 0.08, 0);
        controls.update();

        engine.current = {
          renderer,
          scene,
          root,
          metal: metalGroup,
          diamonds: diamondsGroup,
          diamondEnv,
          overrideMat,
          key,
          fill,
          rim,
          camera,
          controls,
        };
        setLoaded(true);
      },
      undefined,
      () => setError('Could not load /api/showcase/threestone.'),
    );

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    const tick = () => {
      if (cancelled) return;
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      engine.current?.diamonds.traverse(o => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
          if (o.userData.exportMaterial instanceof THREE.Material) o.userData.exportMaterial.dispose();
        }
      });
      engine.current = null;
      controls.dispose();
      loadedModel?.traverse(o => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      overrideMat.dispose();
      diamondEnv.dispose();
      envTex.dispose();
      room.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  // Sync metalness, roughness, lighting, and material preset
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.overrideMat.color.set(
      metalMode === 'Yellow Gold' ? '#dfb65c' : metalMode === 'Rose Gold' ? '#d49583' : '#e6e8ec',
    );
    e.overrideMat.metalness = metalnessBoost;
    e.overrideMat.roughness = roughness;

    e.metal.traverse(o => {
      if (o instanceof THREE.Mesh) {
        if (metalMode === 'Original Two-Tone PBR' && o.userData.originalMaterial) {
          o.material = o.userData.originalMaterial;
          if (o.material instanceof THREE.MeshStandardMaterial) {
            o.material.metalness = metalnessBoost;
            o.material.roughness = roughness;
            o.material.envMapIntensity = 1.75;
            o.material.needsUpdate = true;
          }
        } else {
          o.material = e.overrideMat;
        }
      }
    });

    e.scene.background = new THREE.Color(backdrop === 'Studio White' ? '#f4f3f0' : '#141417');
    e.renderer.toneMappingExposure = exposure;
    e.key.intensity = lighting === 'Dramatic' ? 4.8 : lighting === 'Soft' ? 1.9 : 3.2;
    e.fill.intensity = lighting === 'Dramatic' ? 0.5 : lighting === 'Soft' ? 2.6 : 1.6;
    e.rim.intensity = lighting === 'Dramatic' ? 3.2 : lighting === 'Soft' ? 1.2 : 2.0;
  }, [metalMode, metalnessBoost, roughness, exposure, lighting, backdrop, loaded]);

  // Build / update the 4 GLSL multi-bounce faceted diamonds seated in the open hollow baskets
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    for (const child of [...e.diamonds.children]) {
      e.diamonds.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
        if (child.userData.exportMaterial instanceof THREE.Material) child.userData.exportMaterial.dispose();
      }
    }

    e.diamonds.visible = showDiamonds;
    if (!showDiamonds) return;

    for (const spec of DEFAULT_THREESTONE_GEMS) {
      const isCenter = spec.id === 'G001';
      const cut = isCenter ? centerCut : spec.cut;
      const color = isCenter ? centerColor : spec.color;
      const w = isCenter ? spec.width * centerScale : spec.width;
      const l = isCenter ? spec.length * centerScale : spec.length;
      const d = isCenter ? spec.depth * centerScale : spec.depth;
      const pos: [number, number, number] = isCenter
        ? [spec.position[0], spec.position[1] + centerYOffset, spec.position[2]]
        : spec.position;

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(gemstoneTriangles(cut), 3));
      geo.scale(w, d, l);
      geo.computeVertexNormals();

      const exportMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(color),
        metalness: 0.02,
        roughness: 0.03,
        transmission: 0.85,
        ior: 2.417,
        thickness: d * 2.2,
        clearcoat: 1.0,
        envMapIntensity: 2.2,
      });

      const tracerMat = createDiamondTracerMaterial(geo, e.diamondEnv, {
        color,
        ior: 2.42,
        dispersion: 0.78,
        exposure: 1.55,
        contrast: 1.08,
        highlight: 2.6,
      });

      const mesh = new THREE.Mesh(geo, tracerMat);
      mesh.name = `${spec.id} — ${spec.label} (${cut})`;
      mesh.position.fromArray(pos);
      mesh.rotation.order = 'ZYX';
      mesh.rotation.set(
        THREE.MathUtils.degToRad(spec.rotationDeg[0]),
        THREE.MathUtils.degToRad(spec.rotationDeg[1]),
        THREE.MathUtils.degToRad(spec.rotationDeg[2]),
      );
      mesh.userData = {
        stoneId: spec.id,
        cut,
        placementBasis: 'measured_semimount_seat',
        physicalScaleKnown: false,
        exportMaterial: exportMat,
      };
      bindDiamondTracerRenderHook(mesh, tracerMat);
      e.diamonds.add(mesh);
    }
  }, [showDiamonds, centerCut, centerColor, centerScale, centerYOffset, loaded]);

  async function exportGlb() {
    const e = engine.current;
    if (!e) return;
    try {
      const clone = e.root.clone(true);
      clone.traverse(o => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.ShaderMaterial && o.userData.exportMaterial instanceof THREE.Material) {
          o.material = o.userData.exportMaterial;
        }
      });
      const glb = await new GLTFExporter().parseAsync(clone, { binary: true });
      if (glb instanceof ArrayBuffer) {
        const blob = new Blob([glb], { type: 'model/gltf-binary' });
        const link = document.createElement('a');
        const href = URL.createObjectURL(blob);
        link.href = href;
        link.download = `threestone-semimount-${centerCut}.glb`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
    } catch {
      setError('GLB export failed.');
    }
  }

  return (
    <section className="panel" style={{ marginBottom: '1.5rem', padding: '1.25rem' }}>
      <div className="section-title" style={{ marginBottom: '0.6rem' }}>
        <span className="step">3D</span>
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>PRELOADED SEMI-MOUNT + GLSL DIAMOND ASSEMBLY</p>
          <h2 style={{ margin: '0.15rem 0 0' }}>Two-Tone Three-Stone Hollow Semi-Mount</h2>
        </div>
        <span className="badge push-right">TRELLIS.2 1024_cascade PBR · Live GLSL Fire</span>
      </div>
      <p className="muted" style={{ marginTop: 0, marginBottom: '0.85rem' }}>
        Real hollow yellow-gold 4-prong cushion basket + open pear side baskets reconstructed on Colab L4, with 4 independent multi-bounce GLSL faceted diamonds seated directly inside the open prongs (vivid yellow cushion center, 2 white pear shoulders, and inner-band secret round diamond).
      </p>

      <div className="viewer-card">
        <div ref={mount} className="viewer-canvas" style={{ height: '480px' }} aria-label="Preloaded three-stone semi-mount 3D assembly" />
        {error && <p className="error">{error}</p>}

        <div className="viewer-controls" style={{ marginTop: '0.75rem' }}>
          <label className="checkbox" style={{ fontWeight: 600 }}>
            <input type="checkbox" checked={showDiamonds} onChange={e => setShowDiamonds(e.target.checked)} />
            Show 4 seated GLSL diamonds
          </label>
          <label>
            Center Cut
            <select aria-label="Showcase center cut" value={centerCut} onChange={e => setCenterCut(e.target.value as CustomizableCut)}>
              {CUSTOMIZABLE_MAIN_CUTS.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Center Gem
            <select aria-label="Showcase center gem color" value={centerColor} onChange={e => setCenterColor(e.target.value)}>
              {GEM_PRESETS.map(p => (
                <option key={p.hex} value={p.hex}>{p.label}</option>
              ))}
            </select>
          </label>
          <label>
            Metal Finish
            <select
              aria-label="Showcase metal finish"
              value={metalMode}
              onChange={e => setMetalMode(e.target.value as typeof metalMode)}
            >
              {(['Original Two-Tone PBR', 'Platinum', 'Yellow Gold', 'Rose Gold'] as const).map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Lighting
            <select aria-label="Showcase lighting" value={lighting} onChange={e => setLighting(e.target.value as typeof lighting)}>
              {(['Studio', 'Dramatic', 'Soft'] as const).map(l => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </label>
          <label>
            Backdrop
            <select aria-label="Showcase backdrop" value={backdrop} onChange={e => setBackdrop(e.target.value as typeof backdrop)}>
              {(['Studio White', 'Dark Velvet'] as const).map(b => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="viewer-controls" style={{ marginTop: '0.45rem' }}>
          <label>
            Metalness ({metalnessBoost.toFixed(2)})
            <input type="range" min="0.2" max="1" step="0.02" value={metalnessBoost} onChange={e => setMetalnessBoost(+e.target.value)} />
          </label>
          <label>
            Roughness ({roughness.toFixed(2)})
            <input type="range" min="0.05" max="0.6" step="0.02" value={roughness} onChange={e => setRoughness(+e.target.value)} />
          </label>
          <label>
            Exposure ({exposure.toFixed(2)})
            <input type="range" min="0.5" max="2.2" step="0.05" value={exposure} onChange={e => setExposure(+e.target.value)} />
          </label>
          <label>
            Center Scale ({centerScale.toFixed(2)}×)
            <input type="range" min="0.75" max="1.3" step="0.02" value={centerScale} onChange={e => setCenterScale(+e.target.value)} />
          </label>
          <label>
            Center Seat Y ({centerYOffset >= 0 ? '+' : ''}{centerYOffset.toFixed(3)})
            <input type="range" min="-0.06" max="0.06" step="0.004" value={centerYOffset} onChange={e => setCenterYOffset(+e.target.value)} />
          </label>
        </div>

        <div className="button-row" style={{ marginTop: '0.65rem' }}>
          <button
            className="secondary"
            disabled={!loaded}
            onClick={() => {
              const e = engine.current;
              if (e) {
                e.camera.position.set(0.85, 0.72, 1.38);
                e.controls.target.set(0, 0.08, 0);
                e.controls.update();
              }
            }}
          >
            Reset view
          </button>
          <button className="primary" disabled={!loaded} onClick={exportGlb}>
            Download assembled GLB
          </button>
          <a className="text-link" href="/api/showcase/threestone?download=1">
            Download empty metal semi-mount
          </a>
        </div>
        <p className="muted tiny" style={{ marginTop: '0.5rem' }}>
          Drag to orbit · scroll to zoom · right-drag to pan. Uncheck &ldquo;Show 4 seated GLSL diamonds&rdquo; to inspect the empty hollow prong baskets underneath. Physical scale and manufacturing approval remain unvalidated.
        </p>
      </div>
    </section>
  );
}
