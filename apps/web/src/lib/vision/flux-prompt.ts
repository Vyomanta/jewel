import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { z } from 'zod';
import type { Analysis } from '../lab-schema';
import { requestVision, visionModelCandidates } from '../vision-request';

export const SettingArchitectureSchema = z.enum([
  'four_prong_basket',
  'six_prong_basket',
  'corner_prong_halo',
  'full_bezel',
  'half_bezel_two_wall',
  'tension_open',
  'bar_set',
  'cluster_floral',
  'channel_band',
  'pave_band',
  'flush_gypsy',
  'plain_metal_band',
  'pendant_halo_bail',
  'earring_stud_halo',
  'earring_drop_dangle',
  'earring_hoop_pave',
  'tennis_link_row',
  'bangle_cuff',
  'brooch_cluster',
  'necklace_collar_or_station',
  'mixed',
]);

export const FluxSemimountSpecSchema = z.object({
  settingArchitecture: SettingArchitectureSchema,
  primaryMetalColor: z.string().min(2).max(120),
  secondaryMetalColor: z.string().max(120).nullable(),
  innerBandMetalColor: z.string().min(2).max(120),
  metalFinish: z.enum(['high_polish', 'brushed', 'satin', 'milgrain_vintage', 'hammered']),
  headShape: z.string().min(2).max(160),
  prongAndBezelDetails: z.string().min(2).max(320),
  shankAndShoulderDetails: z.string().min(2).max(320),
  stonesToRemoveSummary: z.string().min(2).max(320),
  emptySeatsDescription: z.string().min(2).max(400),
  cameraAndLighting: z.string().min(2).max(200),
  fluxEditPrompt: z.string().min(40).max(1400),
});

export type FluxSemimountSpec = z.infer<typeof FluxSemimountSpecSchema>;

export type FluxPromptUsage = {
  model: string;
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  totalTokenCount: number | null;
  durationMs: number;
};

export const FLUX_FAST_MODEL = 'black-forest-labs/FLUX.2-klein-4B';
export const FLUX_CLUSTER_MODEL = 'black-forest-labs/FLUX.2-klein-base-4B';

const COMPLEX_FLUX_ARCHITECTURES = new Set([
  'cluster_floral',
  'earring_drop_dangle',
  'brooch_cluster',
  'necklace_collar_or_station',
  'half_bezel_two_wall',
]);

/**
 * Automatically route intricate multi-cut floral clusters, chandelier drops,
 * brooches, collar necklaces, and half-bezel settings to the 28-step CFG=4.0
 * base model and standard pieces to the fast 4-step distilled model (~22s).
 */
export function selectOptimalFluxModel(spec?: Pick<FluxSemimountSpec, 'settingArchitecture'> | null): string {
  if (spec?.settingArchitecture && COMPLEX_FLUX_ARCHITECTURES.has(spec.settingArchitecture)) {
    return FLUX_CLUSTER_MODEL;
  }
  return FLUX_FAST_MODEL;
}

export type FluxPromptResult = {
  spec: FluxSemimountSpec;
  prompt: string;
  recommendedFluxModel: string;
  usage: FluxPromptUsage;
};

function compatibleSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compatibleSchema);
  if (value && typeof value === 'object') {
    const data = { ...(value as Record<string, unknown>) };
    delete data.$schema;
    for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems', 'minLength', 'maxLength']) {
      delete data[key];
    }
    if (Array.isArray(data.prefixItems)) {
      data.items = compatibleSchema(data.prefixItems[0]);
      delete data.prefixItems;
    }
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, compatibleSchema(v)]));
  }
  return value;
}

/**
 * Strip phrases that degrade FLUX.2-klein editing quality:
 * - "unfinished casting" / "raw casting" causes FLUX.2 to turn rose/yellow gold into dull grey steel.
 * - Numbered negative rules ("NEVER...", "Do NOT...") inject unwanted concepts into FLUX.2 attention.
 */
export function sanitizeFluxPrompt(raw: string): string {
  return raw
    .replace(/\bunfinished\s+jeweler\s+casting\s+mount\b/gi, 'empty polished jewelry semi-mount')
    .replace(/\braw\s+casting\b/gi, 'polished precious metal')
    .replace(/\bunfinished\b/gi, 'empty')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic positive natural-language FLUX.2 prompt synthesized from a
 * structured FluxSemimountSpec (used as a clean fallback or verifier).
 */
export function composeFluxPromptFromSpec(
  spec: FluxSemimountSpec,
  userHint?: string,
  category: Analysis['category'] = 'ring',
): string {
  const metalPhrase = spec.secondaryMetalColor
    ? `two-tone ${spec.primaryMetalColor} and ${spec.secondaryMetalColor}`
    : spec.primaryMetalColor;
  const finishLabel = spec.metalFinish.replaceAll('_', ' ');
  const itemLabel = category === 'other' ? 'jewelry piece' : category;
  const structureAnchor =
    category === 'ring'
      ? 'proportions, and open inner finger opening'
      : category === 'bangle' || category === 'bracelet'
        ? 'proportions, clasp/hinge details, and open wrist bore'
        : category === 'pendant'
          ? 'proportions, exact pendant outline, and upright top bail with any loose hanging neck chain cleanly removed'
          : category === 'earring'
            ? 'proportions, exact earring silhouette, and metal post, hook, or hoop hinge'
            : category === 'necklace'
              ? 'proportions, articulated metal links/collar profile, and clasp'
              : 'proportions, sculpted metal frame, and structural backing';

  const sentences = [
    `Edit this photograph of the ${metalPhrase} ${itemLabel} into an empty, stone-free ${finishLabel} ${metalPhrase} semi-mount setting, keeping the exact same camera angle, orientation, ${structureAnchor}.`,
    `Remove ${spec.stonesToRemoveSummary}, revealing ${spec.emptySeatsDescription}.`,
    `Preserve the exact ${spec.headShape}, keeping ${spec.prongAndBezelDetails} completely intact in their original metal colors and positions.`,
    `Preserve the exact ${spec.shankAndShoulderDetails} in its original slim thickness and ${metalPhrase} finish.`,
    `Present the empty ${metalPhrase} ${itemLabel} cleanly isolated on a bright, pure solid white studio background with soft, even macro jewelry photography lighting and crisp metallic reflections.`,
  ];

  if (userHint && userHint.trim().length > 0) {
    sentences.push(userHint.trim());
  }

  return sanitizeFluxPrompt(sentences.join(' '));
}

function buildCategoryFluxGuidance(category: Analysis['category'], analysis?: Analysis): string[] {
  const sub = analysis?.jewelry?.subType;
  switch (category) {
    case 'pendant':
      return [
        'CATEGORY RULE (PENDANT — CRITICAL):',
        '- This is a PENDANT, NOT a ring. Keep the exact pendant silhouette (e.g., cushion/rounded-square/oval/teardrop/heart/cross — keep exact corners and curves) and keep the top bail loop upright.',
        '- Cleanly remove any thin hanging neck chain or cord so ONLY the empty metal pendant + top bail remains isolated on a pure solid white studio background.',
        '- Remove the center stone and all halo/bail melee stones, leaving a completely hollow front center basket (white background visible straight through) and precise empty drilled circular seats around the front halo rim and up the front of the bail.',
      ];
    case 'necklace':
      return [
        'CATEGORY RULE (NECKLACE — CRITICAL):',
        '- This is a NECKLACE. Preserve 100% of the exact original collar/halo/cluster/tennis layout all the way around the full loop in its exact camera angle, proportions, and alloy color.',
        '- For cluster, halo, collar, or bib necklaces: keep EVERY SINGLE oval/cushion/pear/round halo basket and surrounding micro-pavé frame in its exact position and size around the entire 360-degree necklace — NEVER simplify or replace stone-set clusters with a plain cable chain!',
        '- Remove every diamond and colored gemstone from every basket and halo frame, revealing completely hollow open center baskets (pure solid white studio background visible straight through every center opening) and precise empty drilled circular seats around every halo rim.',
      ];
    case 'earring':
      return [
        `CATEGORY RULE (EARRING${sub ? ` — ${sub.toUpperCase()}` : ''} — CRITICAL):`,
        '- This is an EARRING, NOT a ring. Preserve the exact earring silhouette (stud, halo, hoop/huggie, drop, chandelier, or ear cuff) and all metal hardware (post, butterfly back, shepherd hook, leverback, or hoop hinge).',
        '- Remove all gemstones across every tier, hoop front arc, and stud basket, leaving completely hollow front baskets (white background visible straight through) and precise empty drilled circular seats on pure solid white studio background.',
      ];
    case 'bracelet':
    case 'bangle':
      return [
        `CATEGORY RULE (${category.toUpperCase()}${sub ? ` — ${sub.toUpperCase()}` : ''} — CRITICAL):`,
        `- This is a ${category.toUpperCase()}, NOT a ring. Preserve the exact wrist curve, open inner wrist bore, clasp/hinge hardware, and every articulated link or cuff wall in exact alloy color.`,
        '- For tennis or link bracelets, replace every stone in the continuous row with an individual hollow four-prong or bezel link basket showing pure white background through each open seat; for pavé bangles/cuffs, leave precise empty drilled seats along the band.',
      ];
    case 'brooch':
    case 'cufflink':
      return [
        `CATEGORY RULE (${category.toUpperCase()} — CRITICAL):`,
        `- This is a ${category.toUpperCase()}. Preserve the full sculpted ornamental metal frame, filigree/leaf/floral contours, and visible pin/toggle hardware in exact alloy color.`,
        '- Remove all gemstones and pearls, revealing completely hollow open center baskets and precise empty drilled pavé seats across the entire frame on pure solid white studio background.',
      ];
    default:
      return [
        'CATEGORY RULE (RING):',
        '- Preserve the exact closed or open ring shank, open inner finger hole, metal thickness, inner hallmarks (if visible), and exact head/halo silhouette.',
      ];
  }
}

/**
 * Build the Gemini Vision instruction that inspects the user's uploaded jewelry
 * photograph and writes a tailored, FLUX.2-klein-optimized natural-language
 * image-editing prompt.
 */
export function buildVisionToFluxInstruction(analysis?: Analysis, userHint?: string): string {
  const detectedNotes: string[] = [];
  if (analysis) {
    const stoneCount = analysis.stones.length;
    const cuts = Array.from(new Set(analysis.stones.map(s => s.cut).filter(c => c !== 'unknown')));
    const zones = (analysis.stoneZones ?? []).map(z => `${z.zoneType.replaceAll('_', ' ')} (${z.label})`);
    if (stoneCount > 0) {
      detectedNotes.push(`Prior detection found ${stoneCount} stones${cuts.length ? ` (cuts: ${cuts.join(', ')})` : ''}.`);
    }
    if (zones.length > 0) {
      detectedNotes.push(`Detected stone zones: ${zones.join('; ')}.`);
    }
    if (analysis.jewelry?.subType && analysis.jewelry.subType !== 'unknown') {
      detectedNotes.push(`Detected jewelry sub-type: ${analysis.jewelry.subType}.`);
    }
    if (analysis.ring.shankStyle && analysis.ring.shankStyle !== 'unknown') {
      detectedNotes.push(`Detected band/body style: ${analysis.ring.shankStyle}.`);
    }
    if (analysis.ring.settingType && analysis.ring.settingType !== 'unknown') {
      detectedNotes.push(`Detected setting type: ${analysis.ring.settingType}.`);
    }
  }
  if (userHint && userHint.trim().length > 0) {
    detectedNotes.push(`User refinement note: ${userHint.trim()}`);
  }

  const itemCategory: Analysis['category'] = analysis?.category ?? 'ring';
  const itemLabel = itemCategory === 'other' ? 'jewelry piece' : itemCategory;
  const categoryGuidance = buildCategoryFluxGuidance(itemCategory, analysis);

  return [
    `You are an expert jewelry CAD retoucher writing a precision image-editing prompt for the FLUX.2 image-editing model for this ${itemLabel}.`,
    `The FLUX.2 model will receive TWO inputs: (1) this exact uploaded ${itemLabel} photograph, and (2) the \`fluxEditPrompt\` you write.`,
    `The goal of FLUX.2 is to produce a NEAT, PHOTOREALISTIC METAL-ONLY SEMI-MOUNT photograph of this exact ${itemLabel} with ALL diamonds and colored gemstones cleanly removed, leaving every metal part (exact alloy color, two-tone contrast, exact silhouette, milgrain, prongs, bezel bars, gallery, bail/shank/links/clasp, and empty recessed pavé seats) 100% intact.`,
    '',
    ...categoryGuidance,
    '',
    'Carefully inspect the uploaded photograph FIRST (trust your eyes over any prior hints) and fill every JSON field accurately:',
    '1. METAL COLOR & PER-ZONE ACCURACY (CRITICAL): Explicitly identify the exact visible metal color of EVERY zone: outer shank (`primaryMetalColor`), inner band (`innerBandMetalColor`), and any contrasting halo/head/prongs (`secondaryMetalColor`). For two-tone rings (e.g., white gold shank + rose gold halo), explicitly state BOTH the white gold inner/outer shank AND the rose gold halo/prongs in `fluxEditPrompt` so metal colors never bleed across zones. For solid rose gold or yellow gold rings, repeat that exact gold color explicitly so FLUX.2 preserves the warm gold tone.',
    '2. EXACT SETTING ARCHITECTURE (CRITICAL — NEVER MISLABEL BEZELS AS PRONGS):',
    '   - Inspect how the center stone is actually held before choosing `settingArchitecture` and describing `prongAndBezelDetails`.',
    '   - If TWO PARALLEL FLAT METAL WALLS/BARS grip opposite sides of a square/princess/emerald/radiant stone (half-bezel or tension-style), set `settingArchitecture="half_bezel_two_wall"` and describe "two parallel polished [metal] half-bezel walls framing a clean empty open center slot" — NEVER call it "four prongs"!',
    '   - If a continuous metal collar wraps all the way around the stone, set `settingArchitecture="full_bezel"` and describe "a continuous polished [metal] bezel collar framing a hollow center opening".',
    '   - Only describe "four prongs" or "six prongs" when discrete claw/round/V-tip prongs are genuinely visible in the photo.',
    '3. EXACT SHANK, HALO & SEAT PLACEMENT: Describe the exact shank style (slim plain band, split-shank V-arms, cathedral shoulders, tapered shoulders, wide band) and exact location of melee stones (on the TOP face of the halo rim, along the TOP of the shoulders, or inside a recessed shoulder channel).',
    '4. CRISP HOLLOW SEE-THROUGH OPENINGS & DRILLED SEATS (CRITICAL — PREVENTS SOLID METAL PLATES):',
    '   - For EVERY large center stone, side stone, or pear/marquise/oval cluster stone: explicitly state that removing the stone reveals a **completely hollow open metal basket/slot with the bright pure white studio background visible straight through the empty opening** (this prevents FLUX.2 from filling the stone space with a solid metal block or flat metal plate).',
    '   - For half-bezel / two-wall settings: explicitly state "two thin parallel polished [metal] side walls with bright pure white studio background visible straight through the completely empty open square/rectangular gap between them".',
    '   - For halo, pavé, flush, or shoulder melee diamonds: explicitly state they are replaced with **"precise, empty drilled [metal color] circular seats"** along BOTH the halo top face AND the upper shoulders/channel where the original melee diamonds sat.',
    '5. FLUX.2 PROMPT WRITING RULES (for `fluxEditPrompt`):',
    '   - Write 3 to 5 clear, conversational, descriptive sentences (85–155 words total).',
    '   - Use POSITIVE descriptions of the desired final image (Black Forest Labs FLUX.2 Replacement Strategy). Avoid negative command lists like "do not", "never", "no", "zero", or "without".',
    '   - Never use the words "unfinished" or "raw casting". Always describe it as a "polished [exact metal color] empty semi-mount setting".',
    '   - Explicitly state that the exact camera angle, ring orientation, open inner finger hole, metal thickness, inner hallmarks (if visible), and exact per-zone metal color(s) remain unchanged, isolated cleanly on a bright pure solid white studio background with soft even macro jewelry lighting.',
    ...(detectedNotes.length > 0 ? ['', 'Context from prior analysis (verify visually against the photo):', ...detectedNotes] : []),
  ].join('\n');
}

/**
 * Inspect the uploaded ring photograph with Gemini Vision and return a
 * structured metal/mounting spec plus a FLUX.2-optimized natural-language
 * semi-mount edit prompt.
 */
export async function generateFluxSemimountPrompt(
  imageBuffer: Buffer,
  options: { analysis?: Analysis; userHint?: string } = {},
): Promise<FluxPromptResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Add GEMINI_API_KEY to apps/web/.env.local before generating a Vision FLUX.2 prompt.');
  }
  const primaryModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL?.trim() || '';
  const candidates=visionModelCandidates(primaryModel,fallbackModel);
  const hasFallbackModel = candidates.length>1;

  const jpegInput = await sharp(imageBuffer, { limitInputPixels: 25_000_000 })
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } },
  });

  const instruction = buildVisionToFluxInstruction(options.analysis, options.userHint);
  const started = Date.now();
  let usedModel = primaryModel;

  const response = await requestVision(
    attempt => {
      usedModel = candidates[attempt]??primaryModel;
      return ai.models.generateContent({
        model: usedModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: instruction },
              { inlineData: { mimeType: 'image/jpeg', data: jpegInput.toString('base64') } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: compatibleSchema(z.toJSONSchema(FluxSemimountSpecSchema)),
          temperature: 0.15,
          maxOutputTokens: 2048,
        },
      });
    },
    undefined,
    { hasFallbackModel,maxAttempts:candidates.length },
  );

  const durationMs = Date.now() - started;
  if (!response.text) {
    throw new Error('Vision model returned an empty FLUX.2 prompt response.');
  }

  const spec = FluxSemimountSpecSchema.parse(JSON.parse(response.text));
  const sanitized = sanitizeFluxPrompt(spec.fluxEditPrompt);
  const prompt = sanitized.length >= 40 ? sanitized : composeFluxPromptFromSpec(spec, options.userHint);

  const u = response.usageMetadata;
  return {
    spec: { ...spec, fluxEditPrompt: prompt },
    prompt,
    recommendedFluxModel: selectOptimalFluxModel(spec),
    usage: {
      model: usedModel,
      promptTokenCount: u?.promptTokenCount ?? null,
      candidatesTokenCount: u?.candidatesTokenCount ?? null,
      totalTokenCount: u?.totalTokenCount ?? null,
      durationMs,
    },
  };
}
