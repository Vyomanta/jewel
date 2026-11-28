import assert from 'node:assert/strict';
import { test } from 'vitest';
import { validateSolitaireDimensions, type SolitaireParameters } from '../src/index';

const measured: SolitaireParameters = {
  units: 'mm', innerDiameterMm: 17, bandWidthMm: 2, bandThicknessMm: 1.8,
  stoneDiameterMm: 6.5, stoneHeightMm: 4, settingHeightMm: 5,
  prongCount: 4, prongDiameterMm: 0.8, scaleSource: 'user_measurement',
};
test('measured solitaire dimensions cross the CAD boundary', () => {
  assert.doesNotThrow(() => validateSolitaireDimensions(measured));
});
test('invalid measurements cannot cross the CAD boundary', () => {
  for (const value of [0, -1, NaN, Infinity]) {
    assert.throws(() => validateSolitaireDimensions({ ...measured, innerDiameterMm: value }));
  }
});
test('unmeasured scale is rejected even for otherwise valid dimensions', () => {
  assert.throws(() => validateSolitaireDimensions({ ...measured, scaleSource: 'inferred' } as unknown as SolitaireParameters));
});
