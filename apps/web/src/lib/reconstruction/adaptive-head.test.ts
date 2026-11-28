import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  buildAdaptiveHeadGroup,
  CUSTOMIZABLE_MAIN_CUTS,
  prongAnchorsForCut,
} from './adaptive-head';

describe('Customizable main diamond & adaptive prong/bezel head', () => {
  it('places protective V-prongs on pointed cuts (pear, marquise, heart)', () => {
    expect(prongAnchorsForCut('pear', 4).some(a => a.vProng)).toBe(true);
    expect(prongAnchorsForCut('marquise', 6).filter(a => a.vProng)).toHaveLength(2);
    expect(prongAnchorsForCut('heart', 4).some(a => a.vProng)).toBe(true);
  });

  it('builds finite, separate setting metal and gemstone meshes for all 9 cuts in prong and bezel styles', () => {
    for (const cut of CUSTOMIZABLE_MAIN_CUTS) {
      for (const settingStyle of ['prong', 'bezel'] as const) {
        const group = buildAdaptiveHeadGroup({
          cut,
          settingStyle,
          prongCount: 4,
          size: 0.24,
          stoneColor: '#f4fbff',
          metalColor: '#e2e4e8',
        });

        const setting = group.getObjectByName('Adaptive setting metal');
        const gem = group.getObjectByName(`Adaptive center gemstone (${cut})`);
        expect(setting).toBeDefined();
        expect(gem).toBeInstanceOf(THREE.Mesh);

        let meshCount = 0;
        group.traverse(obj => {
          if (obj instanceof THREE.Mesh) {
            meshCount++;
            const pos = obj.geometry.attributes.position;
            expect(pos.count).toBeGreaterThan(0);
            expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
            obj.geometry.dispose();
            (obj.material as THREE.Material).dispose();
          }
        });
        expect(meshCount).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
