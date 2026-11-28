import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { estimateRingFrame } from './ring-frame';
import {
  calibrateRingToMillimeters,
  estimateMetalWeights,
  mmToNearestUsSize,
  ringSizeToMm,
} from './ring-calibration';

describe('ring-calibration', () => {
  it('maps standard US ring sizes to exact millimeter inner diameters', () => {
    expect(ringSizeToMm(6)).toBe(16.51);
    expect(ringSizeToMm(7)).toBe(17.35);
    expect(ringSizeToMm(8)).toBe(18.19);
    expect(mmToNearestUsSize(17.35)).toBe(7);
  });

  it('calibrates a normalized torus ring mesh to exact US 7 inner diameter (17.35 mm)', () => {
    // Ring in XY plane: majorRadius = 0.45, tubeRadius = 0.05 -> inner radius = 0.40, inner diameter = 0.80
    const torus = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.05, 24, 64));
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.25, 0.15));
    crown.position.set(0, 0.55, 0);
    const group = new THREE.Group();
    group.add(torus, crown);

    const frame = estimateRingFrame(group);
    const cal = calibrateRingToMillimeters(group, frame, 17.35);

    expect(cal.calibrationSource).toBe('ring_size_target');
    expect(cal.ringSizeUs).toBe(7);
    expect(cal.measuredInnerDiameterUnits).toBeGreaterThan(0.76);
    expect(cal.measuredInnerDiameterUnits).toBeLessThan(0.84);
    expect(cal.mmPerUnit).toBeGreaterThan(20);
    expect(cal.mmPerUnit).toBeLessThan(23);
    expect(cal.estimatedDimensionsMm.widthX).toBeGreaterThan(18);
    expect(cal.estimatedDimensionsMm.widthX).toBeLessThan(25);
  });

  it('estimates realistic alloy casting weights from metal volume in mm^3', () => {
    const w = estimateMetalWeights(300); // 0.3 cm^3
    expect(w.gold14kGrams).toBeCloseTo(3.92, 1);
    expect(w.gold18kGrams).toBeCloseTo(4.67, 1);
    expect(w.platinum950Grams).toBeCloseTo(6.03, 1);
  });
});
