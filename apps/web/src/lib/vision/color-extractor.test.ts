import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { extractRingColorsFromImage } from './color-extractor';
import type { Analysis } from '../lab-schema';

describe('extractRingColorsFromImage', () => {
  it('extracts yellow gold metal and blue sapphire center stone accurately from pixels', async () => {
    // Build a synthetic 200x200 image: white bg, yellow-gold band, deep sapphire center box
    const svg = `<svg width="200" height="200" xmlns="http://www.w3.org/2000/svg">
      <rect width="200" height="200" fill="#ffffff"/>
      <circle cx="100" cy="115" r="55" fill="none" stroke="#d9b252" stroke-width="18"/>
      <rect x="75" y="30" width="50" height="50" fill="#1b4bb8"/>
    </svg>`;
    const buf = await sharp(Buffer.from(svg)).png().toBuffer();
    const analysis: Analysis = {
      category: 'ring',
      title: 'Sapphire gold ring',
      summary: 'Test ring',
      quality: { suitable: true, reasons: [] },
      ring: { bandWidthMm: 2.5, bandThicknessMm: 1.8, profile: 'court', settingType: 'prong', prongCount: 4 },
      stones: [
        {
          id: 'G001',
          label: 'Center stone',
          role: 'center',
          cut: 'cushion',
          box: [150, 375, 400, 625],
          contour: [],
          dimensionsMm: { length: 6, width: 6, depth: 4 },
          confidence: 0.95,
        },
      ],
      parts: [],
      warnings: [],
    };

    const colors = await extractRingColorsFromImage(buf, analysis);
    expect(colors.metalTone).toBe('yellow_gold');
    expect(colors.stoneColors.G001?.gemFamily).toBe('sapphire_blue');
  });
});
