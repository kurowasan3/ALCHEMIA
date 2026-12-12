// 計算ワークベンチのグラフ（SVG の文字列を作るだけ。軸・目盛り・単位・凡例を必ず付ける）
//   lineChart：条件を変えたときの量の変化（線）と、今の条件の点
//   barTable：反応前・変化量・反応後の物質量（物質ごとの棒）
export const FILE_VERSION = '0.4.0';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// きりのよい目盛り（1・2・5 × 10^n）
export function niceTicks(min, max, n = 5) {
  if (!(max > min)) { max = min + 1; }
  const span = max - min, raw = span / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw) || 10 * p;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step * 1e-9; v += step) ticks.push(Number(v.toPrecision(12)));
  return { lo, hi, step, ticks };
}
export function tickLabel(v) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) { const e = Math.floor(Math.log10(a)); const m = Number((v / 10 ** e).toPrecision(3)); return `${m}e${e}`; }
  return String(Number(v.toPrecision(6)));
}

// series: [{ name, pts: [[x, y], …], cls?: 'a'|'b'|'c', dash? }]
// marks:  [{ x, y, label }]（今の条件の点）
// x, y:   { label, unit, min?, max? }
export function lineChart({ x, y, series, marks = [], vlines = [], hlines = [], aria, W = 560, H = 260 }) {
  const L = 58, R = 14, T = 14, B = 44;
  const xs = series.flatMap(s => s.pts.map(p => p[0])).concat(marks.map(m => m.x), vlines.map(v => v.x));
  const ys = series.flatMap(s => s.pts.map(p => p[1])).concat(marks.map(m => m.y), hlines.map(h => h.y));
  const fx = niceTicks(x.min ?? Math.min(...xs), x.max ?? Math.max(...xs));
  const fy = niceTicks(y.min ?? Math.min(0, ...ys), y.max ?? Math.max(...ys));
  const X = (v) => L + (v - fx.lo) / (fx.hi - fx.lo) * (W - L - R);
  const Y = (v) => H - B - (v - fy.lo) / (fy.hi - fy.lo) * (H - B - T);
  const ok = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]);
  const path = (pts) => pts.filter(ok).map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(Math.max(fy.lo, Math.min(fy.hi, p[1]))).toFixed(1)}`).join('');
  const legend = series.filter(s => s.name);
  return `<figure class="cchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria || `${y.label}と${x.label}の関係`)}">
    ${fy.ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${L - 6}" y="${Y(v) + 4}" class="ax" text-anchor="end">${tickLabel(v)}</text>`).join('')}
    ${fx.ticks.map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${H - B}" class="grid"/><text x="${X(v)}" y="${H - B + 16}" class="ax" text-anchor="middle">${tickLabel(v)}</text>`).join('')}
    <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis"/>
    <text x="${(L + W - R) / 2}" y="${H - 6}" class="axl" text-anchor="middle">${esc(x.label)}${x.unit ? ` [${esc(x.unit)}]` : ''}</text>
    <text x="14" y="${(T + H - B) / 2}" class="axl" text-anchor="middle" transform="rotate(-90 14 ${(T + H - B) / 2})">${esc(y.label)}${y.unit ? ` [${esc(y.unit)}]` : ''}</text>
    ${vlines.map(v => `<line x1="${X(v.x)}" x2="${X(v.x)}" y1="${T}" y2="${H - B}" class="ref"/>${v.label ? `<text x="${X(v.x) + 4}" y="${T + 12}" class="lab">${esc(v.label)}</text>` : ''}`).join('')}
    ${hlines.map(h => `<line x1="${L}" x2="${W - R}" y1="${Y(h.y)}" y2="${Y(h.y)}" class="ref"/>${h.label ? `<text x="${W - R - 4}" y="${Y(h.y) - 4}" class="lab" text-anchor="end">${esc(h.label)}</text>` : ''}`).join('')}
    ${series.map((s, i) => `<path d="${path(s.pts)}" class="ser s${s.cls || 'abc'[i % 3]}${s.dash ? ' dash' : ''}"/>`).join('')}
    ${marks.filter(m => ok([m.x, m.y])).map(m => `<circle cx="${X(m.x)}" cy="${Y(m.y)}" r="5" class="mark"/>${m.label ? `<text x="${X(m.x) > W * 0.72 ? X(m.x) - 8 : X(m.x) + 8}" y="${Y(m.y) - 8}" class="lab" text-anchor="${X(m.x) > W * 0.72 ? 'end' : 'start'}">${esc(m.label)}</text>` : ''}`).join('')}
  </svg>${legend.length > 1 || (legend.length && marks.length) ? `<figcaption class="legend">${legend.map((s, i) => `<span><i class="s${s.cls || 'abc'[series.indexOf(s) % 3]}${s.dash ? ' dash' : ''}"></i>${esc(s.name)}</span>`).join('')}${marks.length ? '<span><i class="dot"></i>今の条件</span>' : ''}</figcaption>` : ''}</figure>`;
}

// 反応前・変化量・反応後（物質量）を物質ごとの棒で。rows: [{ name（TeX 不可・表示用の文字）, before, change, after }]
export function barTable({ rows, unit = 'mol', aria = '反応前と反応後の物質量' }) {
  const W = 560, rowH = 30, L = 96, R = 70, T = 26;
  const H = T + rows.length * rowH + 30;
  const max = Math.max(...rows.flatMap(r => [r.before, r.after]), 1e-12);
  const S = (v) => (W - L - R) * v / max;
  return `<figure class="cchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    <text x="${L}" y="16" class="axl">物質量 [${esc(unit)}]（上の細い棒：反応前、下の太い棒：反応後）</text>
    ${rows.map((r, i) => {
      const y = T + i * rowH;
      return `<text x="${L - 8}" y="${y + 18}" class="ax" text-anchor="end">${esc(r.name)}</text>
        <rect x="${L}" y="${y + 3}" width="${S(r.before).toFixed(1)}" height="7" class="bar before"/>
        <rect x="${L}" y="${y + 12}" width="${S(r.after).toFixed(1)}" height="12" class="bar after ${r.limiting ? 'lim' : ''} ${r.side === 'R' ? 'prod' : ''}"/>
        <text x="${L + S(Math.max(r.before, r.after)) + 6}" y="${y + 21}" class="lab">${esc(r.afterText ?? '')}</text>`;
    }).join('')}
    <line x1="${L}" x2="${L}" y1="${T}" y2="${H - 26}" class="axis"/>
  </svg><figcaption class="legend"><span><i class="bar-b"></i>反応前</span><span><i class="bar-a"></i>反応後（反応物）</span><span><i class="bar-p"></i>反応後（生成物）</span><span><i class="bar-l"></i>使い切る物質（限定反応物）</span></figcaption></figure>`;
}
