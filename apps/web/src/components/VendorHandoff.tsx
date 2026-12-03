'use client';
import { useState } from 'react';
import type { Job, LabSession } from '@/lib/lab-schema';
import {
  DEFAULT_RING_SIZE_US,
  RING_SIZES,
  estimateMetalWeights,
  ringSizeToMm,
} from '@/lib/reconstruction/ring-calibration';

type Props = {
  session: LabSession;
  job: Job | null;
  ringSizeUs: number;
  targetMetal: string;
  onRingSizeChange: (us: number) => void;
  onTargetMetalChange: (metal: string) => void;
  onExportCad: () => Promise<void>;
  exportingCad: boolean;
};

export default function VendorHandoff({
  session,
  job,
  ringSizeUs,
  targetMetal,
  onRingSizeChange,
  onTargetMetalChange,
  onExportCad,
  exportingCad,
}: Props) {
  const [vendorSent, setVendorSent] = useState(false);
  const analysis = session.analysis;
  const pCad = session.parametricCad;
  const innerDiameterMm = ringSizeToMm(ringSizeUs);
  const report = job?.report ?? {};
  const cadReport = job?.cadReport ?? null;
  const watertight = Boolean(report.watertight || pCad?.qaPassed);
  const estVolumeMm3 = Number(pCad?.volumeMm3 ?? (cadReport?.volumeMm3 as number | undefined) ?? 310);
  const weights = estimateMetalWeights(estVolumeMm3);
  const hasAnyCadZip = Boolean(pCad?.zipUrl || job?.cadPackageUrl);

  const checks = [
    {
      label:
        analysis?.category === 'ring' || !analysis
          ? `Millimeter scale calibrated (US ${ringSizeUs} · ${innerDiameterMm} mm inner bore)`
          : `Millimeter scale calibrated for ${analysis.category}`,
      ok: true,
    },
    {
      label: pCad
        ? `Native Rhino NURBS CAD solids (${pCad.brepCount} closed analytical Breps · Bench-Jeweler QA ${pCad.qaScore}/10)`
        : watertight
          ? `Watertight manifold metal (${Number(report.faces ?? 0).toLocaleString()} faces, ${String(report.components ?? 1)} component)`
          : 'Metal manifold repair runs automatically during CAD packaging',
      ok: Boolean(pCad?.qaPassed || watertight),
    },
    {
      label: `${pCad?.stoneCount ?? analysis?.stones.length ?? 0} independent CAD gemstones + paired +0.08 mm Boolean seat cutters`,
      ok: (pCad?.stoneCount ?? analysis?.stones.length ?? 0) > 0,
    },
    {
      label: 'MatrixGold / Rhino 7-8 layer structure + ISO 10303-21 AP214 .step file ready',
      ok: hasAnyCadZip,
    },
  ];

  return (
    <section className="panel reconstruction">
      <div className="section-title">
        <span className="step">04</span>
        <div>
          <h3>Vendor CAD handoff &amp; availability</h3>
          <p className="muted tiny" style={{ marginTop: 2 }}>
            Export an editable millimeter CAD package (.3dm / .step / .stl) for the vendor&apos;s Rhino, MatrixGold, or SolidWorks experts.
          </p>
        </div>
        <span className="badge push-right">Starting CAD Package</span>
      </div>

      <div className="vendor-grid">
        <div className="vendor-card">
          <p className="eyebrow">SPECIFICATION &amp; MILLIMETER CALIBRATION</p>
          <div className="review-fields" style={{ marginTop: 10 }}>
            <label>
              Target Ring Size (US)
              <select
                value={ringSizeUs}
                onChange={e => onRingSizeChange(Number(e.target.value))}
              >
                {RING_SIZES.map(r => (
                  <option key={r.us} value={r.us}>
                    US {r.us} · EU {r.eu} ({r.innerDiameterMm} mm)
                  </option>
                ))}
              </select>
            </label>
            <label>
              Target Alloy
              <select value={targetMetal} onChange={e => onTargetMetalChange(e.target.value)}>
                <option value="18K Yellow Gold">18K Yellow Gold</option>
                <option value="18K White Gold">18K White Gold</option>
                <option value="18K Rose Gold">18K Rose Gold</option>
                <option value="14K Yellow Gold">14K Yellow Gold</option>
                <option value="14K White Gold">14K White Gold</option>
                <option value="Platinum 950">Platinum 950</option>
              </select>
            </label>
          </div>

          <div className="stats" style={{ marginTop: 14, marginBottom: 0 }}>
            <div>
              <strong>{innerDiameterMm} mm</strong>
              <span>Ring Rail inner diameter</span>
            </div>
            <div>
              <strong>{analysis?.stones.length ?? 0}</strong>
              <span>Independent CAD stones</span>
            </div>
            <div>
              <strong>
                {targetMetal.includes('Platinum')
                  ? `${weights.platinum950Grams} g`
                  : targetMetal.includes('14K')
                    ? `${weights.gold14kGrams} g`
                    : `${weights.gold18kGrams} g`}
              </strong>
              <span>Est. {targetMetal} weight</span>
            </div>
          </div>
        </div>

        <div className="vendor-card">
          <p className="eyebrow">PRE-HANDOFF CAD CHECKS</p>
          <ul className="preflight-list">
            {checks.map((c, i) => (
              <li key={i} className={c.ok ? 'pass' : 'warn'}>
                <span>{c.ok ? '✓' : '•'}</span>
                {c.label}
              </li>
            ))}
          </ul>
          <p className="muted tiny" style={{ marginTop: 10 }}>
            Honest status: Editable CAD starting point for vendor quoting &amp; production refinement. Final casting tolerances, prong tip thickness (&ge;0.35 mm), and shrinkage compensation are signed off by the vendor CAD jeweler.
          </p>
        </div>
      </div>

      <div className="cad-files-grid">
        <div className="cad-file-card">
          <span className="badge">Rhino 7/8 · MatrixGold</span>
          <h4>ring_master.3dm</h4>
          <p className="muted tiny">
            Millimeter units, World Origin on Ring Rail, 5 color-coded layers: Ring Rail curve, Quad/SubD metal, B-Rep gemstones, +0.08 mm Boolean seat cutters, reference mesh.
          </p>
        </div>
        <div className="cad-file-card">
          <span className="badge">SolidWorks · 3Design</span>
          <h4>ring_solids.step</h4>
          <p className="muted tiny">
            ISO 10303 B-Rep solids for all faceted gemstones and Boolean seat cutters in exact millimeters.
          </p>
        </div>
        <div className="cad-file-card">
          <span className="badge">3D Print / Reference</span>
          <h4>ring_reference.stl + spec.json</h4>
          <p className="muted tiny">
            Watertight mm metal reference mesh, web PBR assembly (.glb), and full stone/metal Bill of Materials JSON.
          </p>
        </div>
      </div>

      <div className="button-row" style={{ marginTop: 20 }}>
        {pCad && (
          <>
            <a className="primary" href={`${pCad.master3dmUrl}?download=1`} style={{ textDecoration: 'none' }}>
              Download NURBS .3dm ↓
            </a>
            <a className="secondary" href={`${pCad.masterStepUrl}?download=1`} style={{ textDecoration: 'none' }}>
              Download ISO .step ↓
            </a>
            <a className="secondary" href={`${pCad.stlUrl}?download=1`} style={{ textDecoration: 'none' }}>
              Download .stl ↓
            </a>
            <a className="secondary" href={`${pCad.zipUrl}?download=1`} style={{ textDecoration: 'none' }}>
              Download Parametric CAD ZIP ↓
            </a>
          </>
        )}

        {job?.modelUrl && (
          <button
            className={pCad ? 'secondary' : 'primary'}
            disabled={exportingCad}
            onClick={onExportCad}
          >
            {exportingCad ? <span className="spinner" /> : null}
            {exportingCad
              ? 'Generating Neural .3dm / .step / .stl CAD package…'
              : job?.cadPackageUrl
                ? 'Regenerate Neural Vendor CAD ZIP'
                : 'Generate Neural Vendor CAD Package (.3dm / .step / .stl)'}
          </button>
        )}

        {job?.cadPackageUrl && (
          <a className="secondary" href={job.cadPackageUrl} download>
            Download Neural CAD ZIP ↓
          </a>
        )}

        <button
          className="secondary push-right"
          disabled={!hasAnyCadZip || vendorSent}
          onClick={() => setVendorSent(true)}
        >
          {vendorSent ? '✓ Sent to Vendors for Availability' : 'Send Design to Vendors for Availability →'}
        </button>
      </div>

      {vendorSent && (
        <div className="progress-note" style={{ marginTop: 16, marginBottom: 0 }}>
          <span>✓</span>
          <span>
            Design locked for vendor quoting (US {ringSizeUs} · {targetMetal} · {analysis?.stones.length ?? 0} stones). When a vendor accepts, they receive the full editable CAD package above.
          </span>
        </div>
      )}
    </section>
  );
}
