'use client';

import type { ReactNode } from 'react';
import type { Job, LabSession } from '@/lib/lab-schema';
import type { GateRecord } from '@/lib/pipeline';

type Props = {
  session: LabSession;
  job: Job | null;
  busy: string;
  running: boolean;
  relayConnected: boolean;
  onStartColabPipeline: () => Promise<void>;
  onApproveSemimount: () => Promise<void>;
  onRetryPipeline: () => Promise<void>;
  viewerSlot: ReactNode;
  exportSlot: ReactNode;
};

type GateVisualState = 'passed' | 'working' | 'failed' | 'waiting';

function gateState(gate: GateRecord | undefined, activeWhenRunning: boolean, running: boolean, jobFailed: boolean): GateVisualState {
  if (gate?.status === 'passed') return 'passed';
  if (running && (gate?.status === 'checking' || activeWhenRunning)) return 'working';
  if (gate?.status === 'failed' || gate?.status === 'inconclusive') return jobFailed ? 'failed' : running ? 'working' : 'failed';
  return 'waiting';
}

function StatusPill({ state, score, label }: { state: GateVisualState; score?: number | null | undefined; label?: string | undefined }) {
  const styles: Record<GateVisualState, { bg: string; color: string; text: string }> = {
    passed: { bg: '#e8f7ee', color: '#146c3a', text: score != null ? `Approved · ${score}/10` : (label ?? 'Approved') },
    working: { bg: '#eef4ff', color: '#1d4ed8', text: label ?? 'Processing…' },
    failed: { bg: '#fef2f2', color: '#b91c1c', text: score != null ? `Needs review · ${score}/10` : 'Needs review' },
    waiting: { bg: '#f3f4f6', color: '#4b5563', text: label ?? 'Waiting' },
  };
  const s = styles[state];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 10px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        background: s.bg,
        color: s.color,
        whiteSpace: 'nowrap',
      }}
    >
      {state === 'passed' ? '✓' : state === 'working' ? '●' : state === 'failed' ? '!' : '○'} {s.text}
    </span>
  );
}

export default function FiveGatePipeline({
  session,
  job,
  busy,
  running,
  relayConnected,
  onStartColabPipeline,
  onApproveSemimount,
  onRetryPipeline,
  viewerSlot,
  exportSlot,
}: Props) {
  const gates = job?.gates ?? {};
  const analysisPassed = session.analysisGate?.status === 'passed';
  const jobFailed = job?.status === 'failed';
  const jobCompleted = job?.status === 'completed' && Boolean(job.modelUrl);

  // Gate 1: Pixel-level SAM 2 mask (Colab) backed by initial Vision detection
  const maskGate = gates.mask;
  const gate1State: GateVisualState =
    maskGate?.status === 'passed'
      ? 'passed'
      : running && !gates.semimount
        ? 'working'
        : maskGate?.status === 'failed'
          ? (running ? 'working' : 'failed')
          : analysisPassed && !job
            ? 'passed'
            : analysisPassed
              ? 'working'
              : 'waiting';
  const gate1Image = maskGate?.proofUrl ?? session.analysisGate?.proofUrl ?? session.diagrams?.[0]?.url ?? null;

  // Gate 2: Metal-only FLUX output
  const semimountGate = gates.semimount;
  const gate2State = gateState(semimountGate, Boolean(maskGate?.status === 'passed' || (!maskGate && job)), running, jobFailed);
  const gate2Image =
    semimountGate?.status === 'passed'
      ? (session.semimountUrl ?? semimountGate.proofUrl)
      : jobFailed
        ? (semimountGate?.proofUrl ?? session.semimountUrl)
        : null;

  // Gate 3: TRELLIS.2 3D Metal (9/10 Expert Gate)
  const metalGate = gates.metal3d;
  const gate3State: GateVisualState =
    metalGate?.status === 'passed' || jobCompleted
      ? 'passed'
      : gateState(metalGate, semimountGate?.status === 'passed', running, jobFailed);
  const gate3Image =
    metalGate?.status === 'passed' || jobFailed
      ? (metalGate?.proofUrl ?? null)
      : null;

  // Gate 4: CAD Expert Diamond Placement & 3D Output
  const assemblyGate = gates.assembly;
  const gate4State: GateVisualState =
    assemblyGate?.status === 'passed'
      ? 'passed'
      : jobCompleted
        ? (assemblyGate?.status === 'failed' ? 'failed' : 'working')
        : 'waiting';

  // Gate 5: Customizable .3dm / .step Export
  const exportGate = gates.export;
  const gate5State: GateVisualState =
    exportGate?.status === 'passed' || Boolean(job?.cadPackageUrl)
      ? 'passed'
      : gate4State === 'passed'
        ? 'working'
        : 'waiting';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Clean 5-Gate Summary Bar */}
      <section className="panel" style={{ padding: '14px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <p className="eyebrow" style={{ margin: 0 }}>5-GATE JEWELRY PIPELINE OUTPUTS</p>
            <p className="muted tiny" style={{ margin: '3px 0 0' }}>
              Each gate shows its verified output automatically. Background iterations stay hidden.
            </p>
          </div>
          {!job && (
            <button className="primary" disabled={!!busy || running} onClick={onStartColabPipeline}>
              {relayConnected ? 'Run 5-Gate Pipeline on Colab L4 →' : 'Queue 5-Gate Pipeline for Colab L4 →'}
            </button>
          )}
          {job && running && (
            <StatusPill state="working" label={relayConnected ? 'Colab L4 running…' : 'Waiting for Colab L4 ▶'} />
          )}
          {jobFailed && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {semimountGate?.status === 'passed' && semimountGate?.proofUrl && (
                <button className="primary" disabled={!!busy} onClick={onApproveSemimount}>
                  Resume Gate 3 (Use Approved {semimountGate.score ?? 9}/10 Metal) →
                </button>
              )}
              <button className={semimountGate?.status === 'passed' ? 'secondary' : 'primary'} disabled={!!busy} onClick={onRetryPipeline}>
                Restart Full Pipeline ↻
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginTop: 12 }}>
          {[
            { num: '1', name: 'Pixel Mask', state: gate1State, score: maskGate?.score ?? session.analysisGate?.score },
            { num: '2', name: 'Metal Image', state: gate2State, score: semimountGate?.score },
            { num: '3', name: '3D Metal (9/10)', state: gate3State, score: metalGate?.score },
            { num: '4', name: '3D + Diamonds', state: gate4State, score: assemblyGate?.score },
            { num: '5', name: '.3dm / .step', state: gate5State, score: null },
          ].map(item => (
            <div
              key={item.num}
              style={{
                border: '1px solid #e5e7eb',
                borderRadius: 10,
                padding: '8px 10px',
                background: item.state === 'passed' ? '#f6fdf9' : item.state === 'working' ? '#f5f8ff' : '#fafafa',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700 }}>Gate {item.num} · {item.name}</div>
              <div style={{ marginTop: 4 }}>
                <StatusPill state={item.state} score={item.score} />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Visual Grid for Gates 1, 2, and 3 Outputs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
        {/* GATE 1 */}
        <article className="panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Gate 1 · Pixel-Level Mask</strong>
            <StatusPill
              state={gate1State}
              score={maskGate?.score ?? session.analysisGate?.score}
              label={gate1State === 'working' ? 'Refining mask…' : undefined}
            />
          </div>
          <div className="study-image" style={{ minHeight: 220, background: '#f9fafb', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {gate1Image ? (
              <a href={gate1Image} target="_blank" rel="noreferrer" style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <img src={gate1Image} alt="Gate 1 pixel-level stone and metal mask" style={{ maxHeight: 280, objectFit: 'contain' }} />
              </a>
            ) : (
              <span className="muted tiny">Waiting for pixel-level mask…</span>
            )}
          </div>
          <p className="muted tiny" style={{ margin: 0 }}>
            {maskGate?.proofUrl
              ? `SAM 2 pixel mask · ${session.analysis?.stones.length ?? 0} gemstones (red) & metal silhouette (cyan)`
              : `${session.analysis?.stones.length ?? 0} gemstones detected · Colab SAM 2 refines to pixel level`}
          </p>
        </article>

        {/* GATE 2 */}
        <article className="panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Gate 2 · Metal-Only Image (FLUX)</strong>
            <StatusPill
              state={gate2State}
              score={semimountGate?.score}
              label={gate2State === 'working' ? 'Generating metal…' : undefined}
            />
          </div>
          <div className="study-image" style={{ minHeight: 220, background: '#f9fafb', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {gate2Image ? (
              <a href={gate2Image} target="_blank" rel="noreferrer" style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <img src={gate2Image} alt="Gate 2 approved metal-only semi-mount" style={{ maxHeight: 280, objectFit: 'contain' }} />
              </a>
            ) : (
              <span className="muted tiny">
                {gate2State === 'working' ? 'Iterating FLUX until zero stones remain…' : 'Waiting for Gate 1…'}
              </span>
            )}
          </div>
          {jobFailed && semimountGate?.status !== 'passed' && semimountGate?.proofUrl ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="primary" style={{ fontSize: 12, padding: '6px 10px' }} disabled={!!busy} onClick={onApproveSemimount}>
                Approve Metal Image &amp; Run TRELLIS →
              </button>
              <button className="secondary" style={{ fontSize: 12, padding: '6px 10px' }} disabled={!!busy} onClick={onRetryPipeline}>
                Regenerate FLUX ↻
              </button>
            </div>
          ) : (
            <p className="muted tiny" style={{ margin: 0 }}>
              {gate2State === 'passed'
                ? 'Verified zero gemstones & accurate metal structure.'
                : 'FLUX iterates until the expert confirms clean empty metal.'}
            </p>
          )}
        </article>

        {/* GATE 3 */}
        <article className="panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Gate 3 · 3D Metal (TRELLIS ≥ 9/10)</strong>
            <StatusPill
              state={gate3State}
              score={metalGate?.score}
              label={gate3State === 'working' ? 'Building 3D…' : undefined}
            />
          </div>
          <div className="study-image" style={{ minHeight: 220, background: '#f9fafb', borderRadius: 8, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {gate3Image ? (
              <a href={gate3Image} target="_blank" rel="noreferrer" style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <img src={gate3Image} alt="Gate 3 four-angle 3D metal verification proof" style={{ maxHeight: 280, objectFit: 'contain' }} />
              </a>
            ) : (
              <span className="muted tiny">
                {gate3State === 'working' ? 'Reconstructing & checking 3D metal for ≥ 9/10…' : 'Waiting for Gate 2…'}
              </span>
            )}
          </div>
          <p className="muted tiny" style={{ margin: 0 }}>
            {gate3State === 'passed'
              ? `Approved 3D metal (${Number(job?.report?.faces ?? 0).toLocaleString()} triangles · ${String(job?.report?.components ?? 1)} part)`
              : 'TRELLIS.2 iterates until the 3D expert approves ≥ 9/10.'}
          </p>
        </article>
      </div>

      {/* GATE 4: CAD Diamonds Seated & Interactive 3D Output */}
      <section className="panel" style={{ padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
          <div>
            <strong style={{ fontSize: 15 }}>Gate 4 · Finished 3D Output with CAD Diamonds</strong>
            <p className="muted tiny" style={{ margin: '2px 0 0' }}>
              CAD expert seats every gemstone accurately and verifies the finished 3D piece. Customize alloy, cut, or gem colors below.
            </p>
          </div>
          <StatusPill
            state={gate4State}
            score={assemblyGate?.score}
            label={gate4State === 'working' ? 'Placing & auditing diamonds…' : undefined}
          />
        </div>
        {jobCompleted ? (
          viewerSlot
        ) : (
          <div style={{ padding: '28px 16px', textAlign: 'center', background: '#f9fafb', borderRadius: 10 }}>
            <p className="muted tiny" style={{ margin: 0 }}>
              {running ? 'Waiting for Gate 3 (≥ 9/10 3D metal) to finish…' : 'Start the 5-Gate Pipeline above to generate the interactive 3D output.'}
            </p>
          </div>
        )}
      </section>

      {/* GATE 5: Customizable .3dm / .step Export */}
      <section className="panel" style={{ padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
          <div>
            <strong style={{ fontSize: 15 }}>Gate 5 · Customizable .3dm &amp; .step Export</strong>
            <p className="muted tiny" style={{ margin: '2px 0 0' }}>
              Millimeter-calibrated Rhino 7/8 `.3dm` (5 MatrixGold layers + Boolean cutters) and ISO AP214 `.step`.
            </p>
          </div>
          <StatusPill
            state={gate5State}
            label={gate5State === 'passed' ? 'Ready to download' : gate4State === 'passed' ? 'Ready to export' : 'Waiting for Gate 4'}
          />
        </div>
        {jobCompleted ? (
          exportSlot
        ) : (
          <div style={{ padding: '20px 16px', textAlign: 'center', background: '#f9fafb', borderRadius: 10 }}>
            <p className="muted tiny" style={{ margin: 0 }}>
              Unlocks automatically once Gate 4 approves the assembled 3D jewelry.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
