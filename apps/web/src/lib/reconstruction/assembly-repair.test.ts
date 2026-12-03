import { describe, expect, it } from 'vitest';
import type { AssemblyAuditResult, AssemblyRepairDirectives } from '../vision/assembly-audit';
import {
  applyRepairDirectivesToPlacement,
  clampRepairDirectives,
  runGate4AutoRepairLoop,
} from './assembly-repair';
import { checkAssemblyQuality, type PlacedStone3D } from './stone-placement';

function makeStones(): PlacedStone3D[] {
  return [
    {
      id: 'G001',
      role: 'center',
      cut: 'round',
      position: [0, 1.0, 0],
      normal: [0, 1, 0],
      width: 0.4,
      length: 0.4,
      depth: 0.25,
      surfaceSnapped: true,
      color: '#f4fbff',
      placementBasis: 'observed',
    },
    {
      id: 'G002',
      role: 'halo',
      cut: 'round',
      position: [0.35, 0.95, 0],
      normal: [0, 1, 0],
      width: 0.1,
      length: 0.1,
      depth: 0.06,
      surfaceSnapped: true,
      color: '#f4fbff',
      placementBasis: 'observed',
    },
  ];
}

function makeDirectives(overrides: Partial<AssemblyRepairDirectives> = {}): AssemblyRepairDirectives {
  return {
    route: 'gate3_local_repair',
    centerScaleFactor: 1.0,
    centerDepthOffsetFactor: 0.0,
    centerShiftXFactor: 0.0,
    centerShiftZFactor: 0.0,
    centerColorHex: null,
    centerCutOverride: null,
    meleeScaleFactor: 1.0,
    meleeEmbedOffsetFactor: 0.0,
    meleeColorHex: null,
    metalColorHexOverride: null,
    refinedFluxPrompt: null,
    rationale: 'Adjust stone seating and alloy color to match original photo.',
    ...overrides,
  };
}

function makeAudit(
  score: number,
  directives: AssemblyRepairDirectives | null,
  defects: string[] = score >= 9 ? [] : ['Center stone sits slightly high.'],
): AssemblyAuditResult {
  const s = Math.max(0, Math.min(10, score));
  const each = Math.floor(s / 5);
  const rem = s - each * 5;
  const vals = [0, 1, 2, 3, 4].map(i => Math.min(2, each + (i < rem ? 1 : 0)));
  return {
    hallucinationDetected: false,
    overallSilhouetteMatch: vals[0]!,
    diamondPlacementAccuracy: vals[1]!,
    metalColorFidelity: vals[2]!,
    settingAndProngIntegrity: vals[3]!,
    visualRealismAndPolish: vals[4]!,
    defects,
    summary: `Scored ${s}/10 in unit test.`,
    repairDirectives: directives,
    totalScore: s,
    pass: s >= 8 && vals[1]! >= 1 && vals[2]! >= 1 && vals[3]! >= 1,
    reachedTarget: s >= 9,
    targetScore: 9,
    usage: { model: 'test-model', totalTokenCount: 100, durationMs: 10 },
  };
}

describe('Gate 4 closed-loop assembly repair', () => {
  it('clamps extreme AI repair directives to safe geometric bounds', () => {
    const clamped = clampRepairDirectives(
      makeDirectives({
        centerScaleFactor: 5.0,
        centerDepthOffsetFactor: -2.0,
        centerShiftXFactor: 1.5,
        centerColorHex: 'not-a-hex',
        metalColorHexOverride: '#E0A387',
      }),
    );
    expect(clamped.centerScaleFactor).toBe(1.35);
    expect(clamped.centerDepthOffsetFactor).toBe(-0.35);
    expect(clamped.centerShiftXFactor).toBe(0.25);
    expect(clamped.centerColorHex).toBeNull();
    expect(clamped.metalColorHexOverride).toBe('#e0a387');
  });

  it('applies bounded center & metal repairs immutably while preserving gate3Pass', () => {
    const initial = makeStones();
    const res = applyRepairDirectivesToPlacement(
      initial,
      '#e4e8ee',
      makeDirectives({
        centerScaleFactor: 1.1,
        centerDepthOffsetFactor: -0.2,
        centerColorHex: '#e64a8d',
        metalColorHexOverride: '#e0a387',
      }),
    );

    // Original array untouched
    expect(initial[0]!.width).toBeCloseTo(0.4, 5);
    expect(initial[0]!.color).toBe('#f4fbff');

    // Repaired stone updated accurately
    expect(res.placed[0]!.width).toBeCloseTo(0.44, 4);
    expect(res.placed[0]!.position[1]).toBeLessThan(1.0);
    expect(res.placed[0]!.color).toBe('#e64a8d');
    expect(res.metalHex).toBe('#e0a387');
    expect(res.quality.gate3Pass).toBe(true);
    expect(res.appliedChanges.length).toBeGreaterThanOrEqual(4);
  });

  it('loops until targetScore (9/10) is reached and stops early', async () => {
    const initial = makeStones();
    const audits = [
      makeAudit(6, makeDirectives({ centerDepthOffsetFactor: -0.15, metalColorHexOverride: '#e0a387' })),
      makeAudit(8, makeDirectives({ centerScaleFactor: 1.08 })),
      makeAudit(9, null),
    ];
    let callIdx = 0;

    const result = await runGate4AutoRepairLoop({
      initialPlaced: initial,
      initialQuality: checkAssemblyQuality(initial),
      initialMetalHex: '#e4e8ee',
      targetScore: 9,
      maxRounds: 3,
      renderAssembly: async (_placed, _metalHex, round) => Buffer.from(`render-${round}`),
      auditRender: async () => audits[callIdx++]!,
    });

    expect(result.reachedTarget).toBe(true);
    expect(result.bestScore).toBe(9);
    expect(result.bestRound).toBe(2);
    expect(result.roundsRun).toBe(2);
    expect(result.rolledBack).toBe(false);
    expect(result.bestMetalHex).toBe('#e0a387');
    expect(result.bestRenderBytes.toString()).toBe('render-2');
  });

  it('rolls back monotonically if a repair round degrades the score', async () => {
    const initial = makeStones();
    const audits = [
      makeAudit(7, makeDirectives({ centerScaleFactor: 1.15 })),
      makeAudit(5, makeDirectives({ centerScaleFactor: 0.90 })),
      makeAudit(6, makeDirectives({ centerDepthOffsetFactor: -0.10 })),
    ];
    let callIdx = 0;

    const result = await runGate4AutoRepairLoop({
      initialPlaced: initial,
      initialQuality: checkAssemblyQuality(initial),
      initialMetalHex: '#e4e8ee',
      targetScore: 9,
      maxRounds: 2,
      renderAssembly: async (_placed, _metalHex, round) => Buffer.from(`render-${round}`),
      auditRender: async () => audits[callIdx++]!,
    });

    expect(result.reachedTarget).toBe(false);
    expect(result.bestScore).toBe(7);
    expect(result.bestRound).toBe(0);
    expect(result.rolledBack).toBe(true);
    expect(result.bestRenderBytes.toString()).toBe('render-0');
    expect(result.bestPlaced[0]!.width).toBeCloseTo(0.4, 5);
  });

  it('stops cleanly and exposes escalation route when metal mesh needs Gate 1 retry', async () => {
    const initial = makeStones();
    const result = await runGate4AutoRepairLoop({
      initialPlaced: initial,
      initialQuality: checkAssemblyQuality(initial),
      initialMetalHex: '#e4e8ee',
      targetScore: 9,
      maxRounds: 3,
      renderAssembly: async () => Buffer.from('render-0'),
      auditRender: async () =>
        makeAudit(
          4,
          makeDirectives({
            route: 'gate1_semimount_retry',
            refinedFluxPrompt: 'Preserve all four upright rose gold prongs and open center basket.',
          }),
          ['Two center prongs are missing from the 3D metal mesh.'],
        ),
    });

    expect(result.roundsRun).toBe(0);
    expect(result.escalationRoute).toBe('gate1_semimount_retry');
    expect(result.refinedFluxPrompt).toContain('four upright rose gold prongs');
  });
});
