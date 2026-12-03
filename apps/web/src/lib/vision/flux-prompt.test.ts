import { describe, expect, it } from 'vitest';
import {
  buildVisionToFluxInstruction,
  composeFluxPromptFromSpec,
  FLUX_CLUSTER_MODEL,
  FLUX_FAST_MODEL,
  FluxSemimountSpecSchema,
  sanitizeFluxPrompt,
  selectOptimalFluxModel,
} from './flux-prompt';
import { evaluateSemimountScore } from './flux-verify';
import { buildSemimountPrompt } from './semimount';

describe('Vision-to-FLUX.2 semi-mount prompt generator', () => {
  it('sanitizes unfinished casting wording that turns gold into silver', () => {
    const cleaned = sanitizeFluxPrompt(
      'Edit into an unfinished jeweler casting mount made of raw casting metal with unfinished edges.',
    );
    expect(cleaned.toLowerCase()).not.toContain('unfinished');
    expect(cleaned.toLowerCase()).not.toContain('raw casting');
    expect(cleaned).toContain('empty polished jewelry semi-mount');
  });

  it('composes a two-tone positive FLUX.2 prompt preserving exact alloy colors and head shape', () => {
    const spec = FluxSemimountSpecSchema.parse({
      settingArchitecture: 'corner_prong_halo',
      primaryMetalColor: 'polished white gold',
      secondaryMetalColor: 'polished 18k rose gold',
      innerBandMetalColor: 'polished white gold',
      metalFinish: 'milgrain_vintage',
      headShape: 'circular rose gold milgrain halo head',
      prongAndBezelDetails: 'four rose gold claw prongs and the beaded milgrain halo rim',
      shankAndShoulderDetails: 'split-shank white gold V-arms with delicate pavé rails',
      stonesToRemoveSummary: 'the round center diamond, all circular halo melee diamonds, and the split-shank shoulder diamonds',
      emptySeatsDescription: 'a clean hollow round center opening inside the four rose gold prongs, precise empty drilled rose gold seats around the halo rim, and delicate empty drilled seats along the white gold split shoulders',
      cameraAndLighting: 'elevated 3/4 front view with soft even studio lighting',
      fluxEditPrompt:
        'Edit this photograph of the two-tone white gold and rose gold ring into a clean empty polished semi-mount setting on a bright pure white studio background.',
    });

    const composed = composeFluxPromptFromSpec(spec);
    expect(composed).toContain('two-tone polished white gold and polished 18k rose gold');
    expect(composed).toContain('circular rose gold milgrain halo head');
    expect(composed).toContain('split-shank white gold V-arms');
    expect(composed.toLowerCase()).not.toContain('unfinished');
  });

  it('includes half-bezel vs prong distinction and drilled seat guidance in the Vision instruction', () => {
    const instruction = buildVisionToFluxInstruction(undefined, 'Keep the four corner prongs crisp');
    expect(instruction).toContain('METAL COLOR & PER-ZONE ACCURACY');
    expect(instruction).toContain('half_bezel_two_wall');
    expect(instruction).toContain('precise, empty drilled');
    expect(instruction).toContain('Keep the four corner prongs crisp');
  });

  it('keeps fallback buildSemimountPrompt positive and free of unfinished casting traps', () => {
    const fallback = buildSemimountPrompt(undefined, 'Preserve rose gold tone');
    expect(fallback.toLowerCase()).not.toContain('unfinished');
    expect(fallback.toLowerCase()).not.toContain('never');
    expect(fallback).toContain('Preserve rose gold tone');
  });

  it('scores semi-mount verification strictly (requires >=8/10 and 100% diamonds removed)', () => {
    const passRes = evaluateSemimountScore({
      hallucinationDetected: false,
      diamondsRemoved: 2,
      metalColorMatch: 2,
      headAndProngFidelity: 2,
      shankAndHoleIntact: 2,
      backgroundClean: 2,
      defects: [],
      refinedFluxPrompt: null,
    });
    expect(passRes).toEqual({ totalScore: 10, pass: true });

    const failDiamonds = evaluateSemimountScore({
      hallucinationDetected: false,
      diamondsRemoved: 1,
      metalColorMatch: 2,
      headAndProngFidelity: 2,
      shankAndHoleIntact: 2,
      backgroundClean: 2,
      defects: ['Leftover center diamond reflection'],
      refinedFluxPrompt: 'Remove the center diamond cleanly.',
    });
    expect(failDiamonds).toEqual({ totalScore: 9, pass: false });
  });

  it('routes cluster_floral designs to FLUX.2-klein-base-4B and standard rings to FLUX.2-klein-4B', () => {
    expect(selectOptimalFluxModel({ settingArchitecture: 'cluster_floral' })).toBe(FLUX_CLUSTER_MODEL);
    expect(selectOptimalFluxModel({ settingArchitecture: 'corner_prong_halo' })).toBe(FLUX_FAST_MODEL);
    expect(selectOptimalFluxModel(null)).toBe(FLUX_FAST_MODEL);
  });
});
