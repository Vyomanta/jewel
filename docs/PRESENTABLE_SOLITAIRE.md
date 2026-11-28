# Photo-guided solitaire presentation — 21 November 2026

The user requested a presentable output within 30 minutes after reviewing a failed
metal/gemstone separation. The actual saved TRELLIS input retained the diamond and
removed a portion of the shank. The completed source job is
`ff88f7bf-f11d-4f7d-983a-72a5ff891ca6`, study
`077ce18e-10bd-44cc-8c71-1bfb0134e016`.

## Delivered behavior

For a single round gemstone in a bezel setting, the Metal 3D tab defaults to a
clearly labeled **Refined solitaire preview**. This is a photo-guided **procedural
metal rebuild**, not a repaired neural mesh or a new TRELLIS inference. It contains
a domed shank unioned with a bezel and cut with a pavilion cavity, plus an independent
brilliant-style faceted diamond with a flat table. Dimensions are design assumptions.

The viewer supports platinum/yellow-gold/rose-gold materials, polish, camera presets,
camera reset, independent stone visibility, editable proportions, revision-checked
saved settings, assembly GLB, metal-only GLB and a 1800 × 1400 PNG snapshot. Hiding the
diamond changes the export button to metal-only and excludes its mesh from that export.
The image export copies the rendered frame to a detached canvas before restoring
the interactive renderer size, avoiding an asynchronous resized-canvas capture failure.

The **Original TRELLIS result** remains selectable and its saved GLB is unchanged.
The original viewer now starts with separate procedural stones hidden, avoiding an
automatic extra gemstone overlay when inspecting the neural result. Existing raw
assembly controls and original geometry downloads remain available. The TRELLIS
statistics are explicitly labeled as statistics of the original mesh.

## Mask correction boundary

The app rejects queued single-image tests when a substantial part of a removal contour
lies outside its detected gemstone bounds. The UI explains the mismatch and offers a
reset to the detected ellipse, followed by explicit visual review. The worker performs
the same guard before model loading. Existing saved studies, original annotations,
completed jobs and meshes are preserved. The updated downloadable notebook embeds
the guarded worker; an already-open older notebook retains its embedded worker until
updated. This guard catches the observed misalignment, not every possible segmentation
mistake or neural hallucination.

## Evidence and limits

- TypeScript checks and all 38 tests passed; four notebook/worker Python tests passed.
- Production build passed. The final image-export buffer-copy adjustment was then
  exercised in the real browser, producing a verified 1800 × 1400 PNG.
- The real browser saved design settings and restored them after reload, rendered
  the model, switched finishes and exported assembly and metal-only GLBs.
- Export parsing found two named meshes in the assembly and one in the metal-only
  file. The assembly preserves optical material extensions for transmission, volume,
  IOR and dispersion. The custom studio reflection environment remains viewer-only.
- The geometry test checks a closed, outward-facing gemstone with a flat table,
  finite metal geometry, sampled diamond-edge/metal intersections, and a center ray
  through the bezel opening into the ring bore. This is not a full contact, retention,
  topology or manufacturing validation. The Boolean library remains a preview tool.
- The actual bad mask was rejected through the HTTP API before a job was queued;
  the worker regression verifies the same input stops before model loading.
- Original GLB SHA-256 remains
  `31e71e205ecf8604bd9ac8db7607685f28367277b68ed1bd24258573e54929c7`.

Outputs: `artifacts/presentable-solitaire/refined-solitaire.png`,
`refined-solitaire-assembly.glb`, `refined-solitaire-metal.glb`, and
`export-validation.json`. Per-job parameters are saved separately in
`presentation-ff88f7bf-f11d-4f7d-983a-72a5ff891ca6.json` within the original study directory.

Accurate automatic metal reconstruction, calibrated physical dimensions, recovered
hidden geometry, precise cut grading/diamond optics, measured stone retention and
manufacturing approval remain unresolved. This presentation path is intentionally
limited to the supported bezel solitaire; other settings retain the original workflow.
