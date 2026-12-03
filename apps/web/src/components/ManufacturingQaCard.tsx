'use client';

import type { ManufacturingQaReport } from '@/lib/parametric/jewelry-expert';

export type ParametricCadExportLinks = {
  zipUrl: string;
  master3dmUrl: string;
  masterStepUrl: string;
  stlUrl: string;
  brepCount: number;
  stoneCount: number;
  autoAdjustments: string[];
};

type Props = {
  qa: ManufacturingQaReport;
  exporting: boolean;
  exportError: string;
  exportResult: ParametricCadExportLinks | null;
  onExportCad: () => void;
  canExportServer: boolean;
};

export default function ManufacturingQaCard({
  qa,
  exporting,
  exportError,
  exportResult,
  onExportCad,
  canExportServer,
}: Props) {
  return (
    <div
      className="panel"
      style={{
        marginTop: '0.75rem',
        padding: '0.85rem 1rem',
        borderLeft: `4px solid ${qa.passed ? '#1f7a4c' : '#b83232'}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>
            BENCH-JEWELER MANUFACTURING QA GATE · {qa.passed ? `PASS (${qa.score}/10)` : `NEEDS ADJUSTMENT (${qa.score}/10)`}
          </p>
          <p className="muted tiny" style={{ margin: '0.2rem 0 0' }}>
            Est. 18K Gold: <strong>{qa.estimatedMetalGrams.gold18k} g</strong> · 14K: <strong>{qa.estimatedMetalGrams.gold14k} g</strong> · Pt950:{' '}
            <strong>{qa.estimatedMetalGrams.platinum950} g</strong> · Est. Gems: <strong>{qa.estimatedCaratTotal} ctw</strong>
          </p>
        </div>

        <button
          type="button"
          className="primary"
          disabled={exporting || !canExportServer}
          onClick={onExportCad}
          title={canExportServer ? 'Run casting tolerance enforcement and build native Rhino NURBS .3dm + ISO STEP + STL package' : 'Upload a session photo first to save server CAD packages'}
        >
          {exporting ? <span className="spinner" /> : null}
          {exporting ? 'Building NURBS .3dm & .step…' : 'Export Shopkeeper CAD (.3dm + .step + .stl)'}
        </button>
      </div>

      {qa.autoAdjustments.length > 0 && (
        <div className="notice" style={{ marginTop: 8, padding: '6px 10px', fontSize: 12 }}>
          <strong>Auto-clamped to safe casting tolerances on export:</strong>{' '}
          {qa.autoAdjustments.join(' ')}
        </div>
      )}

      {qa.warnings.length > 0 && (
        <p className="muted tiny" style={{ marginTop: 6, color: '#9c5700' }}>
          {qa.warnings.join(' ')}
        </p>
      )}

      <details style={{ marginTop: 8 }}>
        <summary className="tiny" style={{ cursor: 'pointer' }}>
          Inspect {qa.checks.length} casting tolerance checks
        </summary>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, marginTop: 8 }}>
          {qa.checks.map(c => (
            <div
              key={c.id}
              style={{
                border: '1px solid rgba(128,128,128,0.28)',
                borderRadius: 6,
                padding: '6px 8px',
                fontSize: 12,
              }}
            >
              <strong>
                {c.status === 'pass' ? '✓' : c.status === 'auto_fixed' ? '↺' : c.status === 'warn' ? '!' : '✕'} {c.label}
              </strong>
              <div className="muted tiny">
                Measured: {c.measuredMm} (min {c.minimumMm}
                {c.maximumMm ? `, max ${c.maximumMm}` : ''}) · {c.status.replace('_', ' ')}
              </div>
              <div className="muted tiny">{c.note}</div>
            </div>
          ))}
        </div>
      </details>

      {exportError && (
        <p className="error" style={{ marginTop: 8 }}>
          {exportError}
        </p>
      )}

      {exportResult && (
        <div
          className="notice"
          style={{
            marginTop: 10,
            padding: '10px 12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12.5 }}>
            <strong>Shopkeeper CAD ready</strong> ({exportResult.brepCount} native Rhino NURBS solids · {exportResult.stoneCount} stones · millimeters):
          </span>
          <a href={`${exportResult.master3dmUrl}?download=1`} className="primary" style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}>
            Download .3dm (Rhino NURBS)
          </a>
          <a href={`${exportResult.masterStepUrl}?download=1`} className="secondary" style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}>
            Download .step (ISO AP214)
          </a>
          <a href={`${exportResult.stlUrl}?download=1`} className="secondary" style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}>
            Download .stl
          </a>
          <a href={`${exportResult.zipUrl}?download=1`} className="secondary" style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}>
            Full Vendor ZIP
          </a>
        </div>
      )}
    </div>
  );
}
