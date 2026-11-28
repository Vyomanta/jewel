# Jewel: development status and production readiness

Snapshot: 21 November 2026  
Main working folder: `C:\Users\25002\Desktop\Jewel`  
Purpose: describe the current implementation, the intended complete architecture,
the unresolved gaps and the evidence required to accept production-grade output.

## 1. Present position

Jewel is a functioning local jewelry image-analysis and reconstruction prototype.
It can preserve an uploaded photograph, produce an image study, queue GPU inference,
return a newly generated mesh, display independent procedural gemstones and export
visual assemblies. Real Colab/TRELLIS inference and automatic result transfer have
completed for selected examples.

The complete photo-to-jewelry reconstruction architecture is **not yet validated**.
Small-stone detection is incomplete, gemstone removal can damage supporting metal,
the shared proxy does not faithfully represent arbitrary designs, and automatic
photo-to-mesh registration and surface-based gemstone placement remain incomplete.
No current output is approved as manufacturing-ready.

The polished bezel-solitaire preview is a separate, photo-guided **procedural metal
rebuild with an independent gemstone**. It is useful for presentation and geometry
experiments. It does not establish that the original TRELLIS result was repaired or
that arbitrary uploaded jewelry can be reconstructed accurately.

## 2. Intended product and complete architecture

The product should understand the uploaded item, preserve its visible design and
produce a structured assembly with independently editable gemstones and metal.
Coverage must extend to different jewelry families, including rings, earrings,
pendants, necklaces and bracelets, with an explicit declaration of what has actually
been validated for each family.

The intended responsibilities are:

- **Vision:** identify the item, visible stones, metal, settings and relationships.
- **Structural blueprint:** preserve component identity, image evidence, camera and
  scale information, arrangement curves, coordinate systems and uncertainty.
- **Metal reconstruction:** create faithful metal-only conditioning and reconstruct
  the band/body, shoulders, settings, prongs, rails and decorative metal.
- **Gemstone CAD:** generate each stone independently using its reviewed cut and
  dimensions, then place and orient it against the corresponding 3D setting.
- **Assembly and engineering:** register the components, inspect fit and topology,
  and validate or rebuild critical metal features where required.
- **Presentation and export:** provide a clear visual preview and export only the
  quality level that the available evidence supports.

```mermaid
flowchart TD
    A[Original photos and available measurements] --> B[Quality assessment and item classification]
    B --> C[Individual stone masks and metal structure map]
    C --> D[Versioned structural blueprint with uncertainty]
    D --> E[Metal-only evidence and consistent conditioning views]
    E --> F[Neural metal candidate]
    F --> G[Camera, scale and surface registration]
    D --> G
    D --> H[Independent parametric gemstone geometry]
    G --> I[Surface-based placement and setting alignment]
    H --> I
    I --> J[Assembly and engineering validation]
    J --> K[Visual asset acceptance]
    J --> L[Manufacturing acceptance with measured evidence]
    J --> M[Correction or additional evidence required]
```

The blueprint is refined as 3D evidence becomes available. A 2D detection must not
be represented as a measured 3D position before registration has established it.

## 3. Current implementation and its limits

| Area | Implemented or demonstrated | Remaining limitation |
|---|---|---|
| Image handling | Local Next.js uploads, preserved originals, saved sessions and revisioned artifacts. | Production storage, broader capture support and multi-image reconstruction need completion. |
| Image study | Server-side Gemini analysis, component diagrams, stone IDs, cut estimates, boxes and visible contours. | Full visible-stone recall and precise boundaries have not been measured on a representative held-out dataset. |
| Review | Editable cut labels and outlines, ellipse reset and review provenance. | Users need to add missed stones, split merged detections and remove false detections while preserving traceable IDs. |
| Metal masking | Background removal and contour-based gemstone cutouts. A misplaced-contour guard exists in the app and updated worker. | A contour inside a box can still be wrong. The guard does not prove gemstone removal, metal preservation or reconstruction quality. |
| Proxy and views | Four views and a wireframe rendered from one consistent procedural proxy. | The proxy uses assumed ring geometry, a center and at most two shoulder mounts. It is not a general reconstruction of each image. |
| Neural reconstruction | Pinned TRELLIS v1 on the tested Colab T4 environment; real single-image and multi-image jobs completed. | Distorted settings, fused stone-like geometry and disconnected components have occurred. Execution success is separate from geometric acceptance. |
| Job transfer | Automatic queue dispatch across image studies, authenticated leases, revision/checksum checks, progress and result retrieval. | A prepared, connected notebook is still required. The upgraded continuous dispatcher has software-test evidence; broader consecutive live-job operation needs validation. |
| Gemstone assembly | Independent idealized stones, improved round brilliant-style geometry, per-stone transforms/color, saved layouts and GLB export. | Initial placement is template-based or manual, uses relative coordinates and does not establish accurate contact with settings. |
| Refined solitaire | Smooth procedural domed band, hollow bezel, independent diamond, material controls, saved proportions, assembly/metal-only GLBs and PNG export. | Supports one round gemstone in a bezel setting. Dimensions are assumptions; this is not a recovered or mechanically approved original design. |
| General jewelry | Analysis schema recognizes several jewelry categories. | The current reconstruction path remains ring-focused. Category recognition is not equivalent to a working reconstruction and placement adapter. |
| Manufacturing | Some geometry integrity checks and preservation of unknown-scale/manufacturing flags. | No validated production CAD pipeline, process-specific setting checks or approved manufacturing export. |

The current analysis and assembly schemas cap individually represented stones at
100. Dense jewelry requires a deliberate design for tiled analysis, deduplication,
repeated arrangements and scalable component storage; increasing that number alone
would not establish complete detection.

## 4. What the existing evidence establishes

Real automatic reconstructions demonstrate that reviewed inputs can reach Colab,
run inference and return a fresh mesh with matching job/revision/checksum identity.
They do not establish physical accuracy or generalization to unseen jewelry.

Examples of relevant observed failures and boundaries:

- In the reviewed bezel-solitaire job, the processed input retained the diamond
  while removing part of the shank. The returned mesh could therefore contain
  gemstone-like geometry inside the supposed metal target.
- A four-stone photograph produced an inaccurate mounting. A corresponding
  four-view experiment produced eight disconnected metal components.
- The newer completed job `1bba5ecd-5d95-4230-8cfd-b2f9daa910fc` reports five mesh
  components and explicitly records unknown physical scale and no manufacturing
  approval. Component count requires inspection; it does not alone determine failure.
- The refined solitaire's exported assembly was parsed with two named meshes:
  metal and gemstone. Its metal-only export contained one named metal mesh.
- The refined geometry tests inspect gemstone closure and facet orientation,
  sampled gemstone-edge/metal intersections and a center ray through the bezel.
  They do not constitute complete contact, retention or manufacturing analysis.
- The latest recorded project software checks passed 43 TypeScript tests, nine
  notebook/worker/relay Python tests and a production build. These checks do not
  provide measured stone recall, placement accuracy or manufacturing approval.
- Environment archive caching has offline save/restore tests. Full Colab
  environment restoration and its practical performance still need measurement.

A passing production build means the software compiles. It is not a declaration
that the generated jewelry is production-grade. Live connection state must be
checked at use; a saved ready message does not prove a current healthy runtime.

## 5. Reference images and evidence quality

The inspected folder is `C:\Users\25002\Desktop\Seshu\rind\rings` and contains 51
images. Despite the folder name, its contents include non-ring items and difficult
examples such as dense accents, clusters, cabochons, colored stones and reflective
or partly obscured surfaces. Several filenames do not match their image contents.

The contact sheet and image index are preserved under
`artifacts/sample-review/`. These photographs are useful evaluation inputs, but
their filenames are not verified labels and the collection is not an annotated
accuracy benchmark.

To establish a benchmark, the collection needs reviewed item categories, visible
stone counts and boundaries, cut/setting labels where observable, structural metal
annotations and explicit uncertainty. Known dimensions, alternate views and approved
reference geometry are needed wherever metric or manufacturing claims will be tested.
Separate development examples from held-out designs and record provenance.

## 6. Capabilities required to complete the architecture

### Detailed detection and segmentation

Combine whole-item understanding with high-resolution crop or tile analysis for
shoulders, halos, pavé rows, chain elements and decorative regions. Merge duplicate
detections and maintain per-stone identities. Separate stone pixels from supporting
metal and background. Add correction controls for missing, merged and false stones.

Evaluate specialist detection/segmentation components on reviewed jewelry examples.
If the measured failure cases require model adaptation, build the appropriate
labelled dataset and validate it on unseen designs. A model choice or confidence
score must not be substituted for detection evidence. When the source lacks enough
detail to resolve a stone, request better evidence or mark the result unresolved.

**Acceptance evidence:** measured precision/recall by stone size, arrangement and
jewelry family, boundary quality, and an audit of missed or duplicate visible stones.

### Structural blueprint and category-specific geometry

Represent metal components and their relationships: shanks, shoulders, baskets,
bezels, rails, prongs, decorative branches, links and repeated settings. Represent
gemstone arrangements as individual settings and, where appropriate, rows, paths
or surface patterns. Each category needs suitable geometry and placement adapters.

Store explicit image coordinates, camera models, object/component frames, units,
reconstruction transforms and the evidence behind each value. Support multiple
photographs and measured references. Unknown depth, physical size and hidden
components must stay unknown or be labelled as design assumptions.

**Acceptance evidence:** the blueprint and fitted structural geometry reproduce the
visible component arrangement for materially different inputs. Unsupported structures
are reported rather than silently represented by the same generic ring.

### Faithful metal-only evidence and reconstruction

Complete gemstone removal and, when needed, controlled reconstruction of metal
occluded by gemstones. Preserve actual openings and supporting features. Distinguish
the empty seat from metal inferred behind a stone. Archive original inputs, masks,
processed conditioning images and the reasoning behind inferred geometry.

Use additional real views of the same piece where available. Generated views must
share a consistent fitted structure and camera model, with inferred regions labelled.
Benchmark reconstruction candidates for the structural requirements before choosing
a model or conditioning method. A visually plausible image edit can still describe
incorrect hidden metal; a successful neural call can still fill a required cavity.

**Acceptance evidence:** gemstone appearance is excluded without unacceptable loss
of prongs, rims or rails, and the resulting 3D candidate preserves the required metal
silhouette, openings and connections. Residual fused stone geometry is detected or
rejected before assembly.

### Gemstone CAD and curved-surface placement

Complete a reviewed library of gemstone geometry with explicit crown, girdle,
pavilion, table and facet parameters appropriate to each supported cut. Preserve
each stone's identity, size, orientation, color and setting association. Facet
parameters inferred from a cut classification are not recovered measurements of
the photographed stone.

Register the reconstructed metal to its cameras and available scale references.
Locate each corresponding setting and fit each stone to its actual 3D surface.
For curved rows, use an arrangement path, local tangent, surface normal and
orientation around that normal. Check spacing, penetration and overlaps. Retain
uncertainty and persistent user corrections throughout these operations.

**Acceptance evidence:** separate stones align with their settings from multiple
views, follow curved surfaces correctly and match measured references within the
tolerances defined for the declared output class. Screen position alone is not a
validated 3D position.

### Critical metal engineering

For manufacturing output, the metal must also enter dimension-controlled validation
and, where required, CAD refinement. Generating only the gemstones in CAD does not
establish that neural prongs, seats, bezels or load-bearing metal are suitable.

Establish process-specific requirements with a jewelry CAD/manufacturing specialist.
Use an appropriate geometry kernel and checking tools to evaluate or rebuild
critical features. CadQuery/OpenCascade are possible components, not an integrated
or validated solution in the current application.

**Acceptance evidence:** approved units and dimensions; suitable wall/prong/seat
geometry; documented clearance, retention and contact; acceptable topology and
connections; and review against the intended manufacturing process. Numerical
tolerances must come from that process and supporting evidence, not generic defaults.

### Rendering and export

Validate geometry independently of presentation. Use suitable metal finishes,
lighting and gemstone materials without suggesting that appearance proves physical
composition, actual facet angles or engineering quality.

Keep source neural geometry, corrected metal, separate gemstone components and final
assembly manifests identifiable. Verify units and transforms, reopen exports in an
independent viewer, and test material portability. Provide a declared manufacturing
format only when that format and its geometry have passed the relevant acceptance
checks. A saved preview GLB does not confer manufacturing approval.

### Operational reliability and resource accounting

Replace the dependence on an interactive notebook with an appropriate durable GPU
execution service for a deployed product. Persist jobs and stage artifacts, define
interruption recovery and cancellation behavior, isolate projects, monitor worker
health and make failures visible. Preserve authentication, input validation and
revision/checksum checks. No service provider is selected by this document.

Cache stages by their actual inputs and implementation versions. Invalidate dependent
results when masks, geometry or placements change. Record actual provider token usage,
GPU execution, transfer costs, failures and cache hits when those measurements are
available. Do not invent chat token totals or claim resource savings without evidence.

## 7. Meaning of production-grade output

| Requirement | Production visual asset | Manufacturing-approved output |
|---|---|---|
| Design fidelity | Matches the declared visible design to measured visual acceptance criteria. | Also meets dimensional and functional requirements for the approved design. |
| Gemstones | Individually identified, independently editable and correctly arranged; unresolved stones are visible to the reviewer. | Verified sizes, placement, seating and retention against available measurements. |
| Metal | Appropriate topology and preserved visible structure, without unintended gemstone duplicates. | Suitable thicknesses, connections, settings and process-specific engineering details. |
| Scale and hidden geometry | Assumptions are disclosed; inferred regions remain identifiable. | Manufacturing-relevant dimensions and inferred decisions are verified or approved. |
| Materials | Convincing presentation with tested export behavior. | Rendering remains separate from alloy/process specifications and mechanical approval. |
| Acceptance | Held-out visual/geometry evaluation and independent export checks. | Geometry checks, specialist review and physical prototype/process validation. |

Only accepted, declared design families should be advertised as supported. Other
inputs may receive a clearly labelled concept preview, request for additional
evidence or unsupported result. The system must not silently downgrade the requested
quality level or label every completed job production-ready.

## 8. Completion criteria

The intended architecture is complete for a declared jewelry family only when the
following work together on representative held-out examples:

1. Visible stone and metal analysis is measured, reviewable and traceable.
2. The structural blueprint and conditioning describe the actual uploaded item.
3. Metal reconstruction preserves required supports and openings without leaving
   unintended gemstone geometry.
4. Separate CAD gemstones have valid geometry and evidence-based placement.
5. Registration, scale, spacing, collisions and setting alignment are evaluated.
6. The final assembly passes the acceptance criteria for its declared output class.
7. Exports preserve component identity, units and corrections and reopen correctly.
8. Job execution, failure recovery, persistence and resource accounting function
   reliably across uploads and projects.

Manufacturing approval additionally requires measured evidence, appropriate
engineering review and physical/process validation. Any failed or unresolved
criterion remains visible in the result and blocks the corresponding approval.

The decisive proof is a measured end-to-end reconstruction across varied designs.
Additional UI polish, a larger triangle count, one successful image or a passing
software test suite cannot establish that proof by themselves.

## 9. Source files and preserved evidence

- [Product requirements](PRD.md): original product intent; its historical scope is
  distinct from the broader target described here.
- [Implementation history](IMPLEMENTATION_STATUS.md) and
  [recorded Colab results](COLAB_PRO_RESULTS.md): completed experiments and limits.
- [Current Colab workflow](COLAB_PRO_WORKFLOW.md): notebook, caching and relay behavior.
- [Procedural solitaire evidence](PRESENTABLE_SOLITAIRE.md): presentation-specific
  implementation, exports and engineering limitations.
- [Testing strategy](TESTING_STRATEGY.md) and [work log](WORK_LOG.md).
- `apps/web/src/lib/vision.ts`, `lab-schema.ts`, `proxy.ts` and `mask-quality.ts`:
  current analysis, representation, proxy and contour guard.
- `apps/web/src/lib/assembly.ts` and `solitaire.ts`: independent gemstones and the
  limited procedural presentation model.
- `scripts/colab/trellis_worker.py`: actual neural conditioning and inference path.
- `scripts/utilities/colab_relay.py`, `relay_queue.py` and `start-colab.mjs`:
  current laptop-to-notebook transfer and queue dispatch.
- `artifacts/web-lab/`: original studies, jobs, processed inputs and neural outputs.
- `artifacts/presentable-solitaire/`: presentation image, assembly/metal-only GLBs
  and export validation report.
- `artifacts/sample-review/`: contact sheet and source image index.

This document records development state and acceptance requirements. Subsequent
implementation and newly measured results belong in the work log and owning
evidence files, with this snapshot updated when its conclusions change.
