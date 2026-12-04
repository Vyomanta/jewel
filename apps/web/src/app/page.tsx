'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { Job, LabSession, Mode, Stone } from '@/lib/lab-schema';
import { stonePolygon } from '@/lib/lab-schema';
import {analyzeSavedSession} from '@/lib/analysis-recovery';
import PipelineVerification from '@/components/PipelineVerification';
import FiveGatePipeline from '@/components/FiveGatePipeline';
import StoneReview from '@/components/StoneReview';
import SemimountStep from '@/components/SemimountStep';
import VendorHandoff from '@/components/VendorHandoff';
import { maskIssue } from '@/lib/mask-quality';
import { relayMatchesJob, type RelayScope } from '@/lib/relay-queue';
import { DEFAULT_CATEGORY_DIMENSIONS_MM, DEFAULT_RING_SIZE_US, RING_SIZES, ringSizeToMm } from '@/lib/reconstruction/ring-calibration';
import { shouldUseRepeatingUnitBuilder } from '@/lib/parametric/repeating-jewelry';
import { routeJewelryReconstruction } from '@/lib/parametric/jewelry-expert';

const MetalViewer = dynamic(() => import('@/components/ModelReview'), {
  ssr: false,
  loading: () => <div className="loading-panel">Preparing the 3D viewer…</div>,
});
const ParametricRingStudio = dynamic(() => import('@/components/ParametricRingStudio'), {
  ssr: false,
  loading: () => <div className="loading-panel">Preparing Parametric NURBS 3D Ring Studio…</div>,
});
const ParametricEarringStudio = dynamic(() => import('@/components/ParametricEarringStudio'), {
  ssr: false,
  loading: () => <div className="loading-panel">Preparing Parametric NURBS 3D Earring Studio…</div>,
});
const RepeatingJewelryStudio = dynamic(() => import('@/components/RepeatingJewelryStudio'), {
  ssr: false,
  loading: () => <div className="loading-panel">Preparing 1-Motif Modular Bracelet / Necklace 3D Engine…</div>,
});
const SemimountShowcase = dynamic(() => import('@/components/SemimountShowcase'), {
  ssr: false,
  loading: () => <div className="loading-panel">Loading preloaded 3D semi-mount showcase…</div>,
});

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The request failed.');
  return data as T;
}

function Icon({ kind = 'diamond' }: { kind?: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {kind === 'upload' ? (
        <path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6" />
      ) : kind === 'layers' ? (
        <path d="m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5" />
      ) : (
        <path d="m6 4-4 5 10 12L22 9l-4-5H6ZM2 9h20M6 4l6 17 6-17M9 4l3 5 3-5" />
      )}
    </svg>
  );
}

function ImageCard({ name, url, detail, badge }: { name: string; url: string; detail: string; badge?: string }) {
  return (
    <article className="image-card">
      <a href={url} target="_blank" rel="noreferrer" className="study-image">
        <img src={url} alt={name} />
      </a>
      <div className="image-caption">
        <div>
          <h3>{name}</h3>
          <p>{detail}</p>
        </div>
        {badge && <span className="badge">{badge}</span>}
        <a href={`${url}${url.includes('?') ? '&' : '?'}download=1`} className="download-icon" aria-label={`Download ${name}`}>
          ↓
        </a>
      </div>
    </article>
  );
}

type StudioStep = 'gates' | 'study' | 'semimount' | 'studio3d' | 'vendor';

export default function Page() {
  const fileInput = useRef<HTMLInputElement>(null);
  const inputVersion = useRef(0);
  const resultInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [ringSizeUs, setRingSizeUs] = useState<number>(DEFAULT_RING_SIZE_US);
  const [targetDimensionMm, setTargetDimensionMm] = useState<number>(20);
  const [targetMetal, setTargetMetal] = useState<string>('18K Yellow Gold');

  const [session, setSession] = useState<LabSession | null>(null);
  const [stones, setStones] = useState<Stone[]>([]);
  const [selected, setSelected] = useState<string[]>([]);

  const [relay, setRelay] = useState<{ phase: string; message: string; scope?: RelayScope | null }>({
    phase: 'offline',
    message: 'Single Colab L4 MCP link standby.',
  });
  useEffect(() => {
    const refresh = () => fetch('/api/colab/status').then(r => r.json()).then(setRelay).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);

  const [busy, setBusy] = useState('');
  const [exportingCad, setExportingCad] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [step, setStep] = useState<StudioStep>('gates');
  const [studioMode, setStudioMode] = useState<'parametric' | 'neural'>('neural');

  const [config, setConfig] = useState<{ visionConfigured: boolean; visionModel: string | null } | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [mode, setMode] = useState<Mode>('single');
  const [inset, setInset] = useState(0.08);
  const [reviewed, setReviewed] = useState(false);
  const [autoBuildOnUpload, setAutoBuildOnUpload] = useState(true);
  const [showcaseOpen,setShowcaseOpen]=useState(false);

  const colabNotebookUrl =
    process.env.NEXT_PUBLIC_COLAB_NOTEBOOK_URL ||
    'https://colab.research.google.com/github/Vyomanta/jewel/blob/main/experiments/trellis/Jewelry_Lab_OneClick_Colab.ipynb';

  useEffect(() => {
    api<typeof config>('/api/config')
      .then(setConfig)
      .catch(() => setError('The local server is unavailable.'));
    let active = true;
    const version = inputVersion.current;
    const current = () => active && version === inputVersion.current;
    const query = new URLSearchParams(window.location.search);
    const saved = query.get('session');
    if (saved) {
      api<LabSession & { latestJob?: Job }>(`/api/sessions/${saved}`)
        .then(s => {
          if (!current()) return;
          setSession(s);
          if (s.ringSizeUs) setRingSizeUs(s.ringSizeUs);
          if (s.targetMetal) setTargetMetal(s.targetMetal);
          setStones(s.analysis?.stones ?? []);
          setSelected((s.analysis?.stones ?? []).map(x => x.id));
          if (s.analysisError && !s.analysis) setError(s.analysisError);
          const requested = query.get('job');
          if (requested) {
            api<Job>(`/api/jobs/${requested}`)
              .then(j => {
                if (!current()) return;
                if (j.sessionId !== s.id) throw new Error('This job belongs to a different ring session.');
                setJob(j);
                setStep('gates');
              })
              .catch(e => {if (current()) setError(e.message);});
          } else if (s.latestJob) {
            setJob(s.latestJob);
            setStep('gates');
          } else if (s.semimountUrl) {
            setStep('gates');
          }
        })
        .catch(e => {if (current()) setError(e.message);});
    }
    return () => {active = false;};
  }, []);

  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!job) return;
    const checkingResiduals = job.status === 'failed' && job.residualRepair?.status === 'checking' && Date.now() - Date.parse(job.finishedAt ?? '') < 310_000;
    if (!['queued', 'processing'].includes(job.status) && !checkingResiduals) return;
    let active = true, pending = false;
    const version = inputVersion.current;
    const timer = setInterval(() => {
      if (pending) return;
      if (checkingResiduals && Date.now() - Date.parse(job.finishedAt ?? '') >= 310_000) { clearInterval(timer); return; }
      pending = true;
      api<Job>(`/api/jobs/${job.id}`)
        .then(next => {
          if (!active || version !== inputVersion.current) return;
          setJob(next);
          if (next.status === 'completed') {
            api<LabSession>(`/api/sessions/${next.sessionId}`)
              .then(updated => { if (active && version === inputVersion.current) setSession(updated); })
              .catch(() => {});
          }
        })
        .catch(e => {if (active && version === inputVersion.current) setError(e.message);})
        .finally(() => {pending = false;});
    }, 2000);
    return () => {active = false; clearInterval(timer);};
  }, [job?.id, job?.status, job?.residualRepair?.status, job?.finishedAt]);

  // Keep Gate 4 & Gate 5 live when MetalViewer finishes its CAD verification or repair round
  useEffect(() => {
    if (!job?.id) return;
    const onUpdated = () => {
      api<Job>(`/api/jobs/${job.id}`).then(setJob).catch(() => {});
    };
    window.addEventListener('jewel-pipeline-updated', onUpdated);
    return () => window.removeEventListener('jewel-pipeline-updated', onUpdated);
  }, [job?.id]);

  const running = !!job && ['queued', 'processing'].includes(job.status);
  const relayConnected = ['ready', 'processing'].includes(relay.phase);
  const relayCanRun = relayConnected && relayMatchesJob(relay.scope, job);

  function choose(next: File | undefined) {
    if (!next || busy || running) return;
    inputVersion.current++;
    setStones([]);
    setSelected([]);
    window.history.replaceState(null, '', '/');
    setFile(next);
    setSession(null);
    setJob(null);
    setError('');
    setNotice('');
    setReviewed(false);
    setStep('gates');
  }

  async function study() {
    if (!file && !session) return;
    setError('');
    setNotice('');
    setBusy(
      autoBuildOnUpload
        ? 'Uploading, analyzing gemstones & starting Colab L4 3D build…'
        : 'Uploading & analyzing gemstones, cuts, and ring symmetry…',
    );
    setJob(null);
    try {
      let created = session;
      if (!created) {
        const form = new FormData();
        form.append('image', file!);
        form.append('ringSizeUs', String(ringSizeUs));
        form.append('referenceDiameter', String(ringSizeToMm(ringSizeUs)));
        form.append('targetMetal', targetMetal);
        created = await api<LabSession>('/api/sessions', { method: 'POST', body: form });
      }
      setSession(created);
      window.history.replaceState(null, '', `/?session=${created.id}`);
      const analyzed = await analyzeSavedSession(created.id,{onProgress:message=>{setBusy(message);setNotice(message);}});
      setSession(analyzed);setNotice('');
      const detectedStones = analyzed.analysis!.stones;
      setStones(detectedStones);
      setSelected(detectedStones.map(s => s.id));

      if (autoBuildOnUpload) {
        setBusy('Starting 5-Gate Colab L4 pipeline (Pixel Mask → FLUX Metal → TRELLIS 9/10)…');
        const queued = await api<Job>(`/api/sessions/${analyzed.id}/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'single',
            reviewed: true,
            generateOpenSourceSemimount: true,
            maskInset: inset,
            stones: detectedStones,
          }),
        });
        setJob(queued);
        setStudioMode('neural');
        setStep('gates');
        window.history.replaceState(null, '', `/?session=${analyzed.id}&job=${queued.id}`);
        setNotice(
          relayConnected
            ? '5-Gate pipeline running on Colab L4 — each approved gate output will appear automatically.'
            : 'Queued for Colab L4! Run the cell in Colab to process all 5 gates automatically.',
        );
      } else {
        setStep('gates');
      }
    } catch (e) {
      setError((e as Error).message);setNotice('');
      const savedId=new URLSearchParams(window.location.search).get('session');
      if(savedId)try{setSession(await api<LabSession>(`/api/sessions/${savedId}`));}catch{/* Preserve the original error and saved image. */}
    } finally {
      setBusy('');
    }
  }

  function selectMetalImage(updated: LabSession) {
    inputVersion.current++;
    setJob(null);
    setSession(updated);
    setStep('semimount');
    window.history.replaceState(null, '', `/?session=${updated.id}`);
    setNotice('Inspect the empty setting, then select “Build 3D from this metal image”.');
  }

  async function generateSemimount(hint: string) {
    if (!session) return;
    setError('');
    setNotice('');
    setBusy('Generating clean diamond-less hollow metal semi-mount…');
    try {
      const updated = await api<LabSession>(`/api/sessions/${session.id}/semimount`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hint }),
      });
      selectMetalImage(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function uploadSemimount(imgFile: File) {
    if (!session) return;
    setError('');
    setNotice('');
    setBusy('Uploading diamond-less hollow semi-mount image…');
    try {
      const form = new FormData();
      form.append('image', imgFile);
      const updated = await api<LabSession>(`/api/sessions/${session.id}/semimount`, {
        method: 'POST',
        body: form,
      });
      selectMetalImage(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function generateFluxPrompt(hint: string) {
    if (!session) return;
    setError('');
    setNotice('');
    setBusy('Inspecting ring photo with Vision to craft exact FLUX.2 prompt…');
    try {
      const res = await api<{ session: LabSession; prompt: string }>(`/api/sessions/${session.id}/flux-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(hint.trim() ? { hint: hint.trim() } : {}) }),
      });
      setSession(res.session);
      setNotice('Vision-authored FLUX.2 prompt ready. Review or edit it below, then run FLUX.2 on Colab L4.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function queueOpenSourceSemimount(hint: string, customPrompt?: string) {
    if (!session) return;
    setBusy('Queuing Vision prompt → FLUX.2 semi-mount + TRELLIS.2 3D on Colab L4…');
    setError('');
    setNotice('');
    try {
      const result = await api<Job>(`/api/sessions/${session.id}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'single',
          reviewed: true,
          generateOpenSourceSemimount: true,
          ...(hint.trim() ? { semimountHint: hint.trim() } : {}),
          ...(customPrompt && customPrompt.trim() ? { semimountPrompt: customPrompt.trim() } : {}),
          maskInset: inset,
          stones: stones.filter(s => selected.includes(s.id)),
        }),
      });
      setJob(result);
      window.history.replaceState(null, '', `/?session=${session.id}&job=${result.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function queue3D(useSemimount: boolean) {
    if (!session) return;
    setBusy('Queuing hollow 3D metal reconstruction on Colab L4…');
    setError('');
    try {
      const result = await api<Job>(`/api/sessions/${session.id}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'single',
          reviewed: true,
          useSemimount,
          ...(useSemimount ? {semimountRevision:session.semimountRevision} : {}),
          maskInset: inset,
          stones: stones.filter(s => selected.includes(s.id)),
        }),
      });
      setJob(result);
      window.history.replaceState(null, '', `/?session=${session.id}&job=${result.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function saveStones(edited: Stone[]) {
    if (!session) return;
    setBusy('Saving reviewed gemstones…');
    setError('');
    try {
      const updated = await api<LabSession>(`/api/sessions/${session.id}/stones`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: session.analysisRevision, stones: edited }),
      });
      setSession(updated);
      setStones(updated.analysis!.stones);
      setSelected(updated.analysis!.stones.map(s => s.id));
      setReviewed(false);
      setJob(null);
      setNotice('Gemstone edits saved. Proceed to Step 2 to generate the diamond-less semi-mount.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function exportVendorCad() {
    if (!job || !session) return;
    setExportingCad(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ job: Job }>(`/api/jobs/${job.id}/cad-export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ringSizeUs,
          innerDiameterMm: ringSizeToMm(ringSizeUs),
          ...(session.analysis?.category && session.analysis.category !== 'ring' ? { targetDimensionMm } : {}),
          targetMetal,
        }),
      });
      setJob(res.job);
      setNotice('Vendor CAD package generated (.3dm + .step + .stl + BOM spec). Ready to download or send to vendor.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExportingCad(false);
    }
  }

  async function importResult(importedFile: File | undefined) {
    if (!importedFile || !job) return;
    setBusy('Verifying imported Colab result…');
    setError('');
    try {
      const form = new FormData();
      form.append('result', importedFile);
      const imported = await api<Job>(`/api/jobs/${job.id}/import`, { method: 'POST', body: form });
      setJob(imported);
      setStep('studio3d');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
      if (resultInput.current) resultInput.current.value = '';
    }
  }

  const analysis = session?.analysis;
  const routing = routeJewelryReconstruction(analysis);
  const maskProblems = stones.filter(s => selected.includes(s.id)).map(maskIssue).filter(Boolean);
  const has3D = job?.status === 'completed' && Boolean(job.modelUrl);
  const hasParametricStudio = Boolean(routing.parametricStudio);
  const hasVendorCadReady = has3D || Boolean(session?.parametricCad);

  const stepsMeta: Array<{ id: StudioStep; num: string; title: string; sub: string; done: boolean; disabled: boolean }> = [
    { id: 'gates', num: '★', title: '5-Gate Outputs', sub: 'Clean gate view', done: Boolean(job?.cadPackageUrl), disabled: !analysis },
    { id: 'study', num: '1', title: 'Detection', sub: 'Stones & masks', done: Boolean(analysis), disabled: false },
    { id: 'semimount', num: '2', title: 'Metal Image', sub: 'Manual / FLUX', done: Boolean(session?.semimountUrl), disabled: !analysis },
    { id: 'studio3d', num: '3', title: '3D Studio', sub: 'Neural & Parametric', done: has3D || hasParametricStudio, disabled: !analysis },
    { id: 'vendor', num: '4', title: 'CAD Export', sub: '.3dm / .step', done: Boolean(job?.cadPackageUrl || session?.parametricCad), disabled: !hasVendorCadReady },
  ];

  return (
    <div className="app-shell">
      <main>
        <div className="page-heading">
          <div>
            <p className="eyebrow">JEWELRY 3D &amp; VENDOR CAD STUDIO</p>
            <h1>Photo to customizable 3D &amp; vendor CAD.</h1>
            <p className="intro">
              Detect every gemstone, generate a hollow metal semi-mount, customize CAD diamonds in 3D, and export a millimeter `.3dm` / `.step` package for jewelry CAD experts.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span className={`colab-pill ${relayConnected ? 'online' : ''}`} title={relay.message}>
              <span className="status-dot" />
              {relayConnected ? 'Colab L4 ON' : 'Colab L4 OFF'}
            </span>
            <a
              href={colabNotebookUrl}
              target="_blank"
              rel="noreferrer"
              className="secondary"
              style={{ padding: '7px 12px', fontSize: '12.5px', textDecoration: 'none', whiteSpace: 'nowrap' }}
            >
              Open Colab Worker ↗
            </a>
          </div>
        </div>

        <details className="showcase-toggle" onToggle={e=>setShowcaseOpen(e.currentTarget.open)}>
          <summary>Preloaded 3-Stone Hollow Semi-Mount Showcase (Interactive 3D)</summary>
          {showcaseOpen&&<SemimountShowcase />}
        </details>

        <div className="studio-stepper" role="tablist" aria-label="Jewelry creation workflow">
          {stepsMeta.map(s => (
            <button
              key={s.id}
              role="tab"
              aria-selected={step === s.id}
              disabled={s.disabled}
              className={`studio-step ${step === s.id ? 'active' : ''} ${s.done ? 'done' : ''}`}
              onClick={() => setStep(s.id)}
            >
              <span className="step-num">{s.done && step !== s.id ? '✓' : s.num}</span>
              <div>
                <strong>{s.title}</strong>
                <small>{s.sub}</small>
              </div>
            </button>
          ))}
        </div>

        {step !== 'gates' && (
          <PipelineVerification key={`${session?.id}-${session?.analysisRevision}-${session?.semimountRevision}-${job?.id}`} session={session} jobId={job?.id}/>
        )}
        <div className="workspace">
          <aside className="sidebar">
            <section className="panel upload-panel">
              <div className="section-title">
                <span className="step">01</span>
                <h2>Jewelry reference</h2>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label="Upload jewelry image"
                disabled={!!busy || running}
                onChange={e => choose(e.target.files?.[0])}
              />
              <button
                className={`upload-zone ${preview || session ? 'has-image' : ''}`}
                disabled={!!busy || running}
                onClick={() => fileInput.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  choose(e.dataTransfer.files[0]);
                }}
              >
                {preview || session ? (
                  <>
                    <img src={preview || session!.imageUrl} alt="Uploaded jewelry photograph" />
                    <span className="replace-label">Choose another photograph</span>
                  </>
                ) : (
                  <>
                    <span className="upload-symbol">
                      <Icon kind="upload" />
                    </span>
                    <strong>Drop jewelry photo here</strong>
                    <span>Ring, earring, pendant, necklace, bracelet, brooch…</span>
                    <small>JPG, PNG or WebP · up to 10 MB</small>
                  </>
                )}
              </button>
              {file && <p className="filename">{file.name}</p>}

              {session?.analysis && (
                <>
                  <label className="field-label" htmlFor="jewelry-category">
                    Detected Category <span>Manual override</span>
                  </label>
                  <select
                    id="jewelry-category"
                    className="mode-select"
                    value={session.analysis.category}
                    disabled={!!busy || running}
                    onChange={async e => {
                      const nextCat = e.target.value as NonNullable<LabSession['analysis']>['category'];
                      const def = DEFAULT_CATEGORY_DIMENSIONS_MM[nextCat];
                      if (def && nextCat !== 'ring') setTargetDimensionMm(def.defaultMm);
                      try {
                        const updated = await api<LabSession>(`/api/sessions/${session.id}`, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ category: nextCat }),
                        });
                        setSession(updated);
                      } catch (err) {
                        setError((err as Error).message);
                      }
                    }}
                  >
                    {(['ring', 'earring', 'pendant', 'necklace', 'bracelet', 'bangle', 'brooch', 'cufflink', 'other'] as const).map(cat => (
                      <option key={cat} value={cat}>
                        {cat.charAt(0).toUpperCase() + cat.slice(1)}
                      </option>
                    ))}
                  </select>
                </>
              )}

              {(!session?.analysis || session.analysis.category === 'ring') ? (
                <>
                  <label className="field-label" htmlFor="ring-size">
                    Target Ring Size <span>{ringSizeToMm(ringSizeUs)} mm bore</span>
                  </label>
                  <select
                    id="ring-size"
                    className="mode-select"
                    value={ringSizeUs}
                    disabled={!!busy || running}
                    onChange={e => setRingSizeUs(Number(e.target.value))}
                  >
                    {RING_SIZES.map(r => (
                      <option key={r.us} value={r.us}>
                        US {r.us} · EU {r.eu} ({r.innerDiameterMm} mm)
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <>
                  <label className="field-label" htmlFor="target-dim-mm">
                    {DEFAULT_CATEGORY_DIMENSIONS_MM[session.analysis.category]?.label ?? 'Target Size (mm)'}{' '}
                    <span>{targetDimensionMm} mm</span>
                  </label>
                  <input
                    id="target-dim-mm"
                    type="number"
                    className="mode-select"
                    min={DEFAULT_CATEGORY_DIMENSIONS_MM[session.analysis.category]?.minMm ?? 4}
                    max={DEFAULT_CATEGORY_DIMENSIONS_MM[session.analysis.category]?.maxMm ?? 500}
                    step={1}
                    value={targetDimensionMm}
                    disabled={!!busy || running}
                    onChange={e => setTargetDimensionMm(Math.max(4, Number(e.target.value) || 20))}
                  />
                </>
              )}

              <label className="field-label" htmlFor="target-metal">
                Target Metal Alloy <span>For preview &amp; BOM</span>
              </label>
              <select
                id="target-metal"
                className="mode-select"
                value={targetMetal}
                disabled={!!busy || running}
                onChange={e => setTargetMetal(e.target.value)}
              >
                <option value="18K Yellow Gold">18K Yellow Gold</option>
                <option value="18K White Gold">18K White Gold</option>
                <option value="18K Rose Gold">18K Rose Gold</option>
                <option value="14K Yellow Gold">14K Yellow Gold</option>
                <option value="14K White Gold">14K White Gold</option>
                <option value="Platinum 950">Platinum 950</option>
              </select>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12.5px',
                  margin: '10px 0 8px',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <input
                  type="checkbox"
                  checked={autoBuildOnUpload}
                  disabled={!!busy || running}
                  onChange={e => setAutoBuildOnUpload(e.target.checked)}
                />
                <span>
                  <strong>Auto-start 3D build</strong> on Colab L4 right after upload
                </span>
              </label>

              <button
                className="primary full"
                disabled={(!file && !session) || !!busy || !!session?.analysis || !config?.visionConfigured || running}
                onClick={study}
              >
                {busy ? <span className="spinner" /> : <Icon kind="layers" />}
                {busy
                  ? (notice.includes('retry')?'Retrying saved photo…':'Analyzing saved photo…')
                  : session?.analysis
                    ? `${session.analysis.category.charAt(0).toUpperCase() + session.analysis.category.slice(1)} analyzed ✓`
                    : session?.analysisStatus==='failed'
                      ? 'Retry saved photo'
                    : autoBuildOnUpload
                      ? 'Upload & Build 3D Jewelry'
                      : 'Analyze jewelry & stones'}
                <span className="arrow">↗</span>
              </button>
              <p className="muted tiny">
                Original image preserved untouched.{' '}
                {session?.analysisModel || config?.visionModel
                  ? `Vision: ${session?.analysisModel ?? config?.visionModel}.`
                  : 'Configure GEMINI_API_KEY in .env.local.'}
              </p>
            </section>
            {session && <p className="session-id">Session {session.id.slice(0, 8)} · US {ringSizeUs} ({ringSizeToMm(ringSizeUs)} mm)</p>}
          </aside>

          <section className="results" aria-live="polite">
            {error && (
              <div className="error" role="alert">
                <strong>Needs attention</strong>
                <p>{error}</p>
              </div>
            )}
            {notice && <div className="notice">{notice}</div>}
            {busy && (
              <div className="progress-note">
                <span className="spinner" />
                {busy}
              </div>
            )}

            {!analysis ? (
              <section className="empty-state panel">
                <p className="eyebrow">4-STEP JEWELRY PIPELINE</p>
                <h2>Upload a jewelry photo to begin.</h2>
                <p>
                  We detect every gemstone across rings, earrings, pendants, necklaces, bracelets, bangles, and brooches, generate a hollow metal semi-mount, reconstruct the 3D piece on Colab L4, seat customizable CAD gemstones, and export editable `.3dm` / `.stl` files for your CAD vendor.
                </p>
                <div className="empty-features">
                  <span>Hollow semi-mount metal</span>
                  <span>Independent CAD diamonds</span>
                  <span>Exact mm .3dm &amp; .step export</span>
                </div>
              </section>
            ) : (
              <>
                <div className="result-heading">
                  <div>
                    <p className="eyebrow">ACTIVE {analysis.category.toUpperCase()} PROJECT</p>
                    <h2>{analysis.title}</h2>
                    <p>{analysis.summary}</p>
                  </div>
                  <span className="badge">{analysis.category}</span>
                </div>

                {step === 'gates' && (
                  <FiveGatePipeline
                    session={session}
                    job={job}
                    busy={busy}
                    running={running}
                    relayConnected={relayConnected}
                    onStartColabPipeline={() => queueOpenSourceSemimount('')}
                    onRetryPipeline={() => queueOpenSourceSemimount('')}
                    onApproveSemimount={async () => {
                      if (!job) return;
                      setBusy('Approving Gate 2 metal image & starting Gate 3 TRELLIS.2…');
                      setError('');
                      try {
                        const updatedJob = await api<Job>(`/api/jobs/${job.id}/retry`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ stage: 'approve_semimount' }),
                        });
                        setJob(updatedJob);
                        const updatedSession = await api<LabSession>(`/api/sessions/${session.id}`);
                        setSession(updatedSession);
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setBusy('');
                      }
                    }}
                    viewerSlot={
                      has3D && job?.modelUrl ? (
                        <MetalViewer key={job.id} url={job.modelUrl} jobId={job.id} session={session} />
                      ) : null
                    }
                    exportSlot={
                      has3D ? (
                        <VendorHandoff
                          session={session}
                          job={job}
                          ringSizeUs={ringSizeUs}
                          targetMetal={targetMetal}
                          onRingSizeChange={setRingSizeUs}
                          onTargetMetalChange={setTargetMetal}
                          onExportCad={exportVendorCad}
                          exportingCad={exportingCad}
                        />
                      ) : null
                    }
                  />
                )}

                {step === 'study' && (
                  <>
                    <div className="stats">
                      <div>
                        <strong>{analysis.stones.length}</strong>
                        <span>gemstones detected</span>
                      </div>
                      <div>
                        <strong>{analysis.category === 'ring' ? `US ${ringSizeUs}` : `${targetDimensionMm} mm`}</strong>
                        <span>{analysis.category === 'ring' ? `${ringSizeToMm(ringSizeUs)} mm inner bore` : (DEFAULT_CATEGORY_DIMENSIONS_MM[analysis.category]?.label ?? 'target size')}</span>
                      </div>
                      <div>
                        <strong>{analysis.symmetry?.isBilaterallySymmetric ? 'Symmetric' : 'Custom'}</strong>
                        <span>{analysis.jewelry?.subType && analysis.jewelry.subType !== 'unknown' ? analysis.jewelry.subType : (analysis.ring.shankStyle ?? analysis.category)} · {analysis.ring.settingType}</span>
                      </div>
                    </div>

                    <div className="button-row study-actions">
                      {hasParametricStudio && (
                        <button
                          className="primary"
                          onClick={() => {
                            setStudioMode('parametric');
                            setStep('studio3d');
                          }}
                        >
                          {routing.parametricStudio === 'earring'
                            ? 'Open Parametric NURBS 3D Earring Studio →'
                            : routing.parametricStudio === 'repeating'
                              ? `Open Parametric Modular 3D ${analysis.category.charAt(0).toUpperCase() + analysis.category.slice(1)} →`
                              : 'Open Parametric NURBS 3D Ring Studio →'}
                        </button>
                      )}
                      <button className={hasParametricStudio ? 'secondary' : 'primary'} onClick={() => setStep('semimount')}>
                        Neural Semi-Mount + TRELLIS.2 (Colab L4) →
                      </button>
                      <a className="secondary" href={`/api/assets/${session.id}/analysis.json?download=1`}>
                        Download Stone Blueprint JSON
                      </a>
                    </div>

                    <div className="image-grid">
                      {session.diagrams?.map(d => (
                        <ImageCard key={`${d.name}-${session.analysisRevision}`} {...d} badge="Detected" />
                      ))}
                    </div>

                    <StoneReview key={session.analysisRevision} session={session} disabled={!!busy || running} onSave={saveStones} />

                    <section className="panel table-panel">
                      <div className="section-title">
                        <Icon />
                        <h3>Detected gemstones ({stones.length})</h3>
                      </div>
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>ID</th>
                              <th>Cut / Role</th>
                              <th>Estimated Dimensions</th>
                              <th>Confidence</th>
                            </tr>
                          </thead>
                          <tbody>
                            {stones.map(s => (
                              <tr key={s.id}>
                                <td>
                                  <strong>{s.id}</strong>
                                  <small>{s.label}</small>
                                </td>
                                <td>
                                  {s.cut}
                                  <small>{s.role}</small>
                                </td>
                                <td>
                                  {s.dimensionsMm.length && s.dimensionsMm.width
                                    ? `${s.dimensionsMm.length} × ${s.dimensionsMm.width} mm`
                                    : `${Math.round(((s.box[3] - s.box[1]) * session.width) / 1000)} × ${Math.round(((s.box[2] - s.box[0]) * session.height) / 1000)} px`}
                                </td>
                                <td>
                                  <span className={`confidence ${s.confidence < 0.65 ? 'low' : ''}`}>
                                    {Math.round(s.confidence * 100)}%
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </>
                )}

                {step === 'semimount' && (
                  <>
                    <SemimountStep
                      session={session}
                      job={job}
                      busy={busy}
                      running={running}
                      relayConnected={relayConnected}
                      relayMessage={relayConnected && !relayCanRun ? 'The connected worker is assigned to another study.' : relay.message}
                      onGenerateFluxPrompt={generateFluxPrompt}
                      onGenerateSemimount={generateSemimount}
                      onUploadSemimount={uploadSemimount}
                      onQueueOpenSourceSemimount={queueOpenSourceSemimount}
                      onQueue3D={queue3D}
                      onResumeVerification={async (stage) => {
                        if (!job) return;
                        setBusy(
                          stage === 'approve_semimount'
                            ? 'Approving Step 3 proof & queuing 3D metal build on Colab L4…'
                            : 'Resuming semi-mount verification…',
                        );
                        setError('');
                        setNotice('');
                        try {
                          const updatedJob = await api<Job>(`/api/jobs/${job.id}/retry`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ stage }),
                          });
                          setJob(updatedJob);
                          if (stage === 'approve_semimount' && session) {
                            const updatedSession = await api<LabSession>(`/api/sessions/${session.id}`);
                            setSession(updatedSession);
                            setNotice('Step 3 proof manually approved — queued for TRELLIS.2 3D build on Colab L4.');
                          }
                          window.dispatchEvent(new Event('jewel-pipeline-updated'));
                        } catch (e) { setError((e as Error).message); }
                        finally { setBusy(''); }
                      }}
                      onCancelJob={async () => {
                        if (!job) return;
                        try {
                          const cancelled = await api<Job>(`/api/jobs/${job.id}`, { method: 'POST' });
                          setJob(cancelled);
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                      onOpen3D={() => setStep('studio3d')}
                    />

                    <details className="reconstruction-details">
                      <summary>Fallback: Manual polygon mask mode or ZIP import</summary>
                      <section className="panel reconstruction">
                        <div className="mask-review">
                          <div className="mask-image">
                            <svg
                              viewBox="0 0 1000 1000"
                              preserveAspectRatio="none"
                              style={{ aspectRatio: `${session.width}/${session.height}` }}
                              aria-label="Gemstone removal preview"
                            >
                              <defs>
                                <mask id="stone-mask">
                                  <rect width="1000" height="1000" fill="white" />
                                  {stones
                                    .filter(s => selected.includes(s.id))
                                    .map(s => (
                                      <polygon key={s.id} points={stonePolygon(s, inset).map(p => p.join(',')).join(' ')} fill="black" />
                                    ))}
                                </mask>
                              </defs>
                              <image href={session.imageUrl} width="1000" height="1000" preserveAspectRatio="none" mask="url(#stone-mask)" />
                            </svg>
                          </div>
                          <div className="mask-options">
                            <label className="field-label">
                              Shrink masks <span>{Math.round(inset * 100)}%</span>
                            </label>
                            <input
                              type="range"
                              min="0"
                              max=".35"
                              step=".01"
                              value={inset}
                              disabled={running}
                              onChange={e => setInset(+e.target.value)}
                            />
                            <label className="checkbox review-confirm">
                              <input type="checkbox" checked={reviewed} disabled={running} onChange={e => setReviewed(e.target.checked)} />
                              Confirm manual mask fallback
                            </label>
                            <div className="button-row">
                              <button
                                className="secondary"
                                disabled={!reviewed || !!busy || running || (mode === 'single' && maskProblems.length > 0)}
                                onClick={() => queue3D(false)}
                              >
                                Queue with manual mask
                              </button>
                              <input
                                ref={resultInput}
                                className="sr-only"
                                type="file"
                                accept=".zip,application/zip"
                                onChange={e => importResult(e.target.files?.[0])}
                              />
                              {job?.status === 'queued' && (
                                <button className="secondary" disabled={!!busy} onClick={() => resultInput.current?.click()}>
                                  Import ZIP
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </section>
                    </details>
                  </>
                )}

                {step === 'studio3d' && (
                  <>
                    <div className="panel" style={{ marginBottom: '0.65rem', padding: '0.65rem 0.9rem' }}>
                      <p className="eyebrow" style={{ margin: 0 }}>
                        EXPERT JEWELRY ROUTER · RECOMMENDED:{' '}
                        {routing.recommendedEngine === 'parametric_cad' ? 'INSTANT PARAMETRIC NURBS CAD' : 'HYBRID NEURAL 3D (COLAB L4)'}
                      </p>
                      <p className="muted tiny" style={{ margin: '0.2rem 0 0' }}>
                        {routing.reason}
                      </p>
                    </div>

                    <div className="button-row study-actions">
                      {hasParametricStudio && (
                        <button
                          className={studioMode === 'parametric' ? 'primary' : 'secondary'}
                          onClick={() => setStudioMode('parametric')}
                        >
                          {routing.parametricStudio === 'earring'
                            ? 'Parametric NURBS Earring CAD'
                            : routing.parametricStudio === 'repeating'
                              ? `Parametric Modular ${analysis.category.charAt(0).toUpperCase() + analysis.category.slice(1)} CAD`
                              : 'Parametric NURBS Ring CAD'}
                        </button>
                      )}
                      {has3D && job?.modelUrl && (
                        <button
                          className={studioMode === 'neural' ? 'primary' : 'secondary'}
                          onClick={() => setStudioMode('neural')}
                        >
                          Neural TRELLIS.2 Mesh
                        </button>
                      )}
                      {hasVendorCadReady && (
                        <button className="secondary" onClick={() => setStep('vendor')}>
                          Vendor CAD (.3dm / .step) →
                        </button>
                      )}
                      <button className="secondary" onClick={() => setStep('semimount')}>
                        {has3D ? '← Semi-Mount' : 'Build Neural 3D on Colab L4 →'}
                      </button>
                    </div>

                    {studioMode === 'neural' && has3D && job?.modelUrl ? (
                      <>
                        <MetalViewer key={job.id} url={job.modelUrl} jobId={job.id} session={session} />
                        <div className="mesh-stats">
                          <strong>Hollow TRELLIS.2 Metal (Hybrid Morph Ready):</strong>
                          <span>{Number(job.report?.faces ?? 0).toLocaleString()} triangles</span>
                          <span>{String(job.report?.components ?? '?')} component(s)</span>
                          <span>{job.report?.watertight ? 'Watertight' : 'Open boundaries'}</span>
                          <span>{Number(job.report?.inferenceSeconds ?? 0).toFixed(1)} s on L4</span>
                        </div>
                      </>
                    ) : routing.parametricStudio === 'earring' ? (
                      <ParametricEarringStudio
                        session={session}
                        targetMetal={targetMetal}
                        onCadExported={async () => {
                          if (!session) return;
                          try {
                            setSession(await api<LabSession>(`/api/sessions/${session.id}`));
                          } catch {}
                        }}
                      />
                    ) : routing.parametricStudio === 'repeating' || shouldUseRepeatingUnitBuilder(analysis) ? (
                      <RepeatingJewelryStudio
                        session={session}
                        onCadExported={async () => {
                          if (!session) return;
                          try {
                            setSession(await api<LabSession>(`/api/sessions/${session.id}`));
                          } catch {}
                        }}
                      />
                    ) : analysis.category === 'ring' ? (
                      <ParametricRingStudio
                        session={session}
                        ringSizeUs={ringSizeUs}
                        targetMetal={targetMetal}
                        onRingSizeChange={setRingSizeUs}
                        onCadExported={async () => {
                          if (!session) return;
                          try {
                            setSession(await api<LabSession>(`/api/sessions/${session.id}`));
                          } catch {}
                        }}
                      />
                    ) : (
                      <p className="notice">
                        Use the verified neural studio for this category. Click “Build Neural 3D on Colab L4 →” above so a procedural template is never substituted for sculpted/other jewelry.
                      </p>
                    )}
                  </>
                )}

                {step === 'vendor' && hasVendorCadReady && (
                  <VendorHandoff
                    session={session}
                    job={job}
                    ringSizeUs={ringSizeUs}
                    targetMetal={targetMetal}
                    onRingSizeChange={setRingSizeUs}
                    onTargetMetalChange={setTargetMetal}
                    onExportCad={exportVendorCad}
                    exportingCad={exportingCad}
                  />
                )}
              </>
            )}
          </section>
        </div>
      </main>
      <footer>
        Jewelry 3D &amp; Vendor CAD Studio
        <span>Photo → Hollow Semi-Mount → 3D CAD Diamonds → .3dm / .step</span>
      </footer>
    </div>
  );
}
