/* ═══════════════════════════════════════════════════════════════════════════
   WhatsApi Workspace charts — dependency-free SVG chart kit.
   Theme-aware (colors from CSS vars), tooltips, responsive via viewBox.
   Exposes window.SAASCharts.
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#00a884', '#53bdeb', '#a78bfa', '#f5b544', '#ef5350', '#22d3ee', '#f09ac9', '#8bc34a'];
  let tipEl = null;

  function ensureTip() {
    if (tipEl) return tipEl;
    tipEl = document.createElement('div');
    tipEl.className = 'chart-tip';
    document.body.appendChild(tipEl);
    return tipEl;
  }

  function el(tag, attrs) {
    const node = document.createElementNS(NS, tag);
    for (const key of Object.keys(attrs || {})) node.setAttribute(key, attrs[key]);
    return node;
  }

  function css(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }

  const fmt = {
    int: (v) => Math.round(Number(v) || 0).toLocaleString(),
    money: (v) => '$' + Math.round(Number(v) || 0).toLocaleString(),
    compact: (v) => {
      v = Number(v) || 0;
      if (Math.abs(v) >= 1000000) return (v / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
      if (Math.abs(v) >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
      return String(Math.round(v));
    },
    moneyCompact: (v) => '$' + fmt.compact(v),
    pct: (v) => (Math.round((Number(v) || 0) * 10) / 10) + '%',
    score: (v) => (Math.round((Number(v) || 0) * 10) / 10) + ' / 5',
    day: (iso) => {
      const d = new Date(iso + (iso.length === 10 ? 'T00:00:00' : ''));
      const locale = (window.I18N && I18N.locale()) || undefined;
      return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
    },
    time: (ms) => {
      const locale = (window.I18N && I18N.locale()) || undefined;
      return new Date(Number(ms)).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    },
    ago: (ms) => {
      const s = Math.max(1, Math.floor((Date.now() - Number(ms)) / 1000));
      const t = (key, n) => (window.I18N ? I18N.t(key, { n }) : key.replace('{n}', n));
      if (s < 60) return t('{n}s ago', s);
      if (s < 3600) return t('{n}m ago', Math.floor(s / 60));
      if (s < 86400) return t('{n}h ago', Math.floor(s / 3600));
      return t('{n}d ago', Math.floor(s / 86400));
    },
  };

  function niceMax(v) {
    if (v <= 5) return 5;
    const mag = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / mag;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * mag;
  }

  /* Linear tick positions that always render as clean integers on small
     domains (the old 5-point division produced 3.75 / 2.5 / 1.25 which the
     label formatter rounded into a broken-looking 5-4-3-1-0 axis). */
  function tickValues(maxV, target = 4) {
    if (!(maxV > 0)) maxV = 1;
    const rough = maxV / Math.max(target, 2);
    let step;
    if (maxV <= 20) step = Math.max(1, Math.round(rough));
    else {
      const mag = Math.pow(10, Math.floor(Math.log10(rough)));
      const n = rough / mag;
      step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
    }
    const ticks = [];
    for (let v = 0; v <= maxV + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
    return ticks;
  }

  /* Shared "no data yet" placeholder so charts never render as a blank void. */
  function emptyState(node, msg) {
    if (!node || node.children.length) return;
    const box = document.createElement('div');
    box.className = 'chart-empty';
    box.innerHTML = svgInfo + '<span>' + (msg || 'No data yet — this fills in as real traffic arrives.') + '</span>';
    node.appendChild(box);
  }
  const svgInfo = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-6 3 4 4-7"/></svg>';

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function tipOn(html, x, y) {
    const tip = ensureTip();
    tip.innerHTML = html;
    tip.style.display = 'block';
    const rect = tip.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + rect.width > window.innerWidth - 10) left = x - rect.width - 14;
    if (top + rect.height > window.innerHeight - 10) top = y - rect.height - 14;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }
  function tipOff() { if (tipEl) tipEl.style.display = 'none'; }

  /* ── Sparkline ─────────────────────────────────────────────────────── */
  function sparkline(node, data, opts = {}) {
    clear(node);
    const w = opts.width || 108, h = opts.height || 30;
    const vals = (data || []).map((v) => Number(v) || 0);
    if (!vals.length) return;
    const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart', width: w, height: h, 'aria-hidden': 'true' });
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const px = (i) => (i / Math.max(vals.length - 1, 1)) * (w - 4) + 2;
    const py = (v) => h - 3 - ((v - min) / span) * (h - 8);
    const color = opts.color || css('--green-bright', '#25d366');
    let d = '';
    vals.forEach((v, i) => { d += (i ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(v).toFixed(1); });
    const area = d + `L${px(vals.length - 1).toFixed(1)} ${h}L2 ${h}Z`;
    const gid = 'sg' + Math.random().toString(36).slice(2, 8);
    const grad = el('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.appendChild(el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.32 }));
    grad.appendChild(el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }));
    const defs = el('defs'); defs.appendChild(grad); svg.appendChild(defs);
    svg.appendChild(el('path', { d: area, fill: `url(#${gid})` }));
    svg.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    const lastX = px(vals.length - 1), lastY = py(vals[vals.length - 1]);
    svg.appendChild(el('circle', { cx: lastX, cy: lastY, r: 2.6, fill: color }));
    node.appendChild(svg);
  }

  /* ── Line / area chart with axes + tooltip ─────────────────────────── */
  function lineArea(node, seriesDef, opts = {}) {
    clear(node);
    const series = (seriesDef || []).filter((s) => (s.data || []).length);
    if (!series.length) return;
    /* legend when more than one series */
    if (series.length > 1) {
      const lg = document.createElement('div');
      lg.className = 'chart-legend';
      series.forEach((s, si) => {
        const item = document.createElement('span');
        item.className = 'cl-item';
        const dot = document.createElement('i');
        dot.style.background = s.color || PALETTE[si % PALETTE.length];
        item.appendChild(dot);
        item.appendChild(document.createTextNode(s.name || ('series ' + (si + 1))));
        lg.appendChild(item);
      });
      node.appendChild(lg);
    }
    const w = 720, h = opts.height || 240;
    const padL = 44, padR = 12, padT = 12, padB = 26;
    const n = Math.max(...series.map((s) => s.data.length));
    const maxV = niceMax(Math.max(...series.flatMap((s) => s.data.map(Number))) * 1.08);
    const x = (i) => padL + (i / Math.max(n - 1, 1)) * (w - padL - padR);
    const y = (v) => h - padB - (v / maxV) * (h - padT - padB);
    const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart', role: 'img' });
    const defs = el('defs');
    const line = css('--line', 'rgba(148,199,222,0.13)');
    const mute = css('--ink-mute', '#647789');
    const soft = css('--ink-soft', '#9fb1c2');
    const valFmt = opts.valueFormat || fmt.compact;

    /* grid + y labels — integer linear ticks */
    const ticks = tickValues(maxV, 4);
    const plotH = h - padT - padB;
    ticks.forEach((tv) => {
      const gy = h - padB - (tv / maxV) * plotH;
      svg.appendChild(el('line', { x1: padL, x2: w - padR, y1: gy, y2: gy, stroke: line, 'stroke-width': 1 }));
      const label = el('text', { x: padL - 7, y: gy + 3.5, 'text-anchor': 'end', 'font-size': 12, fill: soft });
      label.textContent = valFmt(tv);
      label.setAttribute('opacity', '0.95');
      svg.appendChild(label);
    });
    /* x labels — max ~6 */
    const labels = opts.labels || series[0].labels || [];
    const skip = Math.max(1, Math.ceil(n / 6));
    for (let i = 0; i < n; i += skip) {
      const label = el('text', { x: x(i), y: h - 8, 'text-anchor': 'middle', 'font-size': 11.5, fill: soft });
      label.textContent = labels[i] || (i + 1);
      svg.appendChild(label);
    }

    series.forEach((s, si) => {
      const color = s.color || PALETTE[si % PALETTE.length];
      let d = '';
      s.data.forEach((v, i) => { d += (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(Number(v)).toFixed(1); });
      if (s.fill !== false) {
        const gid = 'lg' + si + Math.random().toString(36).slice(2, 7);
        const grad = el('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
        grad.appendChild(el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.22 }));
        grad.appendChild(el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0.02 }));
        defs.appendChild(grad);
        svg.appendChild(el('path', { d: d + `L${x(s.data.length - 1).toFixed(1)} ${h - padB}L${padL} ${h - padB}Z`, fill: `url(#${gid})` }));
      }
      svg.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    });
    if (defs.firstChild) svg.insertBefore(defs, svg.firstChild);

    /* hover: vertical rule + tooltip */
    const rule = el('line', { y1: padT, y2: h - padB, stroke: soft, 'stroke-width': 1, 'stroke-dasharray': '3 4', opacity: 0 });
    svg.appendChild(rule);
    const dots = series.map((s, si) => {
      const c = el('circle', { r: 3.4, fill: s.color || PALETTE[si % PALETTE.length], stroke: css('--panel', '#0f1826'), 'stroke-width': 1.5, opacity: 0 });
      svg.appendChild(c);
      return c;
    });
    const hit = el('rect', { x: padL, y: 0, width: w - padL - padR, height: h, fill: 'transparent' });
    svg.appendChild(hit);
    svg.addEventListener('mousemove', (ev) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((ev.clientX - rect.left) / rect.width) * w;
      const idx = Math.round(((relX - padL) / Math.max(w - padL - padR, 1)) * (n - 1));
      const i = Math.max(0, Math.min(n - 1, idx));
      rule.setAttribute('x1', x(i)); rule.setAttribute('x2', x(i)); rule.setAttribute('opacity', 0.6);
      let html = '<strong>' + (labels[i] || 'Point ' + (i + 1)) + '</strong>';
      series.forEach((s, si) => {
        if (s.data[i] === undefined) return;
        dots[si].setAttribute('cx', x(i)); dots[si].setAttribute('cy', y(Number(s.data[i]))); dots[si].setAttribute('opacity', 1);
        html += `<div>${s.name}: <b>${valFmt(s.data[i])}</b></div>`;
      });
      tipOn(html, ev.clientX, ev.clientY);
    });
    svg.addEventListener('mouseleave', () => {
      rule.setAttribute('opacity', 0);
      dots.forEach((d) => d.setAttribute('opacity', 0));
      tipOff();
    });
    node.appendChild(svg);
  }

  /* ── Bar chart ─────────────────────────────────────────────────────── */
  function bars(node, data, opts = {}) {
    clear(node);
    const items = (data || []).filter(Boolean);
    if (!items.length) return emptyState(node, 'No messages yet — weekday activity appears with real traffic.');
    const w = 720, h = opts.height || 230;
    const padL = 44, padR = 10, padT = 14, padB = 30;
    const maxV = niceMax(Math.max(...items.map((d) => Number(d.value))) * 1.08);
    const bw = (w - padL - padR) / items.length;
    const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'chart', role: 'img' });
    const line = css('--line', 'rgba(148,199,222,0.18)');
    const mute = css('--ink-mute', '#647789');
    const valFmt = opts.valueFormat || fmt.compact;
    const ticks = tickValues(maxV, 3);
    ticks.forEach((tv) => {
      const gy = h - padB - (tv / maxV) * (h - padT - padB);
      svg.appendChild(el('line', { x1: padL, x2: w - padR, y1: gy, y2: gy, stroke: line, 'stroke-width': 1 }));
      const label = el('text', { x: padL - 7, y: gy + 3.5, 'text-anchor': 'end', 'font-size': 12, fill: css('--ink-soft', '#9fb1c2') });
      label.textContent = valFmt(tv);
      svg.appendChild(label);
    });
    items.forEach((d, i) => {
      const color = d.color || css('--green', '#00a884');
      const bh = Math.max(2, (Number(d.value) / maxV) * (h - padT - padB));
      const bx = padL + i * bw + bw * 0.18;
      const by = h - padB - bh;
      const rect = el('rect', { x: bx, y: by, width: bw * 0.64, height: bh, rx: Math.min(5, bw * 0.2), fill: color, opacity: 0.88 });
      rect.addEventListener('mousemove', (ev) => tipOn(`<strong>${d.label}</strong><div>${valFmt(d.value)}${d.hint ? ' · ' + d.hint : ''}</div>`, ev.clientX, ev.clientY));
      rect.addEventListener('mouseleave', tipOff);
      svg.appendChild(rect);
      if (items.length <= 16 || i % Math.ceil(items.length / 12) === 0) {
        const label = el('text', { x: bx + bw * 0.32, y: h - 9, 'text-anchor': 'middle', 'font-size': 10.5, fill: css('--ink-soft', '#9fb1c2') });
        label.textContent = d.label;
        svg.appendChild(label);
      }
    });
    node.appendChild(svg);
  }

  /* ── Donut ─────────────────────────────────────────────────────────── */
  function donut(node, data, opts = {}) {
    clear(node);
    const items = (data || []).filter((d) => Number(d.value) > 0);
    if (!items.length) return emptyState(node, 'No messages yet — the type split appears with real traffic.');
    const size = opts.size || 180, cx = size / 2, cy = size / 2, r = size / 2 - 8, ir = r - 22;
    const total = items.reduce((a, d) => a + Number(d.value), 0) || 1;
    const svg = el('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'chart' });
    let angle = -Math.PI / 2;
    items.forEach((d, i) => {
      const frac = Number(d.value) / total;
      const end = angle + frac * Math.PI * 2;
      const large = frac > 0.5 ? 1 : 0;
      const p = (a, rad) => [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
      const [x1, y1] = p(angle, r), [x2, y2] = p(end, r);
      const [x3, y3] = p(end, ir), [x4, y4] = p(angle, ir);
      const dPath = `M${x1} ${y1}A${r} ${r} 0 ${large} 1 ${x2} ${y2}L${x3} ${y3}A${ir} ${ir} 0 ${large} 0 ${x4} ${y4}Z`;
      const color = d.color || PALETTE[i % PALETTE.length];
      const path = el('path', { d: dPath, fill: color, opacity: 0.92 });
      path.addEventListener('mousemove', (ev) => tipOn(`<strong>${d.label}</strong><div>${fmt.int(d.value)} · ${fmt.pct(frac * 100)}</div>`, ev.clientX, ev.clientY));
      path.addEventListener('mouseleave', tipOff);
      svg.appendChild(path);
      angle = end;
    });
    const txt = el('text', { x: cx, y: cy - 3, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': 800, fill: css('--ink', '#e8eff6') });
    txt.textContent = fmt.compact(total);
    const sub = el('text', { x: cx, y: cy + 14, 'text-anchor': 'middle', 'font-size': 9.5, fill: css('--ink-mute', '#647789') });
    sub.textContent = (opts.centerLabel || 'total').toUpperCase();
    svg.appendChild(txt); svg.appendChild(sub);
    node.appendChild(svg);
    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    legend.style.justifyContent = 'center';
    items.slice(0, 6).forEach((d, i) => {
      const lg = document.createElement('span');
      lg.className = 'lg';
      lg.innerHTML = `<span class="dot" style="background:${d.color || PALETTE[i % PALETTE.length]}"></span>${d.label} <b style="color:var(--ink-soft)">${fmt.pct((Number(d.value) / total) * 100)}</b>`;
      legend.appendChild(lg);
    });
    node.appendChild(legend);
  }

  /* ── Heatmap (24 hourly cells) ─────────────────────────────────────── */
  function heatmap(node, hourly, opts = {}) {
    clear(node);
    const map = new Map((hourly || []).map((r) => [Number(r.hour), Number(r.total)]));
    const totalMsgs = (hourly || []).reduce((a, r) => a + Number(r.total || 0), 0);
    if (!totalMsgs) return emptyState(node, 'No traffic yet — the busiest hours light up as messages arrive.');
    const maxV = Math.max(1, ...(hourly || []).map((r) => Number(r.total)));
    const wrap = document.createElement('div');
    wrap.className = 'heat';
    for (let hr = 0; hr < 24; hr++) {
      const v = map.get(hr) || 0;
      const alpha = 0.08 + 0.92 * Math.pow(v / maxV, 0.75);
      const cell = document.createElement('div');
      cell.className = 'heat-cell';
      cell.style.background = `rgba(0, 168, 132, ${alpha.toFixed(3)})`;
      if (v > 0) cell.style.boxShadow = v / maxV > 0.72 ? '0 0 8px rgba(0,211,102,0.5)' : 'none';
      cell.title = `${String(hr).padStart(2, '0')}:00 — ${fmt.int(v)} messages`;
      wrap.appendChild(cell);
    }
    node.appendChild(wrap);
    const labels = document.createElement('div');
    labels.className = 'heat-labels';
    labels.innerHTML = '<span>00</span><span>04</span><span>08</span><span>12</span><span>16</span><span>20</span><span>24</span>';
    node.appendChild(labels);
  }

  /* ── Funnel ────────────────────────────────────────────────────────── */
  function funnel(node, steps, opts = {}) {
    clear(node);
    const items = (steps || []).filter((s) => Number(s.value) > 0);
    if (!items.length) return emptyState(node, opts.emptyMsg || 'Nothing sent yet — the funnel fills in after your first real message.');
    const maxV = Math.max(...items.map((s) => Number(s.value)));
    const wrap = document.createElement('div');
    wrap.className = 'funnel';
    items.forEach((s, i) => {
      const frac = Number(s.value) / maxV;
      const row = document.createElement('div');
      row.className = 'funnel-step';
      const colors = ['#2fd98f', '#19c37d', '#0fa37a', '#0b8a6c', '#08745c', '#065f4c'];
      const prev = i > 0 ? items[i - 1].value : null;
      const convPct = prev ? (Number(s.value) / Number(prev)) * 100 : null;
      const conv = convPct != null ? fmt.pct(convPct) : '';
      const dropCls = convPct != null && convPct < 45 ? 'big-drop' : convPct != null && convPct < 70 ? 'mid-drop' : '';
      row.innerHTML =
        `<div class="funnel-bar" style="width:${Math.max(10, frac * 100).toFixed(1)}%;background:linear-gradient(90deg,${colors[i % colors.length]},${colors[i % colors.length]}bb)">${fmt.compact(s.value)}</div>` +
        `<div class="funnel-meta">${s.label}${conv ? ` · <strong class="${dropCls}">${conv}</strong> from previous step` : ''}</div>`;
      wrap.appendChild(row);
    });
    node.appendChild(wrap);
  }

  window.SAASCharts = { sparkline, lineArea, bars, donut, heatmap, funnel, emptyState, fmt, PALETTE };
})();
