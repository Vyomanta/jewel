import sharp from 'sharp';
import type {Job, LabSession} from '../lab-schema';
import {HttpError} from '../http';
import {assetUrl, deleteStoreFile, getJob, getSession, hash, readSessionFile, readStoreFile, saveJob, writeSessionFile, writeStoreFile} from '../store';
import {isQuotaExceededError, isTransientVisionFailure, isVisionTimeout} from '../vision-request';
import {primaryEvidence} from './primary-evidence';
import {verifySemimountImage, type SemimountVerificationResult} from './flux-verify';

const chunkSize = 1_800_000;
const maxImageBytes = 12 * 1024 * 1024;
const chunkKey = (job: Job, digest: string, offset: number) => `jobs/semimount-chunks/${job.id}/${digest}/${offset}.bin`;

export async function saveSemimountChunk(job: Job, digest: string, offset: number, data: string) {
  const bytes = Buffer.from(data, 'base64');
  if (offset % chunkSize !== 0 || bytes.length === 0 || bytes.length > chunkSize || offset + bytes.length > maxImageBytes)
    throw new HttpError('Invalid semi-mount image chunk size or offset.', 400);
  await writeStoreFile(chunkKey(job, digest, offset), bytes, 'application/octet-stream');
}

type Evidence = {generationAttempt?: number | undefined; processed?: string | undefined; sha256?: string | undefined; imageBytes?: number | undefined; prompt?: string | undefined};

export async function auditColabSemimount(job: Job, session: LabSession, payload: Evidence) {
  const previous = job.gates?.semimount;
  const inline = payload.processed ? Buffer.from(payload.processed, 'base64') : undefined;
  const digest = inline ? hash(inline) : payload.sha256;
  if (!digest || (payload.sha256 && payload.sha256 !== digest))
    throw new HttpError('Missing semi-mount image or mismatched checksum.', 400);
  const sameImage = previous?.inputHash === digest;
  const repaired = job.residualRepair?.status==='passed' && (previous?.attempt ?? 0) >= 4 && previous?.status==='passed';
  const manuallyApproved = Boolean(
    job.manualSemimountApproval &&
    previous?.status === 'passed' &&
    previous.inputHash === job.manualSemimountApproval.inputHash,
  );
  const resumedApproved = Boolean(
    job.useSemimount &&
    !job.generateOpenSourceSemimount &&
    previous?.status === 'passed' &&
    job.semimountInputHash &&
    previous.inputHash === job.semimountInputHash,
  );
  const preApproved = repaired || manuallyApproved || resumedApproved;
  const maxAttempts = 5;
  const attempt = (repaired || manuallyApproved || resumedApproved) ? previous!.attempt : sameImage ? previous.attempt : (previous?.attempt ?? 0) + 1;
  if (attempt > maxAttempts && !preApproved) throw new HttpError('Gate 2 reached its five-image limit.', 409);
  const verdictFile = `gate1-verify-${job.id}-${attempt}.json`;
  const manualVerdict = (): SemimountVerificationResult => ({
    pass: true,
    totalScore: Math.max(8, previous?.score ?? 8),
    diamondsRemoved: 2,
    headAndProngFidelity: 2,
    metalColorMatch: 2,
    shankAndHoleIntact: 1,
    backgroundClean: 1,
    hallucinationDetected: false,
    defects: [],
    refinedFluxPrompt: previous?.actionTaken ?? 'Manually approved by jeweler after visual review.',
    usage: { model: 'manual-jeweler-approval', totalTokenCount: null, durationMs: 0 },
  });
  if (sameImage && previous.status === 'checking' && Date.now() - Date.parse(previous.checkedAt) < 300_000)
    return {pending:true};
  if (sameImage && (previous.status === 'passed' || previous.status === 'failed')) {
    if (manuallyApproved) return {ok: true, verdict: manualVerdict()};
    const verdict = JSON.parse((await readSessionFile(session.id, verdictFile)).toString()) as SemimountVerificationResult;
    return {ok: true, verdict};
  }
  const proof = `semimount-proof-${job.id}-${attempt}.png`;
  const parts: string[] = [];
  let image: Buffer | undefined = inline;
  if (!image && sameImage && previous.proofUrl) image = await readSessionFile(session.id, proof);
  if (!image) {
    const size = payload.imageBytes;
    if (!size || size > maxImageBytes) throw new HttpError('Missing or oversized semi-mount image.', 413);
    for (let offset = 0; offset < size; offset += chunkSize) parts.push(chunkKey(job, digest, offset));
    image = Buffer.concat(await Promise.all(parts.map(readStoreFile)));
    if (image.length !== size) throw new HttpError('Incomplete semi-mount upload.', 400);
  }
  if (hash(image) !== digest) throw new HttpError('Semi-mount upload checksum mismatch.', 400);
  const meta = await sharp(image, {limitInputPixels: 25_000_000}).metadata().catch(() => null);
  if (meta?.format !== 'png') throw new HttpError('The semi-mount candidate must be a readable PNG.', 422);
  if(preApproved){
    // Pillow can encode the same pixels into a different PNG on the worker.
    const accepted=await readSessionFile(session.id,`accepted-semimount-${job.id}.png`);
    const decoded=(b:Buffer)=>sharp(b,{limitInputPixels:4_194_304}).toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const [a,b]=await Promise.all([decoded(accepted),decoded(image)]);
    if(hash(accepted)!==previous!.inputHash||a.info.width!==b.info.width||a.info.height!==b.info.height||!a.data.equals(b.data))
      throw new HttpError(manuallyApproved?'Worker input differs from the manually approved semi-mount.':'Worker input differs from the verified seat repair.',409);
    await Promise.all(parts.map(key=>deleteStoreFile(key).catch(()=>{})));
    if (manuallyApproved) return {ok:true, verdict: manualVerdict()};
    return {ok:true,verdict:JSON.parse((await readSessionFile(session.id,verdictFile)).toString()) as SemimountVerificationResult};
  }
  const prompt = payload.prompt ?? job.semimountPrompt ?? '';
  await writeSessionFile(session.id, proof, image, 'image/png');
  const original = await primaryEvidence(session, await readSessionFile(session.id, 'reference.png'));
  // Keep proof even if the provider or gateway fails after the upload.
  const gate = {stage:'semimount' as const, status:'checking' as const, attempt, maxAttempts, score:null,
    defects:[], inputHash:digest, checkedAt:new Date().toISOString(), proofUrl:assetUrl(session.id, proof)};
  job.semimountGeneration = {attempt:payload.generationAttempt ?? attempt, prompt};
  job.gates = {...job.gates, semimount:gate};
  job.stage = `Gate 2: checking metal-only image ${attempt}/${maxAttempts}`;
  await saveJob(job);
  await Promise.all(parts.map(key => deleteStoreFile(key).catch(() => {})));

  async function currentJob() {
    const [latest, study] = await Promise.all([getJob(job.id), getSession(session.id)]);
    if (latest.status !== 'processing' || latest.leaseId !== job.leaseId || study.analysisRevision !== job.analysisRevision ||
        latest.gates?.semimount?.inputHash !== digest || latest.gates?.semimount?.attempt !== attempt)
      throw new HttpError('This verification was superseded. Refresh the study.', 409);
    return latest;
  }

  let verdict: SemimountVerificationResult;
  try {
    verdict = await verifySemimountImage(original, image, prompt, session.analysis?.category);
  } catch (error) {
    const latest = await currentJob();
    // A delayed failure must not replace a verdict already saved for the same bytes.
    const status = latest.gates?.semimount?.status;
    if (status === 'passed' || status === 'failed')
      return {ok:true, verdict:JSON.parse((await readSessionFile(session.id, verdictFile)).toString()) as SemimountVerificationResult};
    const transient = isTransientVisionFailure(error) || isQuotaExceededError(error);
    const providerStatus = (error as {status?: number} | null)?.status;
    let detail = error instanceof Error ? error.message : '';
    try {
      const sdk = JSON.parse(detail);
      if (typeof sdk.error?.message === 'string') detail = sdk.error.message;
    } catch { /* The SDK also returns plain-text errors. */ }
    detail = detail.replace(/https?:\/\/\S+|AIza[\w-]+|(?:key|token)=\S+/gi, '[redacted]').slice(0, 350);
    const reason = isVisionTimeout(error) ? 'provider timeout' : [providerStatus && `provider HTTP ${providerStatus}`, detail || 'verifier unavailable'].filter(Boolean).join(' — ');
    const message = `Step 3 could not verify the saved image (${reason}).`;
    latest.gates = {...latest.gates, semimount:{...gate, status:'inconclusive', defects:[message], actionTaken:'The candidate is saved for another verification attempt.'}};
    latest.stage = message;
    await saveJob(latest);
    throw new HttpError(message, transient ? (isQuotaExceededError(error) ? 429 : 503) : 424);
  }
  const latest = await currentJob();
  if (latest.gates?.semimount?.status === 'passed' || latest.gates?.semimount?.status === 'failed')
    return {ok:true, verdict:JSON.parse((await readSessionFile(session.id, verdictFile)).toString()) as SemimountVerificationResult};
  await writeSessionFile(session.id, verdictFile, JSON.stringify({...verdict, inputHash:digest, verifiedAt:new Date().toISOString()}), 'application/json');
  if (verdict.pass) await writeSessionFile(session.id, `accepted-semimount-${job.id}.png`, image, 'image/png');
  latest.gates = {...latest.gates, semimount:{...gate, status:verdict.pass?'passed':'failed', score:verdict.totalScore,
    checkedAt:new Date().toISOString(), defects:verdict.defects, actionTaken:verdict.refinedFluxPrompt ?? 'No correction proposed'}};
  latest.stage = verdict.pass ? `Step 3 passed (${verdict.totalScore}/10)` : `Step 3 rejected image ${attempt} (${verdict.totalScore}/10)`;
  await saveJob(latest);
  return {ok:true, verdict};
}
