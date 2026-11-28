# Testing strategy

Foundation checks: strict TypeScript, Vitest schema/contract tests, and standard-library Python experiment manifest tests. No API keys, GPU, downloaded weights or network are needed. CI is configured but its hosted execution has not been observed.

Test invalid model JSON, NaN/Infinity, negative dimensions, duplicate component IDs, unknown source evidence, count mismatches, and unresolved positions. A schema-valid blueprint may be incomplete; assembly-readiness and geometry tests are separate.

Later integration checks: upload validation and session isolation; malformed/refused Gemini responses; worker capability mismatch; unsupported modes; timeouts; no stale success on failure; cache invalidation after gemstone correction. Use fixture boundaries before live paid calls.

Geometry tests must measure outcomes: closed shank/hole, finite vertices, nondegenerate facets, expected prong count, gemstone dimensions/placement, component transforms, latest-revision export. GLB acceptance requires opening the file in an external viewer. STL requires independent mesh checks and cannot be approved by appearance alone.

Benchmark cases follow PRD §15: solitaire first, then halo, shoulder pavé and multiple references. Preserve images, reviewed masks, blueprint, common-proxy renders, raw reconstruction, normalized copy, final assembly and report. Record missed/duplicate stones, calibrated placement error, silhouettes, continuity, time and VRAM. The 95% recall and 0.5 mm targets remain unverified until measured against reviewed ground truth.
