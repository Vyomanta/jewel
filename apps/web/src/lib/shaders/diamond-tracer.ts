/**
 * Real-time analytic convex-hull GLSL diamond tracer.
 *
 * Adapted from Diamond Shader Lab (https://github.com/ehsanwwe/diamond-shader)
 * Copyright (c) 2026 Ehsan Moradi — MIT License.
 *
 * Extended with optional gemstone body tint (`uTint`) for colored gems
 * (amethyst, citrine, emerald, sapphire, ruby) and a procedural high-contrast
 * studio equirectangular environment texture so diamond fire works offline
 * with zero external asset latency.
 */
import * as THREE from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

export const MAX_PLANES = 96;

const environmentGLSL = `
uniform sampler2D uEnvironment;
vec3 environment(vec3 d) {
  d = normalize(d);
  vec2 uv = vec2(atan(d.z, d.x) / 6.28318530718 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
  return texture2D(uEnvironment, uv).rgb;
}`;

const hullTraceGLSL = `
uniform float uIor, uDispersion, uExposure, uContrast;
uniform vec3 uTint;
uniform int uPlaneCount;
uniform vec4 uPlanes[${MAX_PLANES}];
uniform mat3 uEnvRot;
${environmentGLSL}

vec3 grayEnv(vec3 d) {
  vec3 c = environment(uEnvRot * d);
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)));
}

bool intersectHull(vec3 ro, vec3 rd, out float tN, out vec3 nN, out float tF, out vec3 nF) {
  tN = -1e9; tF = 1e9; nN = vec3(0.0); nF = vec3(0.0);
  for (int i = 0; i < ${MAX_PLANES}; i++) {
    if (i >= uPlaneCount) break;
    vec4 pl = uPlanes[i];
    vec3 n = pl.xyz;
    float w = pl.w;
    float denom = dot(n, rd);
    float side = dot(n, ro) - w;
    if (abs(denom) < 1e-6) {
      if (side > 0.0) return false;
    } else {
      float t = -side / denom;
      if (denom < 0.0) { if (t > tN) { tN = t; nN = n; } }
      else             { if (t < tF) { tF = t; nF = n; } }
    }
  }
  return tF >= tN && tF > 0.0;
}

float schlick(vec3 ray, vec3 n, float ior) {
  float r0 = (1.0 - ior) / (1.0 + ior);
  r0 *= r0;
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
    vec3 o = pos + ray * 0.0015;
    if (!intersectHull(o, ray, eN, enN, eF, enF)) break;
    totalPath += max(eF, 0.0);
    vec3 exitPos = o + ray * eF;
    vec3 outN = enF;
    vec3 exitRay = refract(ray, -outN, ior);
    if (length(exitRay) > 0.001) {
      transmitted = grayEnv(exitRay);
      break;
    }
    ray = reflect(ray, outN);
    pos = exitPos;
    if (b == 4) transmitted = grayEnv(ray);
  }
  float f = schlick(rd, nN, ior);
  // Beer-Lambert depth absorption: longer internal bounce paths deepen gem saturation
  // while short shallow facets flash crisp bright highlights (realistic pink/ruby/sapphire fire).
  vec3 sigma = max(vec3(0.0), -log(max(uTint, vec3(0.04))));
  vec3 absorb = exp(-sigma * (0.45 + totalPath * 1.15));
  vec3 body = max(transmitted, vec3(0.24)) * mix(uTint, absorb, 0.72);
  return mix(body, reflected, f * 0.80);
}

vec3 traceDiamondHDR(vec3 ro, vec3 rd) {
  float spread = 0.036 * uDispersion;
  vec3 col;
  col.r = traceDiamond(ro, rd, uIor + spread * 0.25).r;
  col.g = traceDiamond(ro, rd, uIor + spread * 0.75).g;
  col.b = traceDiamond(ro, rd, uIor + spread).b;
  col = (col - 0.5) * uContrast + 0.5;
  return max(col * uExposure, vec3(0.0));
}`;

const stoneVertex = `
varying vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const stoneFragment = `
precision highp float;
uniform vec3 uLocalCam;
uniform float uHighlight;
varying vec3 vLocal;
${hullTraceGLSL}

void main() {
  vec3 rd = normalize(vLocal - uLocalCam);
  vec3 col = traceDiamondHDR(uLocalCam, rd);
  vec3 base = col / (1.0 + col);
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  vec3 glint = col * smoothstep(1.0, 3.6, l) * uHighlight;
  vec3 outCol = clamp(base + glint * 0.35, 0.0, 1.0);
  gl_FragColor = vec4(outCol, 1.0);
}`;

/**
 * Extract merged convex-hull facet planes from any faceted gemstone geometry.
 * Works across all cuts (round, oval, cushion, princess, emerald, radiant, pear, marquise, heart).
 */
export function extractHullPlanes(geometry: THREE.BufferGeometry): {
  data: Float32Array;
  count: number;
} {
  const pos = geometry.getAttribute('position');
  const points: THREE.Vector3[] = [];
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      points.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
    }
  }
  const data = new Float32Array(MAX_PLANES * 4);
  if (points.length < 4) return { data, count: 0 };

  const hull = new ConvexHull().setFromPoints(points);
  const planes: { n: THREE.Vector3; d: number }[] = [];
  for (const face of hull.faces) {
    const n = face.normal;
    const d = n.dot(face.edge.head().point);
    let merged = false;
    for (const p of planes) {
      if (p.n.dot(n) > 0.985 && Math.abs(p.d - d) < 0.025) {
        merged = true;
        break;
      }
    }
    if (!merged) planes.push({ n: n.clone(), d });
  }

  const count = Math.min(planes.length, MAX_PLANES);
  for (let i = 0; i < count; i++) {
    const p = planes[i]!;
    data[i * 4] = p.n.x;
    data[i * 4 + 1] = p.n.y;
    data[i * 4 + 2] = p.n.z;
    data[i * 4 + 3] = p.d;
  }
  return { data, count };
}

/**
 * High-contrast jewelry photography studio equirectangular environment texture.
 * Sharp transitions between bright studio softboxes and dark velvet cards
 * produce realistic scintillation and fire inside multi-bounce facets.
 */
export function createStudioDiamondEnvTexture(width = 256, height = 128): THREE.DataTexture {
  const pixels = new Float32Array(width * height * 4);
  const lights: { dir: THREE.Vector3; radius: number; intensity: number }[] = [
    { dir: new THREE.Vector3(0.0, 1.0, 0.0), radius: 0.42, intensity: 4.5 },     // overhead softbox
    { dir: new THREE.Vector3(0.75, 0.55, 0.45).normalize(), radius: 0.24, intensity: 6.0 }, // key light
    { dir: new THREE.Vector3(-0.7, 0.45, 0.55).normalize(), radius: 0.28, intensity: 3.8 }, // fill panel
    { dir: new THREE.Vector3(0.25, 0.35, -0.9).normalize(), radius: 0.2, intensity: 5.2 },  // rim glint
    { dir: new THREE.Vector3(-0.4, 0.8, -0.45).normalize(), radius: 0.16, intensity: 5.5 }, // crown sparkle
    { dir: new THREE.Vector3(0.9, -0.1, -0.35).normalize(), radius: 0.18, intensity: 2.8 }, // side bounce
    { dir: new THREE.Vector3(-0.85, -0.15, -0.45).normalize(), radius: 0.18, intensity: 2.5 },
  ];

  const dir = new THREE.Vector3();
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = (v - 0.5) * Math.PI; // -pi/2 .. pi/2
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = (u - 0.5) * Math.PI * 2;
      dir.set(cosPhi * Math.cos(theta), sinPhi, cosPhi * Math.sin(theta));

      // Bright white jewelry light-tent base with crisp dark studio contrast strips
      // (produces luminous sunny yellow / icy white diamonds with crisp dark-facet scintillation)
      let lum = sinPhi > 0 ? 0.62 + 0.35 * sinPhi : 0.38;
      const rib = Math.sin(theta * 5.0);
      if (rib > 0.72 && Math.abs(sinPhi) < 0.7) {
        lum += 1.6;
      } else if (rib < -0.78 && Math.abs(sinPhi) < 0.55) {
        lum *= 0.22; // crisp dark contrast cards for scintillation
      }
      for (const l of lights) {
        const dot = dir.dot(l.dir);
        const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
        if (angle < l.radius) {
          const edge = 1.0 - angle / l.radius;
          lum += l.intensity * Math.pow(edge, 0.45);
        }
      }

      const idx = (y * width + x) * 4;
      pixels[idx] = lum;
      pixels[idx + 1] = lum;
      pixels[idx + 2] = lum;
      pixels[idx + 3] = 1.0;
    }
  }

  const tex = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export type DiamondTracerOptions = {
  color?: string;
  ior?: number;
  dispersion?: number;
  exposure?: number;
  contrast?: number;
  highlight?: number;
};

/**
 * Create a per-cut convex-hull GLSL diamond tracer material and bind per-frame
 * camera/world-rotation updates onto the mesh.
 */
export function createDiamondTracerMaterial(
  geometry: THREE.BufferGeometry,
  envTexture: THREE.Texture,
  options: DiamondTracerOptions = {},
): THREE.ShaderMaterial {
  const hull = extractHullPlanes(geometry);
  const tintColor = new THREE.Color(options.color ?? '#ffffff');
  // Keep diamond tint luminous even for pastel/champagne hues
  const luminance = 0.299 * tintColor.r + 0.587 * tintColor.g + 0.114 * tintColor.b;
  if (luminance > 0.85) tintColor.setRGB(1, 1, 1);

  return new THREE.ShaderMaterial({
    vertexShader: stoneVertex,
    fragmentShader: stoneFragment,
    uniforms: {
      uEnvironment: { value: envTexture },
      uLocalCam: { value: new THREE.Vector3(0, 0, 5) },
      uEnvRot: { value: new THREE.Matrix3() },
      uIor: { value: options.ior ?? 2.42 },
      uDispersion: { value: options.dispersion ?? 0.72 },
      uExposure: { value: options.exposure ?? 1.55 },
      uContrast: { value: options.contrast ?? 1.15 },
      uHighlight: { value: options.highlight ?? 2.8 },
      uTint: { value: new THREE.Vector3(tintColor.r, tintColor.g, tintColor.b) },
      uPlaneCount: { value: hull.count },
      uPlanes: { value: hull.data },
    },
  });
}

const _invModel = new THREE.Matrix4();

/**
 * Bind `onBeforeRender` on a diamond mesh so its GLSL tracer always traces
 * rays in the stone's exact local coordinate space regardless of ring orbit/scale.
 */
export function bindDiamondTracerRenderHook(mesh: THREE.Mesh, material: THREE.ShaderMaterial): void {
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    const localCamUniform = material.uniforms.uLocalCam;
    const envRotUniform = material.uniforms.uEnvRot;
    if (!localCamUniform || !envRotUniform) return;

    material.uniformsNeedUpdate = true;
    _invModel.copy(mesh.matrixWorld).invert();
    (localCamUniform.value as THREE.Vector3).copy(camera.position).applyMatrix4(_invModel);

    const rot = envRotUniform.value as THREE.Matrix3;
    const m = rot.setFromMatrix4(mesh.matrixWorld).elements;
    for (let c = 0; c < 9; c += 3) {
      const len = Math.hypot(m[c]!, m[c + 1]!, m[c + 2]!) || 1;
      m[c] = m[c]! / len;
      m[c + 1] = m[c + 1]! / len;
      m[c + 2] = m[c + 2]! / len;
    }
  };
}
