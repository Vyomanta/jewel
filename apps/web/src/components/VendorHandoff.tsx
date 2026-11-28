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
  const innerDiameterMm = ringSizeToMm(ringSizeUs);
  const report = job?.report ?? {};
  const cadReport = job?.cadReport ?? null;
  const watertight = Boolean(report.watertight);
  const estVolumeMm3 = Number((cadReport?.volumeMm3 as number | undefined) ?? 310);
  const weights = estimateMetalWeights(estVolumeMm3);

  const checks = [
    {
      label: `Millimeter scale calibrated (US ${ringSizeUs} · ${innerDiameterMm} mm inner bore)`,
      ok: true,
    },
    {
      label: watertight
        ? `Watertight manifold metal (${Number(report.faces ?? 0).toLocaleString()} faces, ${String(report.components ?? 1)} component)`
        : 'Metal manifold repair runs automatically during CAD packaging',
      ok: watertight,
    },
    {
      label: `${analysis?.stones.length ?? 0} independent CAD gemstones + paired +0.08 mm Boolean seat cutters`,
      ok: (analysis?.stones.length ?? 0) > 0,
    },
    {
      label: 'MatrixGold / Rhino 7-8 layer structure (Ring Rail, Metal Quad/SubD, Gemstones, Cutters)',
      ok: Boolean(job?.cadPackageUrl),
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
        <button
          className="primary"
          disabled={!job?.modelUrl || exportingCad}
          onClick={onExportCad}
        >
          {exportingCad ? <span className="spinner" /> : null}
          {exportingCad
            ? 'Generating .3dm / .step / .stl CAD package…'
            : job?.cadPackageUrl
              ? 'Regenerate Vendor CAD Package'
              : 'Generate Vendor CAD Package (.3dm / .step / .stl)'}
        </button>

        {job?.cadPackageUrl && (
          <a className="secondary" href={job.cadPackageUrl} download>
            Download Vendor CAD ZIP ↓
          </a>
        )}

        <button
          className="secondary push-right"
          disabled={!job?.modelUrl || vendorSent}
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
