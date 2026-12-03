import { z } from 'zod';
import { body, failure } from '@/lib/http';
import { assetUrl, getSession, hash, saveSession, writeSessionFile } from '@/lib/store';
import { exportParametricNurbsCadPackage } from '@/lib/parametric/nurbs-cad-exporter';
import type { ParametricJewelrySpec } from '@/lib/parametric/jewelry-expert';

export const runtime = 'nodejs';
export const maxDuration = 60;

const HexColor = z.string().regex(/^#[0-9a-f]{6}$/i);

const RingDnaSchema = z.object({
  provenance: z.literal('parametric_modular_from_vision').default('parametric_modular_from_vision'),
  ringSizeUs: z.number().min(3).max(15),
  innerDiameterMm: z.number().min(13).max(25),
  center: z.object({
    cut: z.enum(['round', 'oval', 'cushion', 'princess', 'emerald', 'radiant', 'pear', 'marquise', 'heart']),
    widthMm: z.number().min(2.5).max(15),
    settingStyle: z.enum(['prong', 'bezel']),
    prongCount: z.union([z.literal(4), z.literal(6)]),
    color: HexColor,
  }),
  halo: z.object({
    enabled: z.boolean(),
    stoneCut: z.enum(['round', 'princess', 'baguette', 'marquise', 'pear', 'oval']),
    stoneCount: z.number().int().min(6).max(40),
    meleeMm: z.number().min(0.8).max(3.5),
    color: HexColor,
  }),
  shank: z.object({
    style: z.enum(['straight', 'tapered', 'cathedral', 'split']),
    widthMm: z.number().min(1.0).max(10.0),
    thicknessMm: z.number().min(1.0).max(5.0),
  }),
  sideStones: z.object({
    enabled: z.boolean(),
    mode: z.enum(['pave', 'three_stone']).default('pave'),
    cut: z.enum(['round', 'princess', 'baguette', 'marquise', 'pear', 'oval']),
    countPerSide: z.number().int().min(0).max(20),
    stoneMm: z.number().min(0.8).max(7.0),
    color: HexColor,
  }),
  metal: z.object({
    shankHex: HexColor,
    headHex: HexColor,
    haloHex: HexColor,
  }),
  stoneColorOverrides: z.record(z.string(), HexColor).default({}),
});

const EarringDnaSchema = z.object({
  provenance: z.literal('parametric_modular_from_vision').default('parametric_modular_from_vision'),
  style: z.enum(['stud', 'halo_stud', 'hoop', 'huggie', 'drop']),
  backing: z.enum(['post_butterfly', 'screw_back', 'hinged_latch', 'leverback']),
  pairMode: z.enum(['pair', 'single']),
  center: z.object({
    cut: z.enum(['round', 'oval', 'cushion', 'princess', 'emerald', 'radiant', 'pear', 'marquise', 'heart']),
    widthMm: z.number().min(2.0).max(14.0),
    settingStyle: z.enum(['prong', 'bezel']),
    prongCount: z.union([z.literal(4), z.literal(6)]),
    color: HexColor,
  }),
  halo: z.object({
    enabled: z.boolean(),
    stoneCount: z.number().int().min(6).max(32),
    meleeMm: z.number().min(0.8).max(3.0),
    color: HexColor,
  }),
  hoop: z.object({
    outerDiameterMm: z.number().min(8).max(60),
    tubeWidthMm: z.number().min(1.0).max(8.0),
    wallThicknessMm: z.number().min(0.8).max(4.5),
    paveEnabled: z.boolean(),
    paveCount: z.number().int().min(0).max(28),
  }),
  drop: z.object({
    dropLengthMm: z.number().min(8).max(50),
    topStoneEnabled: z.boolean(),
    topWidthMm: z.number().min(1.5).max(8.0),
    articulatedBail: z.boolean(),
  }),
  post: z.object({
    diameterMm: z.number().min(0.6).max(1.5),
    lengthMm: z.number().min(8.0).max(14.0),
  }),
  metal: z.object({
    hex: HexColor,
    name: z.string().min(2).max(60),
  }),
});

const RepeatingDnaSchema = z.object({
  category: z.enum(['necklace', 'bracelet', 'bangle']),
  layout: z.enum(['collar_halo', 'tennis_line', 'bangle_halo']),
  unitCount: z.number().int().min(8).max(54),
  centerCut: z.enum(['round', 'oval', 'cushion', 'princess', 'emerald', 'radiant', 'pear', 'marquise', 'heart']),
  centerColorHex: HexColor,
  haloColorHex: HexColor,
  hasHalo: z.boolean(),
  haloStoneCount: z.number().int().min(0).max(24),
  graduated: z.boolean(),
  radiusXMm: z.number().min(20).max(110),
  radiusYMm: z.number().min(18).max(120),
  focalStoneWidthMm: z.number().min(2.0).max(14.0),
  metalColorHex: HexColor,
  metalName: z.string().min(2).max(60),
  prongCount: z.union([z.literal(4), z.literal(6)]),
  settingStyle: z.enum(['prong', 'bezel']),
});

const RequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ring'),
    dna: RingDnaSchema,
    enforceSafeTolerances: z.boolean().optional(),
    targetMetal: z.string().min(2).max(60).optional(),
  }),
  z.object({
    kind: z.literal('earring'),
    dna: EarringDnaSchema,
    enforceSafeTolerances: z.boolean().optional(),
    targetMetal: z.string().min(2).max(60).optional(),
  }),
  z.object({
    kind: z.literal('repeating'),
    dna: RepeatingDnaSchema,
    enforceSafeTolerances: z.boolean().optional(),
    targetMetal: z.string().min(2).max(60).optional(),
  }),
]);

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession((await ctx.params).id);
    const parsed = RequestSchema.parse(await body(request));

    const spec: ParametricJewelrySpec =
      parsed.kind === 'ring'
        ? { kind: 'ring', dna: parsed.dna }
        : parsed.kind === 'earring'
          ? { kind: 'earring', dna: parsed.dna }
          : { kind: 'repeating', dna: parsed.dna };

    const exported = await exportParametricNurbsCadPackage({
      spec,
      enforceSafeTolerances: parsed.enforceSafeTolerances ?? true,
      ...(parsed.targetMetal ? { targetMetal: parsed.targetMetal } : {}),
    });

    const rev = hash(Buffer.from(exported.master3dmBytes)).slice(0, 12);
    const zipName = `parametric-cad-${parsed.kind}-${rev}.zip`;
    const dmName = `parametric-master-${parsed.kind}-${rev}.3dm`;
    const stepName = `parametric-master-${parsed.kind}-${rev}.step`;
    const stlName = `parametric-metal-${parsed.kind}-${rev}.stl`;
    const specName = `parametric-spec-${parsed.kind}-${rev}.json`;

    await Promise.all([
      writeSessionFile(session.id, zipName, exported.zipBytes, 'application/zip'),
      writeSessionFile(session.id, dmName, exported.master3dmBytes, 'application/octet-stream'),
      writeSessionFile(session.id, stepName, exported.masterStepBytes, 'application/step'),
      writeSessionFile(session.id, stlName, exported.stlBytes, 'model/stl'),
      writeSessionFile(session.id, specName, JSON.stringify(exported.cadReport, null, 2), 'application/json'),
    ]);

    const zipUrl = assetUrl(session.id, zipName);
    const master3dmUrl = assetUrl(session.id, dmName);
    const masterStepUrl = assetUrl(session.id, stepName);
    const stlUrl = assetUrl(session.id, stlName);

    await saveSession({
      ...session,
      parametricCad: {
        kind: parsed.kind,
        updatedAt: new Date().toISOString(),
        zipUrl,
        master3dmUrl,
        masterStepUrl,
        stlUrl,
        brepCount: (exported.cadReport.roundTrip3dm as { brepCount?: number } | undefined)?.brepCount ?? 0,
        stoneCount: Number(exported.cadReport.stoneCount ?? 0),
        volumeMm3: Number(exported.cadReport.volumeMm3 ?? 0),
        qaPassed: exported.qaReport.passed,
        qaScore: exported.qaReport.score,
        autoAdjustments: exported.qaReport.autoAdjustments,
      },
    });

    return Response.json({
      zipUrl,
      master3dmUrl,
      masterStepUrl,
      stlUrl,
      qaReport: exported.qaReport,
      cadReport: exported.cadReport,
    });
  } catch (error) {
    return failure(error);
  }
}
