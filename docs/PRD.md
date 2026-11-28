# PRODUCT REQUIREMENTS DOCUMENT (PRD)

# Jewelry Vision-to-CAD Reconstruction Engine

**Product:** Royal Brilliance – AI Jewelry Reconstruction  
**Document Version:** 1.0  
**Status:** Proposed – Ready for Development  
**Development Platform:** OpenAI Codex  
**Prototype Duration:** 14 Calendar Days  
**Initial Product Category:** Rings  
**Primary Reconstruction Model:** Microsoft TRELLIS v1  
**Vision Model:** Google Gemini Vision  
**Rendering Engine:** Three.js  
**CAD Engine:** Parametric procedural geometry  
**Primary Output:** GLB  
**Secondary Output:** STL (subject to mesh validation)

---

# 1. EXECUTIVE SUMMARY

## 1.1 Product Overview

Jewelry Vision-to-CAD is an AI-assisted 3D jewelry reconstruction system designed to convert two-dimensional jewelry photographs into structured, customizable 3D jewelry models.

The central idea is to separate the reconstruction of a jewelry piece into two independent but connected processes:

1. **Metal Structure Reconstruction:** Reconstruct the physical metal structure of a ring, including its shank, shoulders, head, gallery, prongs, supporting structures and other metal details using multi-view-conditioned TRELLIS v1.
2. **Gemstone Reconstruction:** Detect, classify, measure and position each individual gemstone through a dedicated vision and parametric CAD pipeline.

The resulting metal mesh and gemstone placement blueprint are combined using a procedural CAD assembly system.

The objective is to avoid asking a general-purpose image-to-3D model to reconstruct metal, transparent diamonds, complex reflections, sharp gemstone facets and precise mechanical structures simultaneously.

Instead, each component has a dedicated responsibility.

## 1.2 Core Product Vision

A user uploads a photograph of a diamond ring.

The system:

- Understands the ring's design.
- Separates metal and gemstones.
- Identifies every visible gemstone.
- Extracts structural information.
- Builds a structured jewelry blueprint.
- Creates consistent multi-view reconstruction images.
- Reconstructs the metal structure using TRELLIS.
- Preserves individual gemstone positions.
- Reconstructs the gemstones using parametric CAD.
- Rebuilds or refines functional settings and prongs.
- Combines the components into one interactive 3D model.

The final model can be viewed, customized and exported.

## 1.3 Main Product Objective

**Generate a recognizable 3D representation of the uploaded ring while independently preserving the position, dimensions, shape and orientation of every detected gemstone.**

The system must support both:

- Single gemstone rings.
- Multi-gemstone rings containing halo stones, shoulder stones, pavé arrangements and other complex placements.

The first prototype will focus on diamond rings rather than all jewelry categories.

---

# 2. PROBLEM STATEMENT

Existing image-to-3D models are not specifically designed for precision jewelry reconstruction.

When a jewelry photograph is supplied directly to a general-purpose 3D model, several problems can occur:

1. Diamond facets become rounded or distorted.
2. Transparent gemstones are incorrectly interpreted.
3. Metal and gemstones merge into one geometry.
4. Prongs become melted, incomplete or disconnected.
5. Multiple small diamonds are reconstructed as textured regions.
6. The ring's hidden geometry is not accurately represented.
7. The generated mesh has no guaranteed physical dimensions.
8. Individual gemstones cannot be independently customized.

Training a dedicated 3D generative model could address some of these limitations, but it introduces dataset requirements, GPU costs, model-training complexity and additional development time.

This project proposes an alternative:

**Use visual intelligence to decompose the jewelry design, neural reconstruction to generate the organic metal structure, and parametric CAD to reconstruct individual gemstones and critical mechanical components.**

This hybrid approach will be tested before considering model fine-tuning.

---

# 3. PRODUCT GOALS

## 3.1 Primary Goals

| ID | Goal | Description |
|---|---|---|
| G01 | Image understanding | Understand jewelry architecture from reference photographs. |
| G02 | Component separation | Separate metal, gemstones and background. |
| G03 | Multi-stone detection | Identify individual gemstones and assign unique identifiers. |
| G04 | Blueprint generation | Generate structured 3D and CAD-oriented metadata. |
| G05 | Multi-view reconstruction | Prepare consistent views for TRELLIS. |
| G06 | Metal reconstruction | Reconstruct the ring's metal-only structure. |
| G07 | Gemstone placement | Preserve the spatial location of each gemstone. |
| G08 | CAD assembly | Generate and position diamonds and functional settings. |
| G09 | Interactive visualization | Display the completed jewelry model in Three.js. |
| G10 | Export | Produce a downloadable GLB and, where validated, STL. |

## 3.2 Secondary Goals

- Support multiple reference photographs.
- Allow users to correct gemstone positions.
- Allow users to adjust uncertain dimensions.
- Support automatic ring orientation.
- Support different diamond cuts.
- Preserve the original design while allowing customization.
- Provide confidence scores for detected components.

## 3.3 Non-Goals for the Initial Prototype

The following are explicitly excluded from the 14-day scope:

- Training TRELLIS from scratch.
- Fine-tuning TRELLIS.
- Building a proprietary foundation model.
- Complete manufacturing certification.
- Full STEP/IGES CAD export.
- User authentication and subscription management.
- Payment integration.
- Full necklace, bracelet and earring reconstruction.
- Guaranteed recovery of hidden geometry from one photograph.
- Automatic production-ready casting approval.

---

# 4. TARGET USERS

## 4.1 Jewelry Designers

Upload reference designs and obtain an initial 3D representation without manually constructing every component.

## 4.2 Jewelry CAD Engineers

Use reconstructed models as a starting point for parametric correction and detailed CAD work.

## 4.3 Bespoke Jewelry Businesses

Create interactive design previews from customer-provided reference photographs.

## 4.4 Internal Development and Evaluation Users

Evaluate reconstruction quality, correct gemstone positions and compare generated geometry with reference designs.

---

# 5. SYSTEM ARCHITECTURE

## 5.1 High-Level Architecture

The system consists of six primary layers.

### Layer 1: Image Input and Preprocessing

Responsibilities:

- Accept reference photographs.
- Validate image formats.
- Resize and normalize images.
- Detect image orientation.
- Remove irrelevant backgrounds when appropriate.
- Preserve original images.
- Support one or multiple reference images.

Supported initial formats:

- JPEG
- JPG
- PNG
- WEBP

### Layer 2: Vision Intelligence

Responsibilities:

- Jewelry classification.
- Metal segmentation.
- Gemstone detection.
- Individual gemstone segmentation.
- Diamond shape classification.
- Structural component identification.
- Dimension estimation.
- Confidence estimation.

Primary model: Gemini Vision.

Additional segmentation and detection models may be integrated if required.

### Layer 3: Jewelry Blueprint Engine

Responsibilities:

- Convert vision outputs into structured data.
- Establish a local coordinate system.
- Store individual gemstone positions.
- Store metal component information.
- Track uncertainty and confidence.
- Validate the blueprint.
- Prepare reconstruction inputs.

This layer is the central source of truth for the complete pipeline.

### Layer 4: Neural Metal Reconstruction

Responsibilities:

- Generate a consistent metal-only multi-view image set.
- Submit the images to TRELLIS.
- Generate a 3D metal mesh.
- Extract and normalize the resulting geometry.
- Preserve the original reconstruction output.

### Layer 5: Parametric CAD and Geometry Fusion

Responsibilities:

- Generate gemstone geometry.
- Calculate gemstone placement.
- Generate seats and prongs.
- Rebuild critical metal structures where necessary.
- Align and assemble all components.
- Validate the final model.

### Layer 6: Visualization and Export

Responsibilities:

- Render the completed model in Three.js.
- Support camera controls.
- Allow parameter adjustments.
- Display metal and gemstones independently.
- Export GLB.
- Provide validated STL export when available.

---

# 6. COMPLETE USER WORKFLOW

## Step 1: Reference Image Upload

The user uploads:

- One jewelry photograph, or
- Multiple photographs of the same jewelry piece.

The system creates a unique reconstruction session.

Initial session information:

- Session ID.
- Original image.
- Image dimensions.
- MIME type.
- Number of reference views.
- Upload timestamp.

The original reference image must remain unchanged.

## Step 2: Image Quality Assessment

Before reconstruction, inspect:

- Image resolution.
- Object visibility.
- Background complexity.
- Lighting conditions.
- Motion blur.
- Occlusion.
- Whether the ring is fully visible.

Return a quality report.

If the image is unsuitable, request another photograph instead of silently proceeding.

## Step 3: Jewelry Analysis

Gemini Vision identifies:

### Ring structure

- Ring category.
- Ring style.
- Shank profile.
- Band width.
- Band thickness.
- Shoulder design.
- Head structure.
- Gallery structure.
- Metal type.
- Visible decorative elements.

### Gemstone information

- Total visible gemstone count.
- Individual gemstone boundaries.
- Gemstone cut.
- Approximate dimensions.
- Main stone identification.
- Accent stone identification.
- Arrangement type.
- Orientation.
- Setting type.

Every gemstone must receive a unique identifier.

Example:

- G001: Center stone.
- G002: Left shoulder stone.
- G003: Right shoulder stone.
- G004–G009: Halo stones.

## Step 4: Component Segmentation

Produce separate masks for:

1. Background.
2. Metal structure.
3. Main gemstone.
4. Individual accent gemstones.
5. Other decorative elements.

Important requirement:

The segmentation process must not remove the metal supporting the gemstone.

For example, when removing the center diamond, preserve:

- Prongs.
- Basket.
- Collet.
- Gallery rails.
- Supporting metal.
- Stone seat where visible.

If a gemstone overlaps a prong in the photograph, the system must not automatically erase the prong.

The segmentation output should include confidence and correction capability.

## Step 5: Jewelry Blueprint Generation

The vision pipeline produces a structured blueprint.

The blueprint must contain:

- Ring dimensions.
- Coordinate system.
- Metal components.
- Gemstone collection.
- Gemstone dimensions.
- Gemstone positions.
- Gemstone rotations.
- Setting information.
- Confidence scores.
- Source image references.
- Estimated versus measured dimension flags.

All spatial data must use one consistent coordinate system.

## Step 6: Proxy Geometry Generation

Before TRELLIS reconstruction, create an approximate 3D proxy.

The proxy provides a common geometric reference for multiple views.

The proxy may contain:

- Ring shank.
- Head.
- Gallery.
- Approximate prongs.
- Approximate setting geometry.

It does not need to be visually perfect.

Its primary responsibility is to provide consistent orientation and proportions.

## Step 7: Multi-View Image Generation

Generate views from the same proxy object.

Required views:

1. Front.
2. Side.
3. Top.
4. Rear.

Optional views:

5. Front-left perspective.
6. Front-right perspective.

Requirements:

- Same geometry in every view.
- Consistent camera conventions.
- Consistent scale.
- Consistent orientation.
- Neutral background.
- Metal-only reconstruction target.
- No visible gemstones in the metal reconstruction images.

Do not independently hallucinate each view using an image-generation model.

Render views from the same proxy wherever possible.

If a proxy view contains an inferred hidden structure, mark it as inferred rather than observed.

## Step 8: TRELLIS Metal Reconstruction

The reconstruction service receives the consistent metal-only views.

Use the existing Microsoft TRELLIS v1 multi-image pipeline if supported by the deployed version.

The implementation must explicitly verify:

- The installed model version.
- `run_multi_image()` availability.
- Image preprocessing requirements.
- Multi-image mode.
- Supported output formats.
- GPU requirements.
- Actual inference results.

Test both supported modes:

- `stochastic`
- `multidiffusion`

Do not assume one mode is better without benchmarking.

The generated mesh should contain the metal structure only.

The mesh may visually include prongs, gallery structures and supporting components.

The AI mesh is not automatically considered manufacturing-ready.

## Step 9: Metal Mesh Processing

After TRELLIS returns a mesh:

- Validate file format.
- Check geometry bounds.
- Normalize orientation.
- Estimate ring-hole axis.
- Detect disconnected components.
- Check mesh density.
- Check invalid vertices.
- Preserve the original mesh.
- Create a normalized working copy.

The system must not automatically delete geometry merely because it resembles a gemstone.

Use the blueprint and component masks to guide classification.

## Step 10: Gemstone Reconstruction

The gemstone placement blueprint becomes the authoritative source for gemstone placement.

For each gemstone:

1. Generate the appropriate diamond geometry.
2. Select the correct cut.
3. Calculate dimensions.
4. Calculate the center position.
5. Calculate orientation.
6. Generate the corresponding seat.
7. Generate or adjust supporting prongs.
8. Check the gemstone-to-setting relationship.

Supported initial diamond cuts:

- Round brilliant.
- Princess.
- Emerald.
- Oval.
- Cushion.
- Pear.
- Radiant.
- Marquise.
- Asscher.
- Heart.

The initial prototype should prioritize round brilliant stones.

## Step 11: Metal and CAD Fusion

Combine:

- TRELLIS metal mesh.
- CAD-generated diamond geometry.
- CAD-generated or refined prongs.
- Stone seats.
- Gallery support geometry.

### Important prong strategy

TRELLIS reconstructs the visible prong design and approximate shape.

The CAD engine validates and, where necessary, replaces or refines the functional prongs.

The system should preserve the original prong arrangement while ensuring that the final prongs correspond to the selected gemstone dimensions.

Use the existing elastic deformation concept to adapt the mounting geometry when the gemstone changes.

Do not assume an AI-generated prong is structurally valid.

## Step 12: Final Visualization

Display the final assembly in Three.js.

The model should contain independently identifiable groups:

- Metal.
- Main gemstone.
- Accent gemstones.
- Prongs.
- Settings.

Support:

- Rotation.
- Zoom.
- Pan.
- Reset camera.
- Component visibility.
- Diamond highlighting.
- Metal material selection.

## Step 13: Export

Primary export:

- GLB.

Secondary export:

- STL, after appropriate mesh validation.

The export must represent the latest configuration, not a previous cached model.

---

# 7. TECHNICAL REQUIREMENTS

## 7.1 Vision Model

Primary integration: Google Gemini through the official SDK.

Responsibilities:

- Image understanding.
- Jewelry classification.
- Blueprint generation.
- Component interpretation.
- Uncertainty reporting.

Do not depend on one fixed model name without checking current model availability.

Model selection must be configurable through server-side environment variables.

## 7.2 Segmentation and Detection

The architecture must support pluggable segmentation and detection models.

Potential components:

- SAM 2 or another compatible segmentation model.
- Grounding DINO or another object detection model.
- Classical image processing for masks and contours.
- Gemini for semantic interpretation.

Do not assume a general-purpose segmentation model can automatically distinguish every tiny diamond from reflective metal.

For the prototype, use a hybrid process:

1. Vision-based identification.
2. Segmentation assistance.
3. Per-stone detection.
4. Confidence checks.
5. Optional manual correction.

## 7.3 TRELLIS

Primary model: Microsoft TRELLIS v1.

The system should implement an inference adapter so the application is not tightly coupled to one model implementation.

Example interface:

`reconstructMetalMultiView(images, options)`

The adapter should return:

- Mesh file.
- Reconstruction metadata.
- Generation settings.
- Processing time.
- Model version.
- Status.
- Error details.

The actual server must expose the multi-image functionality explicitly.

If multi-image reconstruction is unavailable or unstable, use a controlled fallback and record the limitation.

## 7.4 CAD Engine

The CAD engine should support:

- Parametric ring shank generation.
- Parametric head generation.
- Gemstone geometry.
- Stone placement.
- Prong generation.
- Elastic deformation.
- Mesh assembly.
- Geometry validation.

Reuse compatible algorithms from the earlier Royal Brilliance project after inspecting their dependencies and licenses.

Do not copy old modules blindly.

## 7.5 Rendering

Use Three.js.

Maintain separate scene groups for metal and gemstones.

The existing diamond shader can be selectively reused if compatible.

The rendering pipeline should not be responsible for manufacturing geometry validation.

---

# 8. DATA MODEL AND BLUEPRINT SPECIFICATION

The blueprint is the most important shared data structure in the application.

Suggested TypeScript structure:

```ts
type Vec3 = [number, number, number];

type ConfidenceValue = {
  score: number;
  source: "observed" | "estimated" | "inferred";
};

type GemstoneBlueprint = {
  id: string;
  role: "center" | "halo" | "shoulder" | "pave" | "accent";
  cut: string;

  dimensionsMm: {
    length: number;
    width: number;
    depth?: number;
  };

  positionMm: Vec3;
  rotationDeg: Vec3;

  settingType: string;
  seatRequired: boolean;

  confidence: ConfidenceValue;
};

type MetalComponent = {
  id: string;
  type:
    | "shank"
    | "shoulder"
    | "head"
    | "gallery"
    | "prong"
    | "rail"
    | "seat"
    | "decorative";

  geometrySource: "trellis" | "cad" | "manual";
  confidence: ConfidenceValue;
};

type JewelryBlueprint = {
  schemaVersion: string;
  sessionId: string;

  category: "ring";
  units: "mm";

  coordinateSystem: {
    origin: string;
    axes: string;
    handedness: "right";
  };

  ring: {
    innerDiameterMm?: number;
    bandWidthMm?: number;
    bandThicknessMm?: number;
    profile?: string;
    metalType?: string;
  };

  metalComponents: MetalComponent[];

  gemstones: GemstoneBlueprint[];

  reconstruction: {
    inputImageCount: number;
    proxyGenerated: boolean;
    multiviewReady: boolean;
  };

  validation: {
    errors: string[];
    warnings: string[];
  };
};
```

This is a starting schema, not a final fixed contract.

The schema must be validated with Zod or an equivalent runtime validator.

## 8.1 Coordinate System Rules

Use a single right-handed local coordinate system.

All dimensions must be expressed in millimetres.

The coordinate origin must be explicitly defined and consistently applied.

Gemstone positions must refer to the same coordinate frame used by the final assembled ring.

Do not mix:

- Image pixel coordinates.
- Normalized image coordinates.
- Proxy coordinates.
- TRELLIS mesh coordinates.
- CAD local coordinates.

Define explicit transformations between them.

## 8.2 Gemstone Placement Accuracy

Each gemstone must have:

- Unique ID.
- Position.
- Rotation.
- Dimensions.
- Cut.
- Setting type.
- Confidence.
- Source evidence.

For dense pavé designs, individual stones must be represented separately wherever they can be detected reliably.

If a stone cannot be identified confidently, flag it for correction instead of silently omitting it.

---

# 9. FUNCTIONAL REQUIREMENTS

| ID | Requirement | Priority |
|---|---|---|
| FR-001 | Upload one reference image | P0 |
| FR-002 | Support multiple images of the same ring | P1 |
| FR-003 | Validate image quality | P0 |
| FR-004 | Analyse jewelry using Gemini | P0 |
| FR-005 | Detect metal regions | P0 |
| FR-006 | Detect individual gemstones | P0 |
| FR-007 | Generate structured blueprint | P0 |
| FR-008 | Generate a 3D proxy | P0 |
| FR-009 | Render consistent multi-view images | P0 |
| FR-010 | Submit multi-view images to TRELLIS | P0 |
| FR-011 | Return metal-only GLB | P0 |
| FR-012 | Generate individual CAD diamonds | P0 |
| FR-013 | Generate and refine functional prongs | P0 |
| FR-014 | Assemble final jewelry model | P0 |
| FR-015 | Display final model in Three.js | P0 |
| FR-016 | Export GLB | P0 |
| FR-017 | Export validated STL | P1 |
| FR-018 | Allow manual gemstone position correction | P1 |
| FR-019 | Support all ten gemstone cuts | P2 |
| FR-020 | Save project history | P2 |

---

# 10. NON-FUNCTIONAL REQUIREMENTS

## 10.1 Reliability

- Failed AI requests must return meaningful errors.
- Inference failures must not be presented as successful cached reconstructions.
- Original uploaded files must be preserved.
- Each reconstruction session must have isolated data.
- Long-running GPU operations must have explicit timeouts and status tracking.

## 10.2 Performance

The prototype should:

- Avoid unnecessary duplicate inference calls.
- Cache intermediate results per session.
- Avoid rebuilding the complete Three.js scene when only a gemstone changes.
- Process images at controlled resolutions.
- Limit simultaneous GPU jobs based on available VRAM.

No strict inference-time guarantee is made before benchmarking the actual GPU.

## 10.3 Security

- Keep Gemini API keys server-side.
- Keep GPU endpoint credentials server-side.
- Validate uploaded files.
- Limit upload sizes.
- Do not trust client-supplied file paths.
- Use isolated temporary directories.
- Remove temporary data according to configured retention rules.

## 10.4 Maintainability

- Separate vision, blueprint, reconstruction and CAD services.
- Use typed request and response schemas.
- Keep the TRELLIS implementation behind an adapter.
- Maintain reproducible test cases.
- Record model versions and generation parameters.

---

# 11. API SPECIFICATION

The following endpoints are proposed for the new application.

## 11.1 POST /api/sessions

Creates a reconstruction session.

Response:

```json
{
  "sessionId": "session_001",
  "status": "created"
}
```

## 11.2 POST /api/sessions/:id/images

Uploads one or more reference photographs.

Response:

```json
{
  "sessionId": "session_001",
  "imageCount": 4,
  "status": "uploaded"
}
```

## 11.3 POST /api/analyze

Runs jewelry vision analysis.

Response:

```json
{
  "sessionId": "session_001",
  "status": "completed",
  "blueprintId": "blueprint_001",
  "gemstoneCount": 13
}
```

## 11.4 POST /api/blueprint/validate

Validates the structured blueprint.

Returns:

- Schema errors.
- Missing dimensions.
- Low-confidence components.
- Coordinate errors.
- Reconstruction warnings.

## 11.5 POST /api/proxy/generate

Creates an approximate parametric 3D proxy and its multi-view renders.

Response:

```json
{
  "sessionId": "session_001",
  "status": "completed",
  "views": [
    "front",
    "side",
    "top",
    "rear"
  ]
}
```

## 11.6 POST /api/reconstruction/jobs

Starts TRELLIS reconstruction.

Response:

```json
{
  "jobId": "job_001",
  "status": "queued"
}
```

## 11.7 GET /api/reconstruction/jobs/:id

Returns:

- Job status.
- Processing progress.
- Model version.
- Generated mesh location.
- Error details.

Statuses:

`queued`, `processing`, `completed`, `failed`, `cancelled`.

## 11.8 POST /api/assembly

Combines the metal mesh and gemstone CAD geometry.

Response:

```json
{
  "sessionId": "session_001",
  "status": "completed",
  "gemstoneCount": 13,
  "assemblyValidation": {
    "valid": true,
    "warnings": []
  }
}
```

## 11.9 POST /api/export

Exports the completed assembly.

Supported formats:

- GLB.
- STL when validated.

---

# 12. USER INTERFACE REQUIREMENTS

## 12.1 Main Screen

The initial application should contain:

- Jewelry image upload.
- Optional multiple image upload.
- Reference image preview.
- Start reconstruction button.
- Processing status.

## 12.2 Reconstruction Progress

Display clear stages:

1. Uploading.
2. Analysing jewelry.
3. Detecting gemstones.
4. Preparing metal structure.
5. Generating multi-view images.
6. Reconstructing metal.
7. Building CAD gemstones.
8. Assembling final model.
9. Validating geometry.
10. Completed.

## 12.3 Blueprint Review Screen

Show:

- Ring type.
- Metal structure.
- Detected gemstone count.
- Individual gemstone list.
- Estimated dimensions.
- Confidence levels.
- Missing or uncertain components.

Allow manual correction of gemstone positions and dimensions.

## 12.4 3D Viewer

The viewer should support:

- Interactive rotation.
- Zoom.
- Pan.
- Component visibility.
- Metal material preview.
- Gemstone highlighting.
- Reset camera.
- Export.

The initial design should be clean and functional. Do not spend prototype time on elaborate branding animations.

---

# 13. GEOMETRY VALIDATION

The final assembly must be checked independently of visual appearance.

## 13.1 Metal Validation

Check:

- Empty geometry.
- Invalid vertices.
- NaN and Infinity.
- Degenerate triangles.
- Disconnected components.
- Mesh orientation.
- Bounding dimensions.
- Ring-hole continuity.
- Potential self-intersections where supported.

## 13.2 Gemstone Validation

Check:

- Valid gemstone geometry.
- Correct dimensions.
- Correct cut.
- Position within the expected setting.
- Orientation.
- No unintended overlap with other gemstones.

## 13.3 Setting and Prong Validation

Check:

- Prong count.
- Prong location.
- Prong-to-stone relationship.
- Seat position.
- Mount alignment.
- Missing supporting geometry.

## 13.4 Assembly Validation

Return:

- Errors.
- Warnings.
- Measurements.
- Validation status.

A visually successful reconstruction must not automatically be labelled manufacturing-ready.

---

# 14. ACCURACY AND BENCHMARKING

The project must measure reconstruction quality rather than relying only on visual judgement.

## 14.1 Metal Reconstruction Metrics

- Silhouette similarity.
- Ring-hole circularity.
- Band width deviation.
- Band thickness deviation.
- Head alignment.
- Mesh completeness.
- Surface deviation against known reference geometry, where available.

## 14.2 Gemstone Detection Metrics

- Detection precision.
- Detection recall.
- Missed stone count.
- Duplicate stone count.
- Correct cut classification.
- Correct role classification.

## 14.3 Gemstone Placement Metrics

- Centre-position error in millimetres.
- Orientation error.
- Diameter estimation error.
- Relative spacing error.
- Setting alignment.

## 14.4 Initial Prototype Targets

These are proposed engineering targets, not guaranteed capabilities.

| Metric | Initial target |
|---|---|
| Main gemstone detection | All clearly visible main stones |
| Multi-stone detection recall | At least 95% on the selected unobstructed test set |
| Metal structure | Recognizable ring structure with continuous main shank |
| Gemstone placement | Within 0.5 mm on a calibrated benchmark |
| CAD assembly | No missing expected gemstones |
| Prong generation | All expected functional prongs generated |
| GLB export | Opens successfully in an external viewer |

For single-view photographs, hidden geometry and exact physical dimensions must remain explicitly uncertain.

The benchmark must include known reference dimensions and manually verified gemstone positions.

---

# 15. DATASET AND TEST CASES

The first prototype should use a small, controlled benchmark.

## Test Case A: Solitaire Ring

- One center diamond.
- Simple shank.
- Four or six prongs.
- Standard setting.

Purpose: Validate the complete workflow.

## Test Case B: Halo Ring

- One center diamond.
- Multiple surrounding diamonds.
- Continuous halo structure.
- Supporting metal.

Purpose: Validate multi-gemstone detection and placement.

## Test Case C: Shoulder Pavé Ring

- Center diamond.
- Multiple small shoulder stones.
- Repeated placements.
- Metal channels and retention beads.

Purpose: Validate dense gemstone placement.

## Test Case D: Multiple Reference Images

- Front photograph.
- Side photograph.
- Top photograph.

Purpose: Validate multi-image analysis and coordinate consistency.

Each test should preserve:

- Original photographs.
- Blueprint JSON.
- Segmentation masks.
- Proxy renders.
- TRELLIS output.
- Final assembled GLB.
- Validation report.

---

# 16. NEW PROJECT DIRECTORY STRUCTURE

Create a new independent repository.

Suggested name:

`jewelry-vision-to-cad`

Proposed structure:

```text
jewelry-vision-to-cad/
│
├── apps/
│   └── web/
│       ├── src/
│       │   ├── app/
│       │   │   ├── api/
│       │   │   ├── page.tsx
│       │   │   └── layout.tsx
│       │   │
│       │   ├── components/
│       │   │   ├── upload/
│       │   │   ├── blueprint/
│       │   │   ├── configurator/
│       │   │   └── viewer/
│       │   │
│       │   └── lib/
│       │       ├── api/
│       │       └── validation/
│       │
│       └── package.json
│
├── services/
│   ├── vision-service/
│   │   ├── analyzer/
│   │   ├── segmentation/
│   │   ├── gemstone_detection/
│   │   └── schemas/
│   │
│   ├── reconstruction-service/
│   │   ├── trellis/
│   │   ├── preprocessing/
│   │   ├── multiview/
│   │   └── mesh_processing/
│   │
│   └── cad-service/
│       ├── geometry/
│       ├── gemstones/
│       ├── prongs/
│       ├── assembly/
│       └── validation/
│
├── packages/
│   ├── shared-types/
│   ├── blueprint-schema/
│   └── geometry-contracts/
│
├── tests/
│   ├── fixtures/
│   ├── integration/
│   ├── geometry/
│   └── benchmarks/
│
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── API_SPECIFICATION.md
│   ├── DATA_SCHEMA.md
│   ├── TESTING_STRATEGY.md
│   └── IMPLEMENTATION_STATUS.md
│
├── scripts/
│   ├── benchmark/
│   ├── dataset/
│   └── utilities/
│
├── .env.example
├── .gitignore
└── README.md
```

This is a logical separation, not a requirement to deploy three independent microservices during the prototype.

For the 14-day version, the vision and CAD services can initially run as modules within a manageable application architecture. TRELLIS remains a remote GPU worker.

---

# 17. TECHNOLOGY STACK

| Layer | Technology |
|---|---|
| Frontend | Next.js + React + TypeScript |
| 3D Rendering | Three.js |
| Vision Analysis | Gemini API |
| Image Segmentation | SAM 2 or compatible segmentation model |
| Detection | Compatible object detection model |
| Multi-view Reconstruction | Microsoft TRELLIS v1 |
| CAD Geometry | TypeScript procedural CAD |
| Mesh Processing | Three.js utilities and suitable mesh libraries |
| Runtime Validation | Zod |
| API | Next.js Route Handlers |
| GPU Inference | Remote NVIDIA GPU |
| Model Storage | Local prototype storage / cloud object storage |
| Testing | Vitest and integration tests |
| Development Agent | OpenAI Codex |

The precise model versions and dependencies must be pinned after the initial compatibility audit.

---

# 18. 14-DAY IMPLEMENTATION PLAN

The prototype must be delivered in 14 calendar days from the agreed project kickoff.

## Days 1–2: Foundation and TRELLIS Feasibility

Deliverables:

- New repository.
- Initial architecture.
- TRELLIS version verification.
- Multi-image inference verification.
- GPU inference test.
- Original versus metal-only versus multi-view experiment.

Critical acceptance:

At least one metal-only ring reconstruction is generated and inspected.

## Days 3–4: Vision and Blueprint Engine

Deliverables:

- Image upload.
- Gemini analysis.
- Metal/gemstone identification.
- Blueprint schema.
- Individual gemstone IDs.
- Confidence and uncertainty tracking.

Critical acceptance:

A valid JSON blueprint is generated for a solitaire and halo ring.

## Days 5–6: Proxy and Multi-view Pipeline

Deliverables:

- Approximate ring proxy.
- Consistent front, side, top and rear views.
- Metal-only reconstruction images.
- Image metadata.

Critical acceptance:

All views originate from the same proxy and maintain consistent orientation.

## Days 7–8: TRELLIS Integration

Deliverables:

- Multi-image API.
- GPU inference integration.
- Metal-only GLB generation.
- Mesh normalization.
- Reconstruction status and errors.

Critical acceptance:

The generated metal mesh can be loaded into Three.js.

## Days 9–10: Gemstone and Prong CAD

Deliverables:

- Gemstone placement processing.
- Individual diamond generation.
- Seat generation.
- CAD-controlled prongs.
- Elastic deformation integration.
- Component assembly.

Critical acceptance:

The final model contains the expected individual gemstones at their blueprint positions.

## Days 11–12: Frontend Integration

Deliverables:

- Reconstruction progress UI.
- Blueprint review.
- Three.js viewer.
- Component visibility.
- Basic customization.
- GLB export.

Critical acceptance:

A user can upload a photograph and view the assembled model without manually editing source code.

## Days 13–14: Testing and Demonstration

Deliverables:

- Solitaire test.
- Halo or multi-stone test.
- Position corrections.
- Geometry validation.
- GLB export testing.
- Documentation.
- Demonstration recording.

Critical acceptance:

The complete pipeline works end to end for at least one controlled solitaire reference and one multi-stone reference, with limitations documented.

STL export is a stretch goal unless the existing implementation can be reused and validated without jeopardizing the primary workflow.

---

# 19. RISK MANAGEMENT

| Risk | Impact | Mitigation |
|---|---|---|
| TRELLIS multi-view output is inconsistent | High | Run early benchmark; retain single-image fallback |
| Generated proxy introduces inaccurate details | High | Separate observed and inferred geometry |
| Gemstones overlap metal in segmentation | High | Preserve prong masks and allow manual correction |
| Tiny pavé stones are missed | High | Confidence threshold and per-stone review |
| Hidden geometry cannot be inferred | Medium | Use parametric design rules and mark estimates |
| GPU tunnel disconnects | High | Health checks, timeouts and cached intermediate assets |
| CAD assembly produces intersections | High | Geometry validation and controlled assembly |
| Time exceeds 14 days | High | Freeze scope and prioritize the solitaire workflow |
| Existing module dependencies are incompatible | Medium | Port only isolated, tested algorithms |
| Image views contain contradictory geometry | High | Render all synthetic views from one shared proxy |

## 19.1 Fallback Strategy

If multi-view TRELLIS reconstruction does not produce acceptable results:

1. Use the best available single-image reconstruction.
2. Generate the main shank and critical geometry procedurally.
3. Use the vision blueprint to guide the CAD engine.
4. Preserve gemstone placement independently.
5. Deliver a functional hybrid prototype.

The project must not lose the complete 14-day schedule trying to force an experimental reconstruction mode to work.

---

# 20. CODEX DEVELOPMENT REQUIREMENTS

OpenAI Codex will be the primary development agent.

Codex must operate as a senior software engineer and follow these rules:

1. Inspect the repository before changing code.
2. Read the PRD and architecture documentation first.
3. Do not implement the complete system in one large operation.
4. Build one independently testable feature at a time.
5. Maintain strict TypeScript types.
6. Use runtime validation for AI-generated JSON.
7. Never trust model output without validation.
8. Keep API secrets server-side.
9. Avoid unnecessary dependencies.
10. Do not overwrite working geometry algorithms without evidence.
11. Keep original uploaded images and intermediate reconstruction outputs.
12. Record actual inference results.
13. Do not fabricate benchmark results.
14. Do not claim that an export is manufacturing-ready without validation.
15. Update `IMPLEMENTATION_STATUS.md` after every development milestone.

### Required Codex workflow

For every task:

**Step 1 – Inspect**

Identify the relevant modules, dependencies and existing implementation.

**Step 2 – Plan**

Describe the files to create or modify and the intended behavior.

**Step 3 – Implement**

Make the smallest coherent implementation.

**Step 4 – Test**

Run the relevant unit and integration tests.

**Step 5 – Verify**

Inspect the actual result, generated geometry or API response.

**Step 6 – Document**

Record what was completed, what failed and what remains.

Codex must not report an implementation as complete merely because the code was generated.

---

# 21. PROTOTYPE ACCEPTANCE CRITERIA

The prototype will be accepted when the following workflow is demonstrated:

1. Upload a reference photograph of a solitaire diamond ring.
2. Successfully analyse the photograph.
3. Identify the metal and gemstone components.
4. Generate a structured jewelry blueprint.
5. Generate a consistent multi-view proxy.
6. Submit the images to TRELLIS.
7. Generate the metal-only reconstruction.
8. Preserve the prong and mounting design as a visual reference.
9. Generate a separate CAD diamond.
10. Place the diamond using the blueprint.
11. Generate or refine the functional prongs and seat.
12. Assemble the complete jewelry model.
13. Display the result in the 3D viewer.
14. Export the model as GLB.

A second demonstration must use a multi-stone ring and report the detected gemstone count, missed stones, corrected positions and final assembly result.

The prototype must clearly distinguish:

- Observed dimensions.
- Estimated dimensions.
- Inferred hidden geometry.
- Manually corrected dimensions.

---

# 22. FUTURE ROADMAP

After the initial prototype:

### Phase A – Reconstruction Accuracy

- Better multi-view alignment.
- Improved gemstone segmentation.
- Improved hidden geometry inference.
- More reliable metal-only reconstruction.
- Larger reference benchmark.

### Phase B – Advanced Jewelry CAD

- More gemstone cuts.
- Advanced prong structures.
- Detailed galleries.
- Pavé channel reconstruction.
- Complex settings.
- Better physical dimensions.

### Phase C – Manufacturing Integration

- Mesh repair.
- Watertight validation.
- STL export.
- OpenCASCADE integration.
- STEP export.
- External CAD compatibility testing.

### Phase D – AI Improvements

- Domain-specific dataset acquisition.
- Model benchmarking.
- Possible TRELLIS fine-tuning.
- Jewelry-specific reconstruction models.
- Improved 3D coordinate prediction.

### Phase E – Commercial Platform

- Persistent projects.
- Authentication.
- User accounts.
- Cloud storage.
- Project history.
- Customer quotations.
- Order workflows.

---

# 23. FINAL PRODUCT DEFINITION

The Jewelry Vision-to-CAD Reconstruction Engine is an AI-assisted jewelry reconstruction system that separates the visual interpretation of a jewelry design from its physical 3D geometry generation.

Its main innovation is the division of work:

**Gemini and Vision Intelligence**
Understand the jewelry and identify its components.

**Jewelry Blueprint Engine**
Stores the design, dimensions, coordinates and gemstone placement.

**TRELLIS**
Reconstructs the visual metal structure from consistent multi-view images.

**Parametric CAD**
Creates individual diamonds, seats, prongs and dimension-controlled components.

**Geometry Fusion**
Combines the neural metal reconstruction with the CAD-generated components.

**Three.js**
Displays and customizes the final jewelry model.

The system should not depend on training a new generative model to achieve its first working result.

The initial objective is to prove that a pretrained 3D reconstruction model, when guided by structured jewelry analysis and supported by procedural CAD, can produce a more controllable jewelry model than direct image-to-3D generation.

**The ultimate goal is to turn a jewelry photograph into a structured, editable and customizable 3D jewelry design while preserving the original arrangement of every gemstone.**
