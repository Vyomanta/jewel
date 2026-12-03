import type {
  AssemblyAuditResult,
  AssemblyRepairDirectives,
  PriorRepairAttemptSummary,
} from '../vision/assembly-audit';
import {
  checkAssemblyQuality,
  resolveMeleeOverlaps,
  type AssemblyQualityReport,
  type PlacedStone3D,
  type SymmetryDecision,
} from './stone-placement';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return (min + max) / 2;
  return Math.max(min, Math.min(max, value));
}

function sanitizeHex(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const trimmed = hex.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

/**
 * Enforce strict geometric safety bounds on AI-suggested repair directives
 * so no LLM hallucination can explode, invert, or teleport gemstones.
 */
export function clampRepairDirectives(raw: AssemblyRepairDirectives): AssemblyRepairDirectives {
  return {
    route: raw.route,
    centerScaleFactor: clamp(raw.centerScaleFactor, 0.75, 1.35),
    centerDepthOffsetFactor: clamp(raw.centerDepthOffsetFactor, -0.35, 0.35),
    centerShiftXFactor: clamp(raw.centerShiftXFactor, -0.25, 0.25),
    centerShiftZFactor: clamp(raw.centerShiftZFactor, -0.25, 0.25),
    centerColorHex: sanitizeHex(raw.centerColorHex),
    centerCutOverride: raw.centerCutOverride ?? null,
    meleeScaleFactor: clamp(raw.meleeScaleFactor, 0.75, 1.30),
    meleeEmbedOffsetFactor: clamp(raw.meleeEmbedOffsetFactor, -0.30, 0.30),
    meleeColorHex: sanitizeHex(raw.meleeColorHex),
    metalColorHexOverride: sanitizeHex(raw.metalColorHexOverride),
    refinedFluxPrompt: raw.refinedFluxPrompt ? raw.refinedFluxPrompt.trim().slice(0, 1400) : null,
    rationale: raw.rationale.trim(),
  };
}

export type AppliedRepairResult = {
  placed: PlacedStone3D[];
  quality: AssemblyQualityReport;
  metalHex: string;
  appliedChanges: string[];
};

/**
 * Immutably apply bounded Gate 4 AI repair directives to a Gate 3 placed-stone layout,
 * then re-run melee overlap resolution and Gate 3 quality verification.
 */
export function applyRepairDirectivesToPlacement(
  placed: PlacedStone3D[],
  currentMetalHex: string,
  rawDirectives: AssemblyRepairDirectives,
  symmetryDecision?: SymmetryDecision,
  detectedCavityCount = 0,
  baselinePlaced?: PlacedStone3D[],
): AppliedRepairResult {
  const directives = clampRepairDirectives(rawDirectives);
  const nextPlaced: PlacedStone3D[] = placed.map(stone => ({
    ...stone,
    position: [...stone.position] as [number, number, number],
    normal: [...stone.normal] as [number, number, number],
  }));
  const baseById = new Map((baselinePlaced ?? placed).map(s => [s.id, s]));
  const appliedChanges: string[] = [];

  for (const stone of nextPlaced) {
    const nLen = Math.hypot(stone.normal[0], stone.normal[1], stone.normal[2]) || 1;
    const nx = stone.normal[0] / nLen;
    const ny = stone.normal[1] / nLen;
    const nz = stone.normal[2] / nLen;

    if (stone.role === 'center') {
      if (Math.abs(directives.centerScaleFactor - 1) >= 0.01) {
        const base = baseById.get(stone.id);
        const maxW = base ? base.width * 1.25 : stone.width * 1.25;
        const minW = base ? base.width * 0.80 : stone.width * 0.80;
        const targetW = clamp(stone.width * directives.centerScaleFactor, minW, maxW);
        const effectiveScale = stone.width > 1e-6 ? targetW / stone.width : 1;
        if (Math.abs(effectiveScale - 1) >= 0.01) {
          stone.width *= effectiveScale;
          stone.length *= effectiveScale;
          stone.depth *= effectiveScale;
          appliedChanges.push(`centerScale=${effectiveScale.toFixed(2)}x`);
        }
      }
      if (Math.abs(directives.centerDepthOffsetFactor) >= 0.01) {
        const shift = stone.depth * directives.centerDepthOffsetFactor;
        stone.position[0] += nx * shift;
        stone.position[1] += ny * shift;
        stone.position[2] += nz * shift;
        appliedChanges.push(`centerDepthShift=${(directives.centerDepthOffsetFactor * 100).toFixed(0)}%`);
      }
      if (Math.abs(directives.centerShiftXFactor) >= 0.01) {
        stone.position[0] += stone.width * directives.centerShiftXFactor;
        appliedChanges.push(`centerShiftX=${(directives.centerShiftXFactor * 100).toFixed(0)}%`);
      }
      if (Math.abs(directives.centerShiftZFactor) >= 0.01) {
        // For frontal jewelry (normal along ±Z), secondary in-plane axis is Y; for rings (normal along +Y), it is Z.
        if (Math.abs(nz) >= 0.7) {
          stone.position[1] += stone.length * directives.centerShiftZFactor;
        } else {
          stone.position[2] += stone.length * directives.centerShiftZFactor;
        }
        appliedChanges.push(`centerShiftZ=${(directives.centerShiftZFactor * 100).toFixed(0)}%`);
      }
      if (directives.centerColorHex && directives.centerColorHex !== stone.color.toLowerCase()) {
        stone.color = directives.centerColorHex;
        appliedChanges.push(`centerColor=${directives.centerColorHex}`);
      }
      if (directives.centerCutOverride && directives.centerCutOverride !== 'unknown' && directives.centerCutOverride !== stone.cut) {
        stone.cut = directives.centerCutOverride;
        appliedChanges.push(`centerCut=${directives.centerCutOverride}`);
      }
    } else if (stone.role === 'halo' || stone.role === 'pave' || stone.role === 'accent') {
      if (Math.abs(directives.meleeScaleFactor - 1) >= 0.01) {
        const base=baseById.get(stone.id)??stone;
        const target=clamp(stone.width*directives.meleeScaleFactor,base.width*.75,base.width*1.30);
        const effective=target/Math.max(stone.width,1e-8);
        stone.width *= effective;
        stone.length *= effective;
        stone.depth *= effective;
      }
      if (Math.abs(directives.meleeEmbedOffsetFactor) >= 0.01) {
        const shift = stone.depth * directives.meleeEmbedOffsetFactor;
        stone.position[0] += nx * shift;
        stone.position[1] += ny * shift;
        stone.position[2] += nz * shift;
      }
      if (directives.meleeColorHex) {
        stone.color = directives.meleeColorHex;
      }
    }
  }

  if (Math.abs(directives.meleeScaleFactor - 1) >= 0.01) {
    appliedChanges.push(`meleeScale=${directives.meleeScaleFactor.toFixed(2)}x`);
  }
  if (Math.abs(directives.meleeEmbedOffsetFactor) >= 0.01) {
    appliedChanges.push(`meleeEmbed=${(directives.meleeEmbedOffsetFactor * 100).toFixed(0)}%`);
  }
  if (directives.meleeColorHex) {
    appliedChanges.push(`meleeColor=${directives.meleeColorHex}`);
  }

  let nextMetalHex = currentMetalHex;
  if (directives.metalColorHexOverride && directives.metalColorHexOverride !== currentMetalHex.toLowerCase()) {
    nextMetalHex = directives.metalColorHexOverride;
    appliedChanges.push(`metalHex=${nextMetalHex}`);
  }

  resolveMeleeOverlaps(nextPlaced);
  const quality = checkAssemblyQuality(nextPlaced, symmetryDecision, detectedCavityCount);
  return {
    placed: nextPlaced,
    quality,
    metalHex: nextMetalHex,
    appliedChanges: Array.from(new Set(appliedChanges)),
  };
}

export type Gate4RepairRoundRecord = {
  round: number;
  score: number;
  pass: boolean;
  reachedTarget: boolean;
  metalHex: string;
  defects: string[];
  summary: string;
  route: AssemblyRepairDirectives['route'];
  appliedChanges: string[];
  rolledBack: boolean;
};

export type Gate4AutoRepairLoopResult = {
  targetScore: number;
  bestScore: number;
  bestRound: number;
  reachedTarget: boolean;
  roundsRun: number;
  rolledBack: boolean;
  escalationRoute: AssemblyRepairDirectives['route'];
  refinedFluxPrompt: string | null;
  bestPlaced: PlacedStone3D[];
  bestQuality: AssemblyQualityReport;
  bestMetalHex: string;
  bestAudit: AssemblyAuditResult;
  bestRenderBytes: Buffer;
  history: Gate4RepairRoundRecord[];
};

/**
 * Closed-Loop Gate 4 Auto-Repair Orchestrator:
 * Renders -> Audits -> Applies bounded Gate 3 repairs -> Re-renders -> Re-audits
 * up to `maxRounds` (default 3) until `totalScore >= targetScore` (default 9/10).
 * Guarantees monotonic best-checkpoint rollback if any repair round degrades the score.
 */
export async function runGate4AutoRepairLoop(params: {
  initialPlaced: PlacedStone3D[];
  initialQuality: AssemblyQualityReport;
  initialMetalHex: string;
  symmetryDecision?: SymmetryDecision;
  detectedCavityCount?: number;
  targetScore?: number;
  maxRounds?: number;
  renderAssembly: (placed: PlacedStone3D[], metalHex: string, round: number) => Promise<Buffer>;
  auditRender: (
    renderBytes: Buffer,
    options: { targetScore: number; priorAttempts: PriorRepairAttemptSummary[]; currentMetalHex: string; gate3Pass: boolean },
  ) => Promise<AssemblyAuditResult>;
}): Promise<Gate4AutoRepairLoopResult> {
  const targetScore = Math.max(8, Math.min(10, params.targetScore ?? 9));
  const maxRounds = Math.max(0, Math.min(5, params.maxRounds ?? 3));

  let currentPlaced = params.initialPlaced;
  let currentQuality = params.initialQuality;
  let currentMetalHex = params.initialMetalHex;

  const history: Gate4RepairRoundRecord[] = [];
  const priorAttempts: PriorRepairAttemptSummary[] = [];

  // Round 0: Baseline render + Gate 4 Vision Audit
  let currentRender = await params.renderAssembly(currentPlaced, currentMetalHex, 0);
  let currentAudit = await params.auditRender(currentRender, {
    targetScore,
    priorAttempts,
    currentMetalHex,
    gate3Pass: currentQuality.gate3Pass,
  });

  let bestScore = currentAudit.totalScore;
  let bestRound = 0;
  let bestPlaced = currentPlaced;
  let bestQuality = currentQuality;
  let bestMetalHex = currentMetalHex;
  let bestAudit = currentAudit;
  let bestRenderBytes = currentRender;
  let rolledBack = false;
  let escalationRoute: AssemblyRepairDirectives['route'] = currentAudit.repairDirectives?.route ?? 'none';
  let refinedFluxPrompt: string | null = currentAudit.repairDirectives?.refinedFluxPrompt ?? null;

  history.push({
    round: 0,
    score: currentAudit.totalScore,
    pass: currentAudit.pass,
    reachedTarget: currentAudit.reachedTarget,
    metalHex: currentMetalHex,
    defects: currentAudit.defects,
    summary: currentAudit.summary,
    route: escalationRoute,
    appliedChanges: [],
    rolledBack: false,
  });

  // Closed-loop auto-repair rounds
  for (let round = 1; round <= maxRounds; round++) {
    if (currentAudit.reachedTarget || currentAudit.totalScore >= targetScore) {
      escalationRoute = 'none';
      break;
    }

    const directives = currentAudit.repairDirectives;
    if (!directives || directives.route !== 'gate3_local_repair') {
      escalationRoute = directives?.route ?? 'none';
      refinedFluxPrompt = directives?.refinedFluxPrompt ?? null;
      break;
    }

    const repaired = applyRepairDirectivesToPlacement(
      currentPlaced,
      currentMetalHex,
      directives,
      params.symmetryDecision,
      params.detectedCavityCount ?? 0,
      params.initialPlaced,
    );

    if (repaired.appliedChanges.length === 0) {
      // AI suggested no concrete parameter changes; stop to avoid wasting calls.
      escalationRoute = 'none';
      break;
    }

    priorAttempts.push({
      round: round - 1,
      score: currentAudit.totalScore,
      defects: currentAudit.defects,
      appliedChanges: repaired.appliedChanges,
    });

    const nextRender = await params.renderAssembly(repaired.placed, repaired.metalHex, round);
    const nextAudit = await params.auditRender(nextRender, {
      targetScore,
      priorAttempts,
      currentMetalHex: repaired.metalHex,
      gate3Pass: repaired.quality.gate3Pass,
    });

    const didDrop = nextAudit.totalScore < bestScore;
    if (nextAudit.totalScore > bestScore || (nextAudit.totalScore === bestScore && nextAudit.defects.length < bestAudit.defects.length)) {
      bestScore = nextAudit.totalScore;
      bestRound = round;
      bestPlaced = repaired.placed;
      bestQuality = repaired.quality;
      bestMetalHex = repaired.metalHex;
      bestAudit = nextAudit;
      bestRenderBytes = nextRender;
      currentPlaced = repaired.placed;
      currentQuality = repaired.quality;
      currentMetalHex = repaired.metalHex;
      currentRender = nextRender;
      currentAudit = nextAudit;
      escalationRoute = nextAudit.repairDirectives?.route ?? 'none';
      refinedFluxPrompt = nextAudit.repairDirectives?.refinedFluxPrompt ?? null;
    } else if (didDrop) {
      // Monotonic rollback: revert active state to best checkpoint so output never degrades.
      rolledBack = true;
      currentPlaced = bestPlaced;
      currentQuality = bestQuality;
      currentMetalHex = bestMetalHex;
      currentRender = bestRenderBytes;
      currentAudit = bestAudit;
      escalationRoute = nextAudit.repairDirectives?.route ?? bestAudit.repairDirectives?.route ?? 'none';
      refinedFluxPrompt = nextAudit.repairDirectives?.refinedFluxPrompt ?? bestAudit.repairDirectives?.refinedFluxPrompt ?? null;
    } else {
      currentPlaced = repaired.placed;
      currentQuality = repaired.quality;
      currentMetalHex = repaired.metalHex;
      currentRender = nextRender;
      currentAudit = nextAudit;
      escalationRoute = nextAudit.repairDirectives?.route ?? 'none';
      refinedFluxPrompt = nextAudit.repairDirectives?.refinedFluxPrompt ?? null;
    }

    history.push({
      round,
      score: nextAudit.totalScore,
      pass: nextAudit.pass,
      reachedTarget: nextAudit.reachedTarget,
      metalHex: repaired.metalHex,
      defects: nextAudit.defects,
      summary: nextAudit.summary,
      route: nextAudit.repairDirectives?.route ?? 'none',
      appliedChanges: repaired.appliedChanges,
      rolledBack: didDrop,
    });

    if (bestAudit.reachedTarget || bestScore >= targetScore) {
      escalationRoute = 'none';
      break;
    }
  }

  return {
    targetScore,
    bestScore,
    bestRound,
    reachedTarget: bestScore >= targetScore && bestAudit.pass,
    roundsRun: history.length - 1,
    rolledBack,
    escalationRoute,
    refinedFluxPrompt,
    bestPlaced,
    bestQuality,
    bestMetalHex,
    bestAudit,
    bestRenderBytes,
    history,
  };
}
