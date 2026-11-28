# API specification — proposed, not implemented

Follow PRD §11 through Next.js Route Handlers. Validate every request at runtime. Resolve opaque session/artifact IDs on the server; reject client paths and cross-session references. Use decoded image signatures plus dimension/size limits, not extension alone. Defaults and numeric upload/retention/time limits must be explicit configuration before upload implementation.

| Public endpoint | Input / result | Boundary |
| --- | --- | --- |
| POST /api/sessions | create isolated session → sessionId | local metadata store |
| POST /api/sessions/:id/images | multipart JPEG/PNG/WEBP → image IDs and metadata | immutable originals; quality report |
| POST /api/analyze | sessionId, image IDs → blueprint ID/revision, gemstone count | Gemini + detection/segmentation adapters |
| POST /api/blueprint/validate | untrusted blueprint → schema/semantic errors and warnings | Zod; separate assembly-readiness check |
| POST /api/proxy/generate | sessionId, blueprint revision → proxy ID, four view IDs/camera metadata | TypeScript proxy + common renderer |
| POST /api/reconstruction/jobs | sessionId, view IDs, seed, mode → 202 queued job | authenticated remote adapter |
| GET /api/reconstruction/jobs/:id | job ID → status, progress, versions, artifacts, error | persistent status; no cached-success substitution |
| POST /api/assembly | blueprint revision, metal artifact → assembly revision + validation | procedural gemstones/prongs/seats |
| POST /api/export | sessionId, latest assembly revision, format → artifact | GLB; STL only after validation |

Job states: queued → processing → completed/failed/cancelled. Terminal states are immutable. Retries create an attempt with preserved prior failure; timeouts and retries are bounded. Blueprint updates produce new revisions. Corrections may use a future PATCH blueprint endpoint; it is not implemented or frozen here.

Errors use an envelope containing code, safe message, retryable flag, job/session ID where applicable. Proposed codes include INVALID_IMAGE, QUALITY_REJECTED, INVALID_BLUEPRINT, UNSUPPORTED_MODE, GPU_UNAVAILABLE, INFERENCE_TIMEOUT, INFERENCE_FAILED, STALE_ASSEMBLY, and VALIDATION_FAILED. No secrets or host filesystem paths appear in client errors.

Private worker proposal: GET /health, GET /capabilities, POST /jobs, GET /jobs/:id, and POST /jobs/:id/cancel. The adapter exposes `reconstructMetalMultiView(images, options)` and returns mesh artifacts, actual model identity, preprocessing/sampler settings, duration and structured failure. Public browsers never receive the worker token. Capabilities must reflect the deployed Python class and successful mode probes; the official repository alone is insufficient.
