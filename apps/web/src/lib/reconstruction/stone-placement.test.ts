import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { estimateRingFrame } from './ring-frame';
import { checkAssemblyQuality, placeStonesOnRingMesh } from './stone-placement';
import { buildMarketplaceSpec } from '../marketplace/spec';
import type { Analysis } from '../lab-schema';

function makeSyntheticRingMesh(): THREE.Group {
  const group = new THREE.Group();
  // Ring torus lying in the XY plane (hole axis = +Z)
  const band = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.14, 16, 48));
  group.add(band);
  // Head/crown mount protruding along +Y
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.32, 16));
  head.position.set(0, 1.15, 0);
  group.add(head);
  return group;
}

const sampleAnalysis: Analysis = {
  category: 'ring',
  title: 'Three-stone cathedral ring',
  summary: 'Yellow cushion center with two white pear side stones and pavé shoulders',
  quality: { suitable: true, reasons: [] },
  photoContext: { ringBox: [150, 150, 850, 850], onHand: false, hasWatermark: false, clutteredBackground: false },
  ring: { bandWidthMm: null, bandThicknessMm: null, profile: 'domed', shankStyle: 'cathedral', settingType: 'mixed', prongCount: 4 },
  stones: [
    { id: 'G001', label: 'Yellow cushion center', role: 'center', cut: 'cushion', box: [250, 400, 450, 600], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.95 },
    { id: 'G002', label: 'Left pear shoulder', role: 'shoulder', cut: 'pear', box: [320, 280, 430, 390], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
    { id: 'G003', label: 'Right pear shoulder', role: 'shoulder', cut: 'pear', box: [320, 610, 430, 720], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
  ],
  parts: [],
  warnings: [],
};

describe('Gate 3: Canonical ring frame, surface-snapped placement & marketplace spec', () => {
  it('recovers hole axis and crown axis accurately on a rotated ring mesh', () => {
    const ring = makeSyntheticRingMesh();
    ring.rotation.set(0.45, -0.6, 0.3);
    ring.updateMatrixWorld(true);

    const frame = estimateRingFrame(ring);
    const expectedHole = new THREE.Vector3(0, 0, 1).applyEuler(ring.rotation).normalize();
    const expectedCrown = new THREE.Vector3(0, 1, 0).applyEuler(ring.rotation).normalize();

    expect(Math.abs(frame.holeAxis.dot(expectedHole))).toBeGreaterThan(0.95);
    expect(frame.crownAxis.dot(expectedCrown)).toBeGreaterThan(0.92);
  });

  it('snaps center and shoulder stones onto the actual 3D ring surface without overlaps', () => {
    const ring = makeSyntheticRingMesh();
    const frame = estimateRingFrame(ring);
    const { placed, quality } = placeStonesOnRingMesh(ring, frame, sampleAnalysis);

    expect(placed).toHaveLength(3);
    expect(quality.surfaceSnappedCount).toBe(3);
    expect(quality.overlapPairs).toEqual([]);
    expect(quality.manufacturingReady).toBe(false);
    // Center yellow stone gets warm yellow color hint
    expect(placed[0]!.color).toBe('#ffe478');

    const spec = buildMarketplaceSpec({
      analysis: sampleAnalysis,
      placed,
      quality,
      assets: {
        originalImage: 'reference.png',
        metalGlb: 'metal.glb',
        assembledGlb: 'assembled.glb',
        preview4View: 'assembled-4view.png',
      },
    });
    expect(spec.schemaVersion).toBe('1.0.0');
    expect(spec.quality.visualAssetReady).toBe(true);
    expect(spec.quality.manufacturingReady).toBe(false);
    expect(spec.gemstones).toHaveLength(3);
  });

  it('flags overlapping stones in checkAssemblyQuality', () => {
    const report = checkAssemblyQuality([
      { id: 'G001', role: 'center', cut: 'round', position: [0, 1, 0], normal: [0, 1, 0], width: 0.4, length: 0.4, depth: 0.25, surfaceSnapped: true, color: '#f4fbff', placementBasis: 'observed' },
      { id: 'G002', role: 'shoulder', cut: 'round', position: [0.05, 1, 0], normal: [0, 1, 0], width: 0.3, length: 0.3, depth: 0.2, surfaceSnapped: true, color: '#f4fbff', placementBasis: 'observed' },
    ]);
    expect(report.overlapPairs).toEqual([['G001', 'G002']]);
  });

  it('mirrors occluded right pavé shoulder in 3D when all 3 symmetry gates pass', () => {
    const ring = makeSyntheticRingMesh();
    const frame = estimateRingFrame(ring);
    const occludedSymmetric: Analysis = {
      ...sampleAnalysis,
      symmetry: {
        isBilaterallySymmetric: true,
        confidence: 0.92,
        occludedSide: 'right',
        reason: '3/4 angle hides matching right pavé shoulder',
      },
      stones: [
        sampleAnalysis.stones[0]!,
        { id: 'G002', label: 'Left pavé 1', role: 'pave', cut: 'round', box: [420, 260, 460, 300], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
        { id: 'G003', label: 'Left pavé 2', role: 'pave', cut: 'round', box: [480, 220, 520, 260], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
      ],
    };

    const { placed, quality } = placeStonesOnRingMesh(ring, frame, occludedSymmetric);
    expect(quality.symmetryDecision.shouldMirror).toBe(true);
    expect(quality.symmetryDecision.meshSymmetryScore).toBeGreaterThanOrEqual(0.7);
    expect(quality.mirroredCount).toBe(2);
    expect(placed.filter(s => s.placementBasis === 'inferred_3d_mirror')).toHaveLength(2);
  });

  it('blocks 3D mirroring on asymmetric bypass rings and fully-visible plain-opposite rings', () => {
    const ring = makeSyntheticRingMesh();
    const frame = estimateRingFrame(ring);

    const bypassRing: Analysis = {
      ...sampleAnalysis,
      ring: { ...sampleAnalysis.ring, shankStyle: 'bypass' },
      symmetry: { isBilaterallySymmetric: true, confidence: 0.9, occludedSide: 'right', reason: 'test' },
      stones: [
        sampleAnalysis.stones[0]!,
        { id: 'G002', label: 'Left pavé 1', role: 'pave', cut: 'round', box: [420, 260, 460, 300], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
      ],
    };
    const bypassRes = placeStonesOnRingMesh(ring, frame, bypassRing);
    expect(bypassRes.quality.symmetryDecision.shouldMirror).toBe(false);
    expect(bypassRes.quality.mirroredCount).toBe(0);

    const visiblePlainOpposite: Analysis = {
      ...sampleAnalysis,
      symmetry: { isBilaterallySymmetric: true, confidence: 0.9, occludedSide: 'none', reason: 'Both sides clearly visible; right side is plain metal' },
      stones: bypassRing.stones,
    };
    const plainRes = placeStonesOnRingMesh(ring, frame, visiblePlainOpposite);
    expect(plainRes.quality.symmetryDecision.shouldMirror).toBe(false);
    expect(plainRes.quality.mirroredCount).toBe(0);
  });

  it('enforces Gate 3 pass criteria (zero overlaps and zero floating stones)', () => {
    const clean = checkAssemblyQuality([
      { id: 'G001', role: 'center', cut: 'round', position: [0, 1, 0], normal: [0, 1, 0], width: 0.3, length: 0.3, depth: 0.2, surfaceSnapped: true, color: '#f4fbff', placementBasis: 'observed' },
      { id: 'G002', role: 'halo', cut: 'round', position: [0.4, 1, 0], normal: [0, 1, 0], width: 0.12, length: 0.12, depth: 0.08, surfaceSnapped: true, color: '#f4fbff', placementBasis: 'observed' },
    ], undefined, 12);
    expect(clean.gate3Pass).toBe(true);
    expect(clean.detectedCavityCount).toBe(12);

    const floating = checkAssemblyQuality([
      { id: 'G001', role: 'center', cut: 'round', position: [0, 1, 0], normal: [0, 1, 0], width: 0.3, length: 0.3, depth: 0.2, surfaceSnapped: false, color: '#f4fbff', placementBasis: 'observed' },
    ]);
    expect(floating.gate3Pass).toBe(false);
    expect(floating.floatingStoneIds).toEqual(['G001']);
  });

  it('keeps flat-lay ring crowns upright (raw +Y -> canonical -Z) and places tiara cluster accents with outward yaw', () => {
    const flatRing = new THREE.Group();
    // Ring lying flat in the XZ plane (hole along raw Y) with crown protruding toward +X and tiara tip toward raw +Y
    const band = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.14, 16, 48));
    band.rotation.x = Math.PI / 2;
    flatRing.add(band);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.24, 0.22, 16));
    head.rotation.z = -Math.PI / 2;
    head.position.set(1.12, 0, 0);
    flatRing.add(head);
    const tiara = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.36));
    tiara.position.set(1.15, 0.22, 0);
    flatRing.add(tiara);
    flatRing.updateMatrixWorld(true);

    const rawFrame = estimateRingFrame(flatRing);
    expect(rawFrame.holeAxis.y).toBeLessThan(0);

    const canonical = new THREE.Group();
    canonical.add(flatRing);
    canonical.applyMatrix4(rawFrame.toCanonical);
    canonical.updateMatrixWorld(true);

    // Tiara tip (which was at raw +Y = +0.22) must map to canonical -Z (top of screen), never inverted (+Z)
    const tiaraWorld = new THREE.Vector3(1.15, 0.22, 0).applyMatrix4(rawFrame.toCanonical);
    expect(tiaraWorld.z).toBeLessThan(-0.1);

    const clusterAnalysis: Analysis = {
      ...sampleAnalysis,
      title: 'Rose Gold Cluster Ring with Salt and Pepper Diamonds',
      summary: 'Large center salt-and-pepper diamond with crown tiara accent pear and rounds above it',
      stones: [
        { id: 'G001', label: 'Center Salt and Pepper Diamond', role: 'center', cut: 'oval', box: [435, 400, 635, 595], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.95 },
        { id: 'G002', label: 'Top Pear Diamond', role: 'accent', cut: 'pear', box: [305, 455, 420, 535], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.92 },
        { id: 'G003', label: 'Upper Left Round', role: 'accent', cut: 'round', box: [375, 400, 445, 465], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
        { id: 'G004', label: 'Upper Right Round', role: 'accent', cut: 'round', box: [375, 520, 445, 585], contour: [], dimensionsMm: { length: null, width: null, depth: null }, confidence: 0.9 },
      ],
    };

    const canonFrame = estimateRingFrame(canonical);
    const { placed } = placeStonesOnRingMesh(canonical, canonFrame, clusterAnalysis);
    expect(placed.length).toBe(4);
    const center = placed.find(s => s.id === 'G001')!;
    const topPear = placed.find(s => s.id === 'G002')!;
    expect(topPear.position[2]).toBeLessThan(center.position[2]);
    expect(Math.abs(topPear.yawRad ?? 0)).toBeGreaterThan(2.5); // pointed tip aimed toward -Z (~pi)
    expect(center.color).toBe('#7d8796');
  });
});
