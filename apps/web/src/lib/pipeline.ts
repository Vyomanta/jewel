import { z } from 'zod';

export const GateRecordSchema = z.object({
  stage: z.enum(['analysis', 'mask', 'semimount', 'metal3d', 'assembly', 'export']),
  status: z.enum(['checking', 'passed', 'failed', 'inconclusive', 'stale']),
  attempt: z.number().int().min(1).max(20),
  maxAttempts: z.number().int().min(1).max(20),
  score: z.number().min(0).max(10).nullable(),
  defects: z.array(z.string()),
  inputHash: z.string(),
  checkedAt: z.string(),
  proofUrl: z.string().optional(),
  actionTaken: z.string().optional(),
});
export type GateRecord = z.infer<typeof GateRecordSchema>;
export type PipelineGates = Partial<Record<GateRecord['stage'], GateRecord>>;

export function gatePassed(gate: GateRecord | undefined, inputHash?: string): boolean {
  return gate?.status === 'passed' && (!inputHash || gate.inputHash === inputHash);
}

export function requireGate(gate: GateRecord | undefined, label: string, inputHash?: string): void {
  if (!gatePassed(gate, inputHash)) throw new Error(`${label} must pass verification for this exact revision before continuing.`);
}
