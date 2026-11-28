import { describe, expect, it } from 'vitest';
import { evaluateAssemblyAuditScore } from './assembly-audit';

describe('Gate 4 post-assembly render audit', () => {
  it('passes when total score >= 8 and all core criteria >= 1', () => {
    const res = evaluateAssemblyAuditScore({
      overallSilhouetteMatch: 2,
      diamondPlacementAccuracy: 2,
      metalColorFidelity: 2,
      settingAndProngIntegrity: 2,
      visualRealismAndPolish: 1,
      defects: [],
      summary: 'Accurate halo ring assembly matching reference photo.',
    });
    expect(res).toEqual({ totalScore: 9, pass: true });
  });

  it('fails if diamond placement accuracy is 0 even when other scores are high', () => {
    const res = evaluateAssemblyAuditScore({
      overallSilhouetteMatch: 2,
      diamondPlacementAccuracy: 0,
      metalColorFidelity: 2,
      settingAndProngIntegrity: 2,
      visualRealismAndPolish: 2,
      defects: ['Center stone floating above prongs'],
      summary: 'Center diamond misaligned.',
    });
    expect(res).toEqual({ totalScore: 8, pass: false });
  });
});
