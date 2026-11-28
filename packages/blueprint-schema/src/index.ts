import { z } from 'zod';

const id = z.string().min(1);
const finite = z.number().finite();
const positive = finite.positive();
export const Vec3Schema = z.tuple([finite, finite, finite]);
export const ConfidenceSchema = z.strictObject({
  score: finite.min(0).max(1).nullable(),
  source: z.enum(['observed', 'estimated', 'inferred', 'manual']),
  sourceImageIds: z.array(id),
  needsReview: z.boolean(),
});
export const DimensionSchema = z.strictObject({
  value: positive.nullable(),
  basis: z.enum(['measured', 'estimated', 'inferred', 'manual', 'unknown']),
  evidence: ConfidenceSchema,
});
export const GemstoneSchema = z.strictObject({
  id,
  role: z.enum(['center', 'halo', 'shoulder', 'pave', 'accent']),
  cut: z.string().min(1),
  dimensionsMm: z.strictObject({ length: DimensionSchema, width: DimensionSchema, depth: DimensionSchema }),
  // Null retains a detected stone when 3D placement cannot yet be resolved.
  positionMm: Vec3Schema.nullable(),
  rotationDeg: Vec3Schema.nullable(),
  settingType: z.string().min(1),
  seatRequired: z.boolean(),
  confidence: ConfidenceSchema,
});
export const JewelryBlueprintSchema = z.strictObject({
  schemaVersion: z.literal('0.1.0'),
  sessionId: id,
  revision: z.number().int().nonnegative(),
  category: z.literal('ring'),
  units: z.literal('mm'),
  coordinateSystem: z.strictObject({
    origin: z.literal('ring_hole_center'),
    axes: z.literal('X=left_right;Y=through_hole;Z=toward_center_stone'),
    handedness: z.literal('right'),
  }),
  sourceImageIds: z.array(id).min(1),
  ring: z.strictObject({
    innerDiameterMm: DimensionSchema,
    bandWidthMm: DimensionSchema,
    bandThicknessMm: DimensionSchema,
    profile: z.string().nullable(),
    metalType: z.string().nullable(),
  }),
  metalComponents: z.array(z.strictObject({
    id,
    type: z.enum(['shank', 'shoulder', 'head', 'gallery', 'prong', 'rail', 'seat', 'decorative']),
    geometrySource: z.enum(['trellis', 'cad', 'manual']),
    confidence: ConfidenceSchema,
  })),
  gemstones: z.array(GemstoneSchema),
  reconstruction: z.strictObject({
    inputImageCount: z.number().int().positive(),
    proxyGenerated: z.boolean(),
    multiviewReady: z.boolean(),
  }),
  validation: z.strictObject({ errors: z.array(z.string()), warnings: z.array(z.string()) }),
}).superRefine((blueprint, ctx) => {
  const componentIds = [...blueprint.gemstones, ...blueprint.metalComponents].map(c => c.id);
  if (new Set(componentIds).size !== componentIds.length) {
    ctx.addIssue({ code: 'custom', message: 'Component IDs must be unique', path: ['gemstones'] });
  }
  if (new Set(blueprint.sourceImageIds).size !== blueprint.sourceImageIds.length ||
      blueprint.reconstruction.inputImageCount !== blueprint.sourceImageIds.length) {
    ctx.addIssue({ code: 'custom', message: 'Source image IDs and count must agree', path: ['sourceImageIds'] });
  }
  const evidence = [
    ...Object.values(blueprint.ring).filter((v): v is z.infer<typeof DimensionSchema> =>
      typeof v === 'object' && v !== null).map(v => v.evidence),
    ...blueprint.metalComponents.map(c => c.confidence),
    ...blueprint.gemstones.flatMap(g => [g.confidence, ...Object.values(g.dimensionsMm).map(d => d.evidence)]),
  ];
  if (evidence.some(e => e.sourceImageIds.some(imageId => !blueprint.sourceImageIds.includes(imageId)))) {
    ctx.addIssue({ code: 'custom', message: 'Evidence references an unknown source image' });
  }
});

export type Vec3 = z.infer<typeof Vec3Schema>;
export type JewelryBlueprint = z.infer<typeof JewelryBlueprintSchema>;
export type GemstoneBlueprint = z.infer<typeof GemstoneSchema>;
