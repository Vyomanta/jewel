# Blueprint and geometry contracts

Implementation: `packages/blueprint-schema/src/index.ts`; types are inferred from Zod and re-exported through shared-types. Version 0.1.0 extends PRD's starting schema with revision, source-image evidence, unknown/null fields and per-dimension provenance. These changes preserve uncertainty until calibration and review.

Each gemstone retains a unique ID, role, cut, dimensions, position, Euler rotation in degrees, setting, seat requirement, confidence and source-image references. Scores are model estimates, not calibrated probabilities. Null placement keeps the stone visible in review and blocks its assembly; it does not authorize omission. Dimension basis distinguishes measured, estimated, inferred, manual and unknown values. Manual corrections create a new revision and preserve their prior evidence.

Schema validation checks shape, finite values, positive known dimensions, coordinate convention, unique component IDs and valid evidence references. It does not prove detection completeness, calibration, physical seat relationships or manufacturing validity. Separate stage validators must require resolved placement, supported cuts and usable dimensions before assembly.

Canonical frame: right-handed; origin ring-hole center; X left/right, Y through-hole axis, Z toward center stone. Explicit transforms map image/proxy/TRELLIS/component coordinates into this frame. glTF uses meters at the export boundary. Rotation order is proposed as intrinsic XYZ and must be locked by transform fixtures before geometry implementation.
