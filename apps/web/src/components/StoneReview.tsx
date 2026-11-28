'use client';
import { useRef, useState } from 'react';
import type { LabSession, Stone } from '@/lib/lab-schema';
import { stonePolygon, StoneSchema } from '@/lib/lab-schema';

function nextManualId(stones: Stone[]): string {
  const used = new Set(stones.map(s => s.id));
  let n = 1;
  while (used.has(`G${String(n).padStart(3, '0')}`)) n++;
  return `G${String(n).padStart(3, '0')}`;
}

export default function StoneReview({ session, onSave, disabled }: { session: LabSession; onSave: (stones: Stone[]) => Promise<void>; disabled: boolean }) {
  const [draft, setDraft] = useState(() => structuredClone(session.analysis!.stones));
  const [id, setId] = useState(draft[0]?.id ?? '');
  const [drag, setDrag] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const stone = draft.find(s => s.id === id) ?? draft[0];

  const update = (next: Stone) => setDraft(all => all.map(s => s.id === next.id ? next : s));

  const addStone = () => {
    const newId = nextManualId(draft);
    const created: Stone = {
      id: newId,
      label: 'Added stone',
      role: draft.length === 0 ? 'center' : 'accent',
      cut: 'round',
      box: [440, 440, 560, 560],
      contour: [],
      dimensionsMm: { length: null, width: null, depth: null },
      confidence: 1,
      source: 'manual',
    };
    setDraft(all => [...all, created]);
    setId(newId);
  };

  const removeSelected = () => {
    if (!stone) return;
    const remaining = draft.filter(s => s.id !== stone.id);
    setDraft(remaining);
    setId(remaining[0]?.id ?? '');
  };

  return (
    <section className="panel observations">
      <h3>Review gemstone shapes and removal outlines</h3>
      <p className="muted tiny">
        Compare each outline with the photograph. Drag numbered points to keep prongs and supporting metal outside the stone mask. Add missed stones or remove false metal-glint detections before running 3D reconstruction.
      </p>
      <div className="button-row" style={{ marginBottom: '0.75rem' }}>
        <button className="secondary" disabled={disabled} onClick={addStone}>+ Add missed stone</button>
        {stone ? <button className="secondary" disabled={disabled} onClick={removeSelected}>Remove selected ({stone.id})</button> : null}
      </div>
      {stone ? (
        <>
          <div className="review-fields">
            <label>
              Stone ({draft.length})
              <select aria-label="Review stone" value={stone.id} onChange={e => setId(e.target.value)}>
                {draft.map(s => <option key={s.id} value={s.id}>{s.id} · {s.label}{s.source === 'pass2_crop' ? ' (zoom)' : s.source === 'manual' ? ' (manual)' : ''}</option>)}
              </select>
            </label>
            <label>
              Cut
              <select aria-label="Correct gemstone cut" disabled={disabled} value={stone.cut} onChange={e => update({ ...stone, cut: e.target.value as Stone['cut'] })}>
                {StoneSchema.shape.cut.options.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label>
              Role
              <select aria-label="Correct gemstone role" disabled={disabled} value={stone.role} onChange={e => update({ ...stone, role: e.target.value as Stone['role'] })}>
                {StoneSchema.shape.role.options.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          </div>
          <svg
            ref={svg}
            className="outline-editor"
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            style={{ aspectRatio: `${session.width}/${session.height}` }}
            aria-label="Editable gemstone outline"
            onPointerMove={e => {
              if (drag === null || disabled) return;
              const rect = svg.current!.getBoundingClientRect();
              const contour = stonePolygon(stone).map((p, i) =>
                i === drag
                  ? [
                      Math.max(0, Math.min(1000, ((e.clientX - rect.left) / rect.width) * 1000)),
                      Math.max(0, Math.min(1000, ((e.clientY - rect.top) / rect.height) * 1000)),
                    ] as [number, number]
                  : p,
              );
              update({ ...stone, contour });
            }}
            onPointerUp={() => setDrag(null)}
            onPointerCancel={() => setDrag(null)}
          >
            <image href={session.imageUrl} width="1000" height="1000" preserveAspectRatio="none" />
            {draft.filter(s => s.id !== stone.id).map(other => (
              <polygon
                key={other.id}
                points={stonePolygon(other).map(p => p.join(',')).join(' ')}
                fill="#468574"
                fillOpacity=".10"
                stroke="#468574"
                strokeWidth="1.5"
                strokeDasharray="6 4"
                onClick={() => setId(other.id)}
              />
            ))}
            <polygon points={stonePolygon(stone).map(p => p.join(',')).join(' ')} fill="#d9aa3a" fillOpacity=".18" stroke="#b07014" strokeWidth="3" />
            {stonePolygon(stone).map(([x, y], i) => (
              <g key={i}>
                <circle
                  cx={x}
                  cy={y}
                  r="10"
                  fill="white"
                  stroke="#a36715"
                  strokeWidth="3"
                  onPointerDown={e => {
                    if (disabled) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDrag(i);
                  }}
                />
                <text x={x + 12} y={y - 10} fontSize="19" stroke="white" strokeWidth="3" paintOrder="stroke" fill="#5a390c" pointerEvents="none">
                  {i + 1}
                </text>
              </g>
            ))}
          </svg>
          <div className="button-row">
            <button className="primary" disabled={disabled} onClick={() => onSave(draft)}>Save reviewed gemstones</button>
            <button className="secondary" disabled={disabled} onClick={() => update({ ...stone, contour: [] })}>Reset selected outline to ellipse</button>
          </div>
          <p className="muted tiny">This corrects visible 2D evidence. It does not measure hidden facets, depth or 3D placement.</p>
        </>
      ) : (
        <div className="button-row">
          <p className="muted tiny">No stones detected (plain band or all detections removed).</p>
          <button className="primary" disabled={disabled} onClick={() => onSave(draft)}>Save 0-stone review</button>
        </div>
      )}
    </section>
  );
}
