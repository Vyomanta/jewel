import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gemstoneTriangles } from '../assembly';
import { CUSTOMIZABLE_MAIN_CUTS } from '../reconstruction/adaptive-head';
import { createStudioDiamondEnvTexture, extractHullPlanes, MAX_PLANES } from './diamond-tracer';

describe('GLSL convex-hull diamond tracer', () => {
  it('extracts valid convex-hull facet planes for all 9 customizable cuts', () => {
    for (const cut of CUSTOMIZABLE_MAIN_CUTS) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(gemstoneTriangles(cut), 3));
      const { data, count } = extractHullPlanes(geo);
      expect(count).toBeGreaterThanOrEqual(8);
      expect(count).toBeLessThanOrEqual(MAX_PLANES);
      expect(data.length).toBe(MAX_PLANES * 4);
      // Verify first plane normal is unit-length
      const len = Math.hypot(data[0]!, data[1]!, data[2]!);
      expect(len).toBeCloseTo(1, 3);
      geo.dispose();
    }
  });

  it('generates a finite procedural HDR studio environment texture', () => {
    const tex = createStudioDiamondEnvTexture(64, 32);
    expect(tex.image.width).toBe(64);
    expect(tex.image.height).toBe(32);
    const pixels = tex.image.data as Float32Array;
    expect(pixels.length).toBe(64 * 32 * 4);
    let maxVal = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      expect(Number.isFinite(pixels[i])).toBe(true);
      if (pixels[i]! > maxVal) maxVal = pixels[i]!;
    }
    expect(maxVal).toBeGreaterThan(2.0); // HDR glints above 1.0 for diamond fire
    tex.dispose();
  });
});
