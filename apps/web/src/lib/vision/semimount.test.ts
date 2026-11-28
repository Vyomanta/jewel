import { describe, expect, it } from 'vitest';
import { buildSemimountPrompt } from './semimount';

describe('buildSemimountPrompt', () => {
  it('builds a strict hollow metal-only semi-mount prompt preserving prongs and camera angle', () => {
    const prompt = buildSemimountPrompt({
      category: 'ring',
      title: 'Three-stone cushion ring',
      summary: 'Two-tone three-stone ring',
      quality: { suitable: true, reasons: [] },
      ring: {
        bandWidthMm: 2.2,
        bandThicknessMm: 1.8,
        profile: 'court',
        shankStyle: 'cathedral',
        settingType: 'prong',
        prongCount: 4,
      },
      stones: [
        {
          id: 'G001',
          label: 'Center cushion',
          role: 'center',
          cut: 'cushion',
          box: [200, 350, 500, 650],
          contour: [],
          dimensionsMm: { length: 7, width: 6, depth: 4 },
          confidence: 0.96,
        },
      ],
      parts: [],
      warnings: [],
    }, 'Keep all 4 yellow-gold claw prongs crisp');

    expect(prompt.toLowerCase()).toContain('semi-mount');
    expect(prompt.toLowerCase()).not.toContain('unfinished');
    expect(prompt).toContain('cushion');
    expect(prompt).toContain('4 prongs');
    expect(prompt).toContain('cathedral');
    expect(prompt).toContain('Keep all 4 yellow-gold claw prongs crisp');
  });
});
