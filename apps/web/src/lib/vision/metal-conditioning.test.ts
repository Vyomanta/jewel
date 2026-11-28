import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import type { Stone } from '../lab-schema';
import {
  buildMetalSeatConditioning,
  estimateMetalSeatColor,
  recommendedMaskInset,
  validateStoneMasks,
} from './metal-conditioning';

const sampleStone: Stone = {
  id: 'G001',
  label: 'Center stone',
  role: 'center',
  cut: 'round',
  box: [300, 300, 700, 700],
  contour: [[320, 320], [680, 320], [680, 680], [320, 680]],
  dimensionsMm: { length: null, width: null, depth: null },
  confidence: 0.9,
};

describe('Prong-safe metal-only conditioning', () => {
  it('chooses tighter insets for bezel/pavé and conservative inset for prongs', () => {
    expect(recommendedMaskInset('prong', sampleStone)).toBeGreaterThan(recommendedMaskInset('bezel', sampleStone));
    expect(recommendedMaskInset('pave', { ...sampleStone, role: 'pave' })).toBe(0.06);
  });

  it('flags oversized combined masks and misplaced contours', () => {
    const huge: Stone = { ...sampleStone, box: [50, 50, 950, 950], contour: [] };
    const report = validateStoneMasks([huge]);
    expect(report.valid).toBe(false);
    expect(report.issues.some(i => i.includes('Combined stone masks'))).toBe(true);
  });

  it('samples warm yellow-gold metal tone and fills the stone seat without punching alpha=0', async () => {
    // 200x200 yellow-gold square with white stone center
    const bg = await sharp({
      create: { width: 200, height: 200, channels: 4, background: { r: 210, g: 175, b: 95, alpha: 1 } },
    }).png().toBuffer();

    const color = await estimateMetalSeatColor(bg, 200, 200, [sampleStone]);
    expect(color.r).toBeGreaterThan(color.b);
    expect(color.r).toBeLessThan(130);

    const { png, validation } = await buildMetalSeatConditioning(bg, 200, 200, [sampleStone], 'prong');
    expect(validation.valid).toBe(true);

    const raw = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const centerIdx = (100 * 200 + 100) * 4;
    // Center pixel is opaque recessed metal seat (alpha=255), not a transparent hole (alpha=0)
    expect(raw.data[centerIdx + 3]).toBe(255);
    expect(raw.data[centerIdx]!).toBeLessThan(140);
  });
});
