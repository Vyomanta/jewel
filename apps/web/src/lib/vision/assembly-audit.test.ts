import { describe, expect, it } from 'vitest';
import { evaluateAssemblyAuditScore } from './assembly-audit';

describe('Gate 4 post-assembly render audit', () => {
  it('passes and reaches target when total score >= 9 and all core criteria >= 1', () => {
    const res = evaluateAssemblyAuditScore({
      hallucinationDetected: false,
      overallSilhouetteMatch: 2,
      diamondPlacementAccuracy: 2,
      metalColorFidelity: 2,
      settingAndProngIntegrity: 2,
      visualRealismAndPolish: 1,
      defects: [],
      summary: 'Accurate halo ring assembly matching reference photo.',
      repairDirectives: null,
    });
    expect(res).toEqual({ totalScore: 9, pass: true, reachedTarget: true });
  });

  it('passes baseline (>= 8) but flags reachedTarget=false when score is 8 and target is 9', () => {
    const res = evaluateAssemblyAuditScore({
      hallucinationDetected: false,
      overallSilhouetteMatch: 2,
      diamondPlacementAccuracy: 1,
      metalColorFidelity: 2,
      settingAndProngIntegrity: 2,
      visualRealismAndPolish: 1,
      defects: ['Center stone sits slightly high.'],
      summary: 'Good overall match with minor center seating adjustment needed.',
      repairDirectives: null,
    });
    expect(res).toEqual({ totalScore: 8, pass: true, reachedTarget: false });
  });

  it('fails if hallucinationDetected is true even at high score', () => {
    const res = evaluateAssemblyAuditScore({
      hallucinationDetected: true,
      overallSilhouetteMatch: 2,
      diamondPlacementAccuracy: 2,
      metalColorFidelity: 2,
      settingAndProngIntegrity: 2,
      visualRealismAndPolish: 2,
      defects: ['Extra invented halo added'],
      summary: 'Hallucinated geometry.',
      repairDirectives: null,
    });
    expect(res).toEqual({ totalScore: 7, pass: false, reachedTarget: false });
  });

  it('fails if diamond placement accuracy is 0 even when other scores are high', () => {
    const res = evaluateAssemblyAuditScore({
      hallucinationDetected: false,
      overallSilhouetteMatch: 2,
      diamondPlacementAccuracy: 0,
      metalColorFidelity: 2,
      settingAndProngIntegrity: 2,
      visualRealismAndPolish: 2,
      defects: ['Center stone floating above prongs'],
      summary: 'Center diamond misaligned.',
      repairDirectives: null,
    });
    expect(res).toEqual({ totalScore: 8, pass: false, reachedTarget: false });
  });
});
