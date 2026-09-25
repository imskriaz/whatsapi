/* WhatsAPI Connect — shared UI components (compact, professional). */

import React, { useEffect, useRef, useState } from 'react';

export const f = {
  int: (v) => Math.round(Number(v) || 0).toLocaleString(),
  compact: (v) => {
    v = Number(v) || 0;
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(Math.round(v));
  },
  money: (v) => '$' + f.compact(v),
  pct: (v) => (Math.round((Number(v) || 0) * 10) / 10) + '%',
  ago: (ms) => {
    const s = Math.max(1, Math.floor((Date.now() - Number(ms)) / 1000));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  },
  day: (iso) => new Date(iso + (iso.length === 10 ? 'T00:00:00' : '')).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
};

export function Chip({ children, kind = '' }) {
  return <span className={'wchip' + (kind ? ' wchip-' + kind : '')}>{children}</span>;
}

export function statusChip(st) {
  const kinds = { running: 'green', completed: 'blue', active: 'green', paused: 'amber', scheduled: 'blue', open: 'amber', pending: 'blue', resolved: 'green', approved: 'green', queued: 'amber', sent: 'green', delivered: 'green', read: 'blue', failed: 'red' };
  return <Chip kind={kinds[st] || ''}>{String(st).charAt(0).toUpperCase() + String(st).slice(1)}</Chip>;
}

export function Kpi({ label, value, hint, delta, spark }) {
  return (
    <div className="wkpi" title={hint || ''}>
      <div className="wkpi-label">{label}</div>
      <div className="wkpi-value">{value}</div>
      <div className="wkpi-foot">
        {delta != null && delta !== 0 && <span className={'wdelta ' + (delta >= 0 ? 'up' : 'down')}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%</span>}
        {hint && <span className="whint">{hint}</span>}
      </div>
      {spark && spark.length > 2 && <Spark data={spark} />}
    </div>
  );
}

export function Spark({ data, color = '#00a884' }) {
  const w = 84, h = 22;
  const min = Math.min(...data), max = Math.max(...data), span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * (w - 4) + 2},${h - 3 - ((v - min) / span) * (h - 8)}`).join(' ');
  return (
    <svg className="wspark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Donut({ items, size = 128 }) {
  const total = items.reduce((a, d) => a + d.value, 0) || 1;
  const colors = ['#00a884', '#53bdeb', '#a78bfa', '#f5b544', '#ef5350', '#22d3ee'];
  let angle = -Math.PI / 2;
  const r = size / 2 - 8, ir = r - 20, cx = size / 2, cy = size / 2;
  const p = (a, rad) => [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
  return (
    <div className="wdonut">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        {items.map((d, i) => {
          const frac = d.value / total;
          const end = angle + frac * Math.PI * 2;
          const large = frac > 0.5 ? 1 : 0;
          const [x1, y1] = p(angle, r), [x2, y2] = p(end, r), [x3, y3] = p(end, ir), [x4, y4] = p(angle, ir);
          const path = `M${x1} ${y1}A${r} ${r} 0 ${large} 1 ${x2} ${y2}L${x3} ${y3}A${ir} ${ir} 0 ${large} 0 ${x4} ${y4}Z`;
          angle = end;
          return <path key={i} d={path} fill={colors[i % colors.length]} opacity="0.9" />;
        })}
        <text x={cx} y={cy - 2} textAnchor="middle" fontSize="15" fontWeight="800" fill="currentColor">{f.compact(total)}</text>
        <text x={cx} y={cy + 13} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.55">TOTAL</text>
      </svg>
      <div className="wlegend">
        {items.slice(0, 6).map((d, i) => (
          <span key={i}><i style={{ background: colors[i % colors.length] }} />{d.label} · {f.pct((d.value / total) * 100)}</span>
        ))}
      </div>
    </div>
  );
}

export function Bars({ items, height = 150 }) {
  const max = Math.max(...items.map((d) => d.value), 1);
  return (
    <div className="wbars" style={{ height }}>
      {items.map((d, i) => (
        <div key={i} className="wbar-col" title={`${d.label}: ${f.int(d.value)}`}>
          <div className="wbar" style={{ height: `${Math.max(3, (d.value / max) * 100)}%` }} />
          <span className="wbar-label">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function LineArea({ series, labels, height = 170, money = false }) {
  const w = 640, h = height, padL = 36, padB = 22, padT = 10;
  const n = Math.max(...series.map((s) => s.data.length));
  const maxV = Math.max(...series.flatMap((s) => s.data)) * 1.1 || 1;
  const x = (i) => padL + (i / Math.max(n - 1, 1)) * (w - padL - 10);
  const y = (v) => h - padB - (v / maxV) * (h - padT - padB);
  const fmtV = money ? f.money : f.compact;
  return (
    <svg className="wchart" viewBox={`0 0 ${w} ${h}`} role="img">
      {[0, 1, 2, 3].map((g) => {
        const gy = padT + (g / 3) * (h - padT - padB);
        return (
          <g key={g}>
            <line x1={padL} x2={w - 10} y1={gy} y2={gy} stroke="currentColor" opacity="0.1" />
            <text x={padL - 5} y={gy + 3} textAnchor="end" fontSize="9" fill="currentColor" opacity="0.5">{fmtV(maxV * (1 - g / 3))}</text>
          </g>
        );
      })}
      {series.map((s, si) => {
        const d = s.data.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
        return <path key={si} d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />;
      })}
      {labels.map((lb, i) => (i % Math.ceil(n / 6) === 0) ? (
        <text key={i} x={x(i)} y={h - 6} textAnchor="middle" fontSize="8.5" fill="currentColor" opacity="0.5">{lb}</text>
      ) : null)}
    </svg>
  );
}

export function Funnel({ steps }) {
  const max = Math.max(...steps.map((s) => s.value), 1);
  const colors = ['#25d366', '#00a884', '#0e93c9', '#3d7dd6', '#7a6bd6', '#a259d9', '#c95ab8'];
  return (
    <div className="wfunnel">
      {steps.map((s, i) => (
        <div key={i} className="wfstep">
          <div className="wfbar" style={{ width: `${Math.max(14, (s.value / max) * 100)}%`, background: colors[i % colors.length] }}>{f.compact(s.value)}</div>
          <span className="wfmeta">{s.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, foot, wide = false }) {
  useEffect(() => {
    const onKey = (ev) => { if (ev.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="wmodal-veil" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div className={'wmodal' + (wide ? ' wmodal-wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="wmodal-head">
          <strong>{title}</strong>
          <button type="button" className="wicon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="wmodal-body">{children}</div>
        {foot && <div className="wmodal-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function Toasts() {
  const [toasts, setToasts] = useState([]);
  const shown = useRef([]);
  useEffect(() => {
    window.wToast = (msg, kind = 'ok') => {
      const id = Math.random().toString(36).slice(2);
      shown.current.push({ id, msg, kind });
      setToasts([...shown.current]);
      setTimeout(() => { shown.current = shown.current.filter((t) => t.id !== id); setToasts([...shown.current]); }, 3600);
    };
    return () => { window.wToast = null; };
  }, []);
  return (
    <div className="wtoasts">
      {toasts.map((t) => (
        <div key={t.id} className={'wtoast wtoast-' + t.kind}>{t.kind === 'ok' ? '✓' : t.kind === 'err' ? '⚠' : '⚡'} {t.msg}</div>
      ))}
    </div>
  );
}

export const toast = (msg, kind) => window.wToast?.(msg, kind);

export function Spinner({ label = 'Loading…' }) {
  return <div className="wloading"><span className="wspin" /> {label}</div>;
}

export function Empty({ title, hint }) {
  return (
    <div className="wempty">
      <strong>{title}</strong>
      {hint && <span>{hint}</span>}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="wfield">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
