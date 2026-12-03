import { z } from 'zod';
import type { GateRecord, PipelineGates } from './pipeline';

const coordinate = z.number().min(0).max(1000);
export const BoxSchema = z.tuple([coordinate, coordinate, coordinate, coordinate]);
const point = z.tuple([coordinate, coordinate]);
const dimension = z.number().positive().max(300).nullable();

export const StoneCutSchema = z.enum([
  'round', 'princess', 'emerald', 'oval', 'cushion', 'pear', 'radiant',
  'marquise', 'asscher', 'heart', 'baguette', 'trillion', 'kite', 'shield',
  'hexagon', 'cabochon', 'pearl', 'rose_cut', 'polki', 'inlay', 'unknown',
]);

export const SettingTypeSchema = z.enum([
  'prong', 'bezel', 'half_bezel', 'channel', 'pave', 'flush', 'bar',
  'cluster', 'tension', 'invisible', 'mixed', 'none', 'unknown',
]);

export const ShankStyleSchema = z.enum([
  'plain', 'split', 'cathedral', 'bypass', 'twisted', 'signet',
  'eternity', 'open', 'filigree', 'multi_band', 'other', 'unknown',
]);

export const JewelryCategorySchema = z.enum([
  'ring', 'earring', 'pendant', 'necklace', 'bracelet', 'bangle', 'brooch', 'cufflink', 'other',
]);
export type JewelryCategory = z.infer<typeof JewelryCategorySchema>;

export const JewelrySubTypeSchema = z.enum([
  'solitaire', 'halo', 'three_stone', 'eternity', 'band', 'signet', 'cocktail', 'bridal',
  'stud', 'hoop', 'huggie', 'drop', 'chandelier', 'ear_cuff',
  'solitaire_pendant', 'halo_pendant', 'locket', 'cross_or_motif',
  'tennis', 'station', 'collar_or_choker', 'chain_necklace', 'bib',
  'cuff', 'hinged_bangle', 'link_bracelet', 'charm_bracelet',
  'floral_brooch', 'bar_pin', 'cufflink_pair', 'other', 'unknown',
]);

export const JewelryMetaSchema = z.object({
  subType: JewelrySubTypeSchema.optional(),
  primaryViewPlane: z.enum(['ring_hoop', 'frontal', 'wrist_hoop', 'linear_chain']).optional(),
  hasPairedItem: z.boolean().optional(),
  chainPresent: z.boolean().optional(),
  bailType: z.string().max(80).nullable().optional(),
  earringBacking: z.string().max(80).nullable().optional(),
  claspType: z.string().max(80).nullable().optional(),
});

export const StoneZoneSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().max(120),
  zoneType: z.enum([
    'halo', 'pave_row', 'channel', 'cluster', 'eternity', 'hidden_halo',
    'bail', 'drop', 'link_row', 'hoop_arc', 'tennis_line', 'other',
  ]),
  box: BoxSchema,
  estimatedCount: z.number().int().min(0).max(300),
  confidence: z.number().min(0).max(1),
});

export const PatternSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().max(120),
  type: z.enum(['radial', 'bilateral_mirror', 'halo_ring', 'linear_row', 'eternity_arc']),
  motifBox: BoxSchema,
  repeatCount: z.number().int().min(2).max(64),
  stonesPerMotif: z.number().int().min(1).max(60),
  center: point.nullable(),
  confidence: z.number().min(0).max(1),
});

export const StoneSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().max(120),
  role: z.enum(['center', 'halo', 'shoulder', 'pave', 'accent']),
  cut: StoneCutSchema,
  box: BoxSchema,
  contour: z.array(point).max(40),
  dimensionsMm: z.object({ length: dimension, width: dimension, depth: dimension }),
  confidence: z.number().min(0).max(1),
  source: z.enum(['pass1', 'pass2_crop', 'pattern_replicated', 'manual']).optional(),
});

export const PhotoContextSchema = z.object({
  ringBox: BoxSchema.nullable(),
  itemBoxes: z.array(BoxSchema).max(4).optional(),
  onHand: z.boolean(),
  hasWatermark: z.boolean(),
  clutteredBackground: z.boolean(),
});

export const SymmetrySchema = z.object({
  isBilaterallySymmetric: z.boolean(),
  confidence: z.number().min(0).max(1),
  occludedSide: z.enum(['left', 'right', 'back', 'none']),
  reason: z.string().max(240),
});

export const AnalysisSchema = z.object({
  category: JewelryCategorySchema,
  jewelry: JewelryMetaSchema.optional(),
  title: z.string().max(160),
  summary: z.string().max(1000),
  quality: z.object({ suitable: z.boolean(), reasons: z.array(z.string().max(300)).max(12) }),
  photoContext: PhotoContextSchema.optional(),
  symmetry: SymmetrySchema.optional(),
  ring: z.object({
    bandWidthMm: dimension,
    bandThicknessMm: dimension,
    profile: z.string().max(120),
    shankStyle: ShankStyleSchema.optional(),
    settingType: SettingTypeSchema,
    prongCount: z.number().int().min(0).max(24),
  }),
  stoneZones: z.array(StoneZoneSchema).max(20).optional(),
  patterns: z.array(PatternSchema).max(10).optional(),
  stones: z.array(StoneSchema).max(300),
  parts: z.array(z.object({
    id: z.string().min(1).max(40),
    label: z.string().max(120),
    type: z.enum([
      'shank', 'shoulder', 'head', 'gallery', 'prong', 'rail', 'seat', 'decorative', 'curve',
      'bail', 'clasp', 'link', 'post', 'hook', 'hinge', 'chain', 'frame', 'pin', 'other',
    ]),
    box: BoxSchema,
    curve: z.array(point).max(40),
    confidence: z.number().min(0).max(1),
    note: z.string().max(300),
  })).max(80),
  warnings: z.array(z.string().max(400)).max(25),
}).superRefine((a, ctx) => {
  const items = [...a.stones, ...a.parts, ...(a.stoneZones ?? [])];
  if (new Set(items.map(s => s.id)).size !== items.length) {
    ctx.addIssue({ code: 'custom', message: 'Duplicate component IDs' });
  }
  for (const item of items) {
    if (item.box[0] >= item.box[2] || item.box[1] >= item.box[3]) {
      ctx.addIssue({ code: 'custom', message: `Invalid box: ${item.id}` });
    }
  }
});

export type Analysis = z.infer<typeof AnalysisSchema>;
export type Stone = Analysis['stones'][number];
export type StoneZone = z.infer<typeof StoneZoneSchema>;
export type Pattern = z.infer<typeof PatternSchema>;
export type Box = z.infer<typeof BoxSchema>;
export type Mode = 'single' | 'stochastic' | 'multidiffusion';
export type ProxyMount = { id: string; cut: Stone['cut']; width: number; length: number; x: number; z: number };
export type ProxyParams = {
  innerDiameter: number; bandWidth: number; bandThickness: number;
  stoneDiameter: number; setting: string; prongs: number;
  mounts?: ProxyMount[] | undefined; omittedStoneIds?: string[] | undefined;
};
export type Job = {
  gates?: PipelineGates;
  assemblyEditRevision?: string;
  verifiedAssemblyHash?: string;
  recoveryCount?: number;
  semimountRecoveryCount?: number;
  residualRepair?: {
    status:'checking'|'passed'|'failed'|'inconclusive'; run:string; sourceHash:string;
    startedAt:string; message:string; proofUrl?:string; reportUrl?:string; editedRegions?:number; sourceAttempt?:number;
  };
  semimountGeneration?: {attempt: number; prompt: string};
  manualSemimountApproval?: {
    approvedAt: string;
    sourceAttempt: number;
    originalScore: number | null;
    inputHash: string;
    proofUrl?: string;
  };
  resumeSemimountAttempt?: number;
  id: string; sessionId: string; analysisRevision: string;
  category?: Analysis['category'];
  subType?: string;
  primaryCropBox?: Box | null;
  enableMeshGate?: boolean;
  autoDispatch?: boolean;
  useSemimount?: boolean;
  semimountInputHash?: string;
  generateOpenSourceSemimount?: boolean;
  semimountOnly?: boolean;
  semimountPrompt?: string;
  fluxModelId?: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'; mode: Mode; createdAt: string;
  startedAt?: string; finishedAt?: string; leaseId?: string; stage?: string; error?: string;
  maskInset: number; stones: Stone[]; modelUrl?: string; report?: Record<string, unknown>;
  cadPackageUrl?: string; cadReport?: Record<string, unknown>;
};
export type LabSession = {
  analysisGate?: GateRecord | undefined;
  id: string; createdAt: string; imageUrl: string; originalUrl: string;
  width: number; height: number; sha256: string; referenceDiameter: number | null;
  ringSizeUs?: number | null; targetDimensionMm?: number | null; targetMetal?: string | null;
  analysis?: Analysis; analysisRevision?: string; analysisModel?: string;
  semimountUrl?: string; semimountModel?: string; semimountRevision?: string; semimountHint?: string;
  semimountSelectedAt?: string;
  fluxSemimountPrompt?: string; fluxSemimountPromptModel?: string;
  diagrams?: { name: string; url: string; detail: string }[];
  views?: { name: string; url: string }[]; proxyRevision?: string; proxyParams?: ProxyParams;
  proxyUrl?: string; wireframeUrl?: string; analysisStartedAt?: string; analysisStatus?: 'processing' | 'failed' | 'completed'; analysisError?: string;
  analysisRetryable?: boolean;
  parametricCad?: {
    kind: 'ring' | 'earring' | 'repeating';
    updatedAt: string;
    zipUrl: string;
    master3dmUrl: string;
    masterStepUrl: string;
    stlUrl: string;
    brepCount: number;
    stoneCount: number;
    volumeMm3?: number;
    qaPassed: boolean;
    qaScore: number;
    autoAdjustments: string[];
  };
};
export const SessionId = z.string().uuid();

/** Conservative fallback annotation when the vision model cannot trace a contour. */
export function stonePolygon(stone: Stone, inset = 0): [number, number][] {
  let points = stone.contour;
  if (points.length < 3) {
    const [y0, x0, y1, x1] = stone.box;
    points = Array.from({ length: 20 }, (_, i) => {
      const t = i * Math.PI / 10;
      return [(x0 + x1) / 2 + (x1 - x0) / 2 * Math.cos(t), (y0 + y1) / 2 + (y1 - y0) / 2 * Math.sin(t)] as [number, number];
    });
  }
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  return points.map(([x, y]) => [cx + (x - cx) * (1 - inset), cy + (y - cy) * (1 - inset)]);
}

export function proxyParams(session: LabSession): ProxyParams {
  const a = session.analysis;
  const center = a?.stones.find(s => s.role === 'center') ?? a?.stones[0];
  const diameter = center?.dimensionsMm.width ?? 6;
  const shape = (s: Stone) => ({
    id: s.id, cut: s.cut,
    width: s.dimensionsMm.width ?? diameter * (s.box[3] - s.box[1]) / Math.max(1, (center?.box[3] ?? 1000) - (center?.box[1] ?? 0)),
    length: 0, x: 0, z: 0,
  });
  const mounts: ProxyMount[] = center ? [shape(center)] : [];
  const shoulders = a?.stones.filter(s => s.role === 'shoulder' && s.id !== center?.id).slice(0, 2) ?? [];
  shoulders.forEach((s, i) => {
    const m = shape(s);
    m.width = Math.max(.5, Math.min(diameter, m.width));
    m.x = (i === 0 ? -1 : 1) * (diameter / 2 + m.width / 2 + .4);
    m.z = -.7;
    mounts.push(m);
  });
  for (const mount of mounts) {
    const s = a!.stones.find(x => x.id === mount.id)!;
    mount.length = s.dimensionsMm.length ?? mount.width * Math.max(.5, Math.min(2, (s.box[2] - s.box[0]) * session.height / Math.max(1, (s.box[3] - s.box[1]) * session.width)));
  }
  return {
    innerDiameter: session.referenceDiameter ?? 18,
    bandWidth: a?.ring.bandWidthMm ?? 2.5,
    bandThickness: a?.ring.bandThicknessMm ?? 1.8,
    stoneDiameter: center?.dimensionsMm.width ?? 6,
    setting: a?.ring.settingType ?? 'prong',
    prongs: a?.ring.prongCount === 6 ? 6 : 4,
    mounts,
    omittedStoneIds: a?.stones.filter(s => !mounts.some(m => m.id === s.id)).map(s => s.id) ?? [],
  };
}
