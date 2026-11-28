import { z } from 'zod';
import type { Analysis } from '../lab-schema';
import type { AssemblyQualityReport, PlacedStone3D } from '../reconstruction/stone-placement';

export const MarketplaceRingSpecSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  generatedAt: z.string(),
  category: z.string(),
  title: z.string(),
  summary: z.string(),
  design: z.object({
    shankStyle: z.string(),
    settingType: z.string(),
    prongCount: z.number().int().min(0),
    stoneZoneCount: z.number().int().min(0),
  }),
  gemstones: z.array(z.object({
    id: z.string(),
    role: z.string(),
    cut: z.string(),
    source: z.string(),
    confidence: z.number().min(0).max(1),
    dimensionsMm: z.object({
      length: z.number().nullable(),
      width: z.number().nullable(),
      depth: z.number().nullable(),
    }),
    placement3d: z.object({
      position: z.tuple([z.number(), z.number(), z.number()]),
      normal: z.tuple([z.number(), z.number(), z.number()]),
      widthUnits: z.number().positive(),
      lengthUnits: z.number().positive(),
      depthUnits: z.number().positive(),
      surfaceSnapped: z.boolean(),
    }).nullable(),
  })),
  quality: z.object({
    visualAssetReady: z.boolean(),
    manufacturingReady: z.literal(false),
    physicalScaleKnown: z.boolean(),
    overlapCount: z.number().int().min(0),
    floatingStoneCount: z.number().int().min(0),
    warnings: z.array(z.string()),
  }),
  assets: z.object({
    originalImage: z.string(),
    metalGlb: z.string(),
    assembledGlb: z.string(),
    preview4View: z.string(),
  }),
});

export type MarketplaceRingSpec = z.infer<typeof MarketplaceRingSpecSchema>;

/**
 * Build the structured Marketplace Spec JSON that connects buyers, brands, shops,
 * diamond vendors, and manufacturers with honest visual vs. manufacturing status.
 */
export function buildMarketplaceSpec(input: {
  analysis: Analysis;
  placed: PlacedStone3D[];
  quality: AssemblyQualityReport;
  assets: MarketplaceRingSpec['assets'];
}): MarketplaceRingSpec {
  const placedById = new Map(input.placed.map(p => [p.id, p]));
  const gemstones = input.analysis.stones.map(s => {
    const p = placedById.get(s.id);
    return {
      id: s.id,
      role: s.role,
      cut: s.cut,
      source: s.source ?? 'pass1',
      confidence: s.confidence,
      dimensionsMm: s.dimensionsMm,
      placement3d: p
        ? {
            position: p.position,
            normal: p.normal,
            widthUnits: Number(p.width.toFixed(4)),
            lengthUnits: Number(p.length.toFixed(4)),
            depthUnits: Number(p.depth.toFixed(4)),
            surfaceSnapped: p.surfaceSnapped,
          }
        : null,
    };
  });

  const visualAssetReady =
    input.analysis.quality.suitable &&
    input.quality.overlapPairs.length === 0 &&
    input.quality.placedCount === input.analysis.stones.length;

  return MarketplaceRingSpecSchema.parse({
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    category: input.analysis.category,
    title: input.analysis.title,
    summary: input.analysis.summary,
    design: {
      shankStyle: input.analysis.ring.shankStyle ?? 'unknown',
      settingType: input.analysis.ring.settingType,
      prongCount: input.analysis.ring.prongCount,
      stoneZoneCount: input.analysis.stoneZones?.length ?? 0,
    },
    gemstones,
    quality: {
      visualAssetReady,
      manufacturingReady: false,
      physicalScaleKnown: input.quality.physicalScaleKnown,
      overlapCount: input.quality.overlapPairs.length,
      floatingStoneCount: input.quality.floatingStoneIds.length,
      warnings: [
        ...input.analysis.warnings,
        'Visual 3D reference asset for marketplace preview and vendor quoting; manufacturing requires verified millimeter CAD sign-off.',
      ],
    },
    assets: input.assets,
  });
}
