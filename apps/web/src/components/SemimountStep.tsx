'use client';
import { useEffect, useRef, useState } from 'react';
import {canInspectResiduals,recoverableSemimountAttempt} from '@/lib/relay-queue';
import type { Job, LabSession } from '@/lib/lab-schema';

type Props = {
  session: LabSession;
  job: Job | null;
  busy: string;
  running: boolean;
  relayConnected: boolean;
  relayMessage: string;
  onGenerateFluxPrompt: (hint: string) => Promise<void>;
  onGenerateSemimount: (hint: string) => Promise<void>;
  onUploadSemimount: (file: File) => Promise<void>;
  onQueueOpenSourceSemimount: (hint: string, customPrompt?: string) => Promise<void>;
  onQueue3D: (useSemimount: boolean) => Promise<void>;
  onResumeVerification: (stage:'semimount'|'residuals'|'approve_semimount') => Promise<void>;
  onCancelJob: () => Promise<void>;
  onOpen3D: () => void;
};

export default function SemimountStep({
  session,
  job,
  busy,
  running,
  relayConnected,
  relayMessage,
  onGenerateFluxPrompt,
  onGenerateSemimount,
  onUploadSemimount,
  onQueueOpenSourceSemimount,
  onQueue3D,
  onCancelJob,
  onResumeVerification,
  onOpen3D,
}: Props) {
  const [hint, setHint] = useState(session.semimountHint ?? '');
  const [fluxPrompt, setFluxPrompt] = useState(session.fluxSemimountPrompt ?? '');
  const uploadInput = useRef<HTMLInputElement>(null);
  const category = session.analysis?.category ?? 'ring';
  const categoryLabel = category.charAt(0).toUpperCase() + category.slice(1);
  const hasSemimount = Boolean(session.semimountUrl);
  const proofGate = job?.gates?.semimount;
  const showActiveProof = Boolean(
    proofGate?.proofUrl && (!hasSemimount || job?.status === 'failed' || job?.status === 'processing'),
  );
  const displaySemimountUrl = showActiveProof
    ? proofGate?.proofUrl
    : (session.semimountUrl ?? job?.residualRepair?.proofUrl ?? proofGate?.proofUrl);
  const canApproveProof = Boolean(
    job?.status === 'failed' && proofGate?.status !== 'passed' && proofGate?.proofUrl,
  );
  const completed = job?.status === 'completed' && Boolean(job.modelUrl);
  const semimountBadge = showActiveProof && proofGate?.status === 'failed'
    ? 'Needs review'
    : showActiveProof && proofGate?.status === 'inconclusive'
      ? 'Unverified'
      : showActiveProof && proofGate?.status === 'checking'
        ? 'Checking'
        : displaySemimountUrl
          ? job?.manualSemimountApproval ? 'Approved' : 'Ready'
          : 'Pending';
  const semimountCaption = showActiveProof && proofGate?.status === 'failed'
    ? `Step 3 proof ${proofGate.attempt}/${proofGate.maxAttempts} (${proofGate.score ?? '?'}/10) · inspect closely before approving or regenerating`
    : showActiveProof && proofGate?.status === 'inconclusive'
      ? `Step 3 proof ${proofGate.attempt}/${proofGate.maxAttempts} · verification inconclusive`
      : showActiveProof && proofGate?.status === 'checking'
        ? `Inspecting FLUX.2 proof ${proofGate.attempt}/${proofGate.maxAttempts} against the original photo…`
        : hasSemimount
          ? `Generated via ${session.semimountModel ?? 'Gemini Image Edit'} · hollow seats ready for TRELLIS.2`
          : displaySemimountUrl
            ? 'Saved Step 3 proof image ready for inspection'
            : 'Not generated yet';

  useEffect(() => {
    if (session.fluxSemimountPrompt) {
      setFluxPrompt(session.fluxSemimountPrompt);
    }
  }, [session.fluxSemimountPrompt]);

  return (
    <section className="panel reconstruction">
      <div className="section-title">
        <span className="step">02</span>
        <div>
          <h3>Diamond-less metal semi-mount</h3>
          <p className="muted tiny" style={{ marginTop: 2 }}>
            Remove all gemstones first so TRELLIS.2 builds clean hollow prong baskets and open seats with zero fake stone blobs.
          </p>
        </div>
        <span className={`colab-pill push-right ${relayConnected ? 'online' : ''}`}>
          <span className="status-dot" />
          {relayConnected ? 'Colab L4 connected' : 'Colab L4 standby'}
        </span>
      </div>

      <div className="semimount-compare">
        <article className="image-card">
          <div className="study-image">
            <img src={session.imageUrl} alt={`Original uploaded ${category}`} />
          </div>
          <div className="image-caption">
            <div>
              <h3>Original photograph</h3>
              <p>{session.analysis?.stones.length ?? 0} stones detected · preserved untouched</p>
            </div>
            <span className="badge">Source</span>
          </div>
        </article>

        <article className="image-card">
          <div className="study-image">
            {displaySemimountUrl ? (
              <a href={displaySemimountUrl} target="_blank" rel="noreferrer" title="Inspect full-size semi-mount proof">
                <img src={displaySemimountUrl} alt="AI metal-only hollow semi-mount" />
              </a>
            ) : (
              <div className="semimount-empty">
                <p className="eyebrow">READY TO GENERATE</p>
                <strong>Empty metal semi-mount</strong>
                <p className="muted tiny">
                  Click below to remove all diamonds on Colab L4 (Free FLUX.2) or Gemini while keeping exact prongs, gallery &amp; camera angle.
                </p>
              </div>
            )}
          </div>
          <div className="image-caption">
            <div>
              <h3>Metal-only semi-mount</h3>
              <p>{semimountCaption}</p>
            </div>
            <span className="badge">{semimountBadge}</span>
          </div>
        </article>
      </div>

      <div className="semimount-controls">
        <label className="field-label" htmlFor="semimount-hint">
          Optional jeweler refinement note <span>Guides Vision when writing the FLUX.2 prompt</span>
        </label>
        <input
          id="semimount-hint"
          type="text"
          className="text-input"
          placeholder="e.g. Keep the rose-gold milgrain halo and white-gold split shank intact"
          value={hint}
          disabled={!!busy || running}
          onChange={e => setHint(e.target.value)}
        />

        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <label className="field-label" htmlFor="flux-prompt" style={{ marginBottom: 4 }}>
              Vision-generated FLUX.2 edit prompt{' '}
              <span>{session.fluxSemimountPromptModel ? `Generated by ${session.fluxSemimountPromptModel}` : 'Auto-generated from photo if left blank'}</span>
            </label>
            <button
              type="button"
              className="secondary"
              style={{ padding: '6px 12px', fontSize: 12 }}
              disabled={!!busy || running}
              onClick={() => onGenerateFluxPrompt(hint)}
            >
              {fluxPrompt ? 'Regenerate Prompt (Vision)' : 'Generate Prompt from Photo (Vision)'}
            </button>
          </div>
          <textarea
            id="flux-prompt"
            rows={4}
            className="text-input"
            style={{ width: '100%', fontFamily: 'inherit', lineHeight: 1.45, resize: 'vertical' }}
            placeholder="Click 'Generate Prompt from Photo (Vision)' to inspect the exact metal colors, head shape, prongs, and empty seats Vision writes for FLUX.2…"
            value={fluxPrompt}
            disabled={!!busy || running}
            onChange={e => setFluxPrompt(e.target.value)}
          />
        </div>

        <div className="button-row" style={{ marginTop: 16 }}>
          <input
            ref={uploadInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={!!busy || running}
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) onUploadSemimount(f);
              e.target.value = '';
            }}
          />
          <button
            className="primary"
            disabled={!!busy || running}
            onClick={() => hasSemimount ? onQueue3D(true) : onQueueOpenSourceSemimount(hint, fluxPrompt)}
          >
            {running ? <span className="spinner" /> : null}
            {running
              ? 'Processing on Colab…'
              : hasSemimount ? 'Build 3D from this metal image' : 'Auto Semi-Mount + Build 3D Hollow Metal on Colab L4 (Free FLUX.2) →'}
          </button>

          <button
            className="secondary"
            disabled={!!busy || running}
            onClick={() => uploadInput.current?.click()}
          >
            Upload Semi-Mount Image
          </button>

          <button
            className="secondary"
            disabled={!!busy || running}
            onClick={() => onGenerateSemimount(hint)}
          >
            {busy ? <span className="spinner" /> : null}
            {hasSemimount ? 'Regenerate via Gemini (Paid)' : 'Generate via Gemini (Paid)'}
          </button>

          {hasSemimount && (
            <button
              className="secondary"
              disabled={!!busy || running}
              onClick={() => onQueueOpenSourceSemimount(hint, fluxPrompt)}
            >
              Generate again from the original photo
            </button>
          )}

          {completed && (
            <button className="secondary" onClick={onOpen3D}>
              Open 3D {categoryLabel} Studio →
            </button>
          )}
        </div>

        <p className="muted tiny">{relayMessage}</p>

        {job && (
          <div className={`job-status ${job.status === 'failed' ? 'failed' : ''}`}>
            <span className={job.status === 'processing' ? 'spinner' : 'status-dot'} />
            <div>
              <strong>
                {job.status === 'completed'
                  ? 'Hollow 3D metal mesh received from Colab L4'
                  : job.status === 'failed'
                    ? job.gates?.semimount?.status==='failed' ? 'Metal image needs review' : '3D reconstruction failed'
                    : job.status === 'queued'
                      ? 'Queued for Colab L4 (TRELLIS.2 1024_cascade)'
                      : job.stage ?? 'Processing on Colab L4'}
              </strong>
              <p>{job.residualRepair?.status==='checking' ? job.residualRepair.message : job.error ?? job.stage}</p>
              <small>
                Job {job.id.slice(0, 8)} · {job.generateOpenSourceSemimount ? 'FLUX semi-mount' : job.useSemimount ? 'Hollow semi-mount input' : 'Masked photo input'}
              </small>
              {canApproveProof && (
                <div style={{ marginTop: 10 }}>
                  <div className="button-row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="primary"
                      disabled={!!busy}
                      onClick={() => onResumeVerification('approve_semimount')}
                    >
                      Approve Shown Proof &amp; Build 3D (Manual Override)
                    </button>
                    {proofGate?.proofUrl && (
                      <a
                        href={proofGate.proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="secondary"
                        style={{ padding: '8px 12px', textDecoration: 'none' }}
                      >
                        Inspect Full Proof ↗
                      </a>
                    )}
                  </div>
                  <p className="muted tiny" style={{ marginTop: 6 }}>
                    If the semi-mount shown above has all diamonds removed and accurate metal structure, approve it manually to skip FLUX regeneration and build 3D now.
                  </p>
                </div>
              )}
              {job.residualRepair && <div>
                {job.residualRepair.status==='failed' && <p>{job.residualRepair.proofUrl ? '' : job.residualRepair.message+' '}Upload a photo of this empty setting or a jeweler-reviewed metal image to continue.</p>}
                {job.residualRepair.status==='inconclusive' && <p>{job.residualRepair.message}</p>}
                {job.residualRepair.proofUrl && <a href={job.residualRepair.proofUrl} target="_blank" rel="noreferrer">Inspect repaired image</a>}
              </div>}
              {canInspectResiduals(job) && <button type="button" className="secondary" disabled={!!busy} onClick={()=>onResumeVerification('residuals')}>Check saved images for a repairable setting</button>}
              {recoverableSemimountAttempt(job) && (
                <button type="button" className="secondary" disabled={!!busy} onClick={()=>onResumeVerification('semimount')}>Retry semi-mount verification</button>
              )}
              {running && (
                <div style={{ marginTop: 8 }}>
                  <button type="button" className="secondary" onClick={onCancelJob}>
                    Cancel / Reset Job
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
