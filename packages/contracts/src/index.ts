/** Provisional v1 wire contract; runtime schemas are required before API implementation. */
export type InferenceMode = 'stochastic' | 'multidiffusion';
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type Stage = 'analysis' | 'segmentation' | 'reconstruction' | 'cad' | 'assembly';
export type ArtifactKind = 'image' | 'mask' | 'mesh' | 'glb' | 'stl' | 'parameters' | 'report';
export interface Artifact {
  id: string;
  kind: ArtifactKind;
  /** Opaque storage key, never a client-controlled filesystem path. */
  storageKey: string;
  sha256: string;
  mimeType: string;
}
export interface Evidence<T> {
  value: T | null;
  source: 'user' | 'observed' | 'inferred';
  imageIds: string[];
  /** Model-provided score, not a calibrated probability. */
  confidence: number | null;
  needsReview: boolean;
}
export interface RingAnalysis {
  category: Evidence<'solitaire' | 'unsupported'>;
  prongCount: Evidence<number>;
  stoneShape: Evidence<string>;
  notes: string[];
}
export interface SolitaireParameters {
  units: 'mm';
  innerDiameterMm: number;
  bandWidthMm: number;
  bandThicknessMm: number;
  stoneDiameterMm: number;
  stoneHeightMm: number;
  settingHeightMm: number;
  prongCount: 4 | 6;
  prongDiameterMm: number;
  scaleSource: 'user_measurement' | 'reference_measurement';
}
export interface ReconstructionRequest {
  imageIds: string[];
  mode: InferenceMode | 'single';
  seed: number;
}
export interface Job {
  id: string;
  stage: Stage;
  status: JobStatus;
  artifactIds: string[];
  error: { code: string; message: string; retryable: boolean } | null;
}
export interface WorkerCapabilities {
  implementationCommit: string;
  checkpointRevision: string;
  runMultiImage: boolean;
  modes: InferenceMode[];
}

/** Reject invalid dimensions before crossing a CAD worker boundary. */
export function validateSolitaireDimensions(p: SolitaireParameters): void {
  const dimensions = [p.innerDiameterMm, p.bandWidthMm, p.bandThicknessMm,
    p.stoneDiameterMm, p.stoneHeightMm, p.settingHeightMm, p.prongDiameterMm];
  if (p.units !== 'mm' || dimensions.some(n => !Number.isFinite(n) || n <= 0)) {
    throw new Error('CAD dimensions must be finite positive millimeters');
  }
  if (p.prongCount !== 4 && p.prongCount !== 6) throw new Error('Unsupported prong count');
  if (!['user_measurement', 'reference_measurement'].includes(p.scaleSource)) {
    throw new Error('A measured scale is required');
  }
}
