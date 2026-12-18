// グラフ（SVG の文字列を作るだけ。軸・目盛り・単位・凡例を必ず付ける）。ALCHEMIA の唯一のグラフエンジン
//   lineChart・barTable・stackBar・energyDiagram：計算ワークベンチ（v0.4〜）
//   plot：解説の図（Phase 2）。線の種類・点の形・直接のラベル・範囲の帯・対数の軸・数値の表
//   lineChart：条件を変えたときの量の変化（線）と、今の条件の点
//   barTable：反応前・変化量・反応後の物質量（物質ごとの棒）
export const FILE_VERSION = '0.7.0';
import { esc as escV, rich, richHTML, uid, SERIES, marker, legendGlyph, hatchDef, textW } from '../viz/svg.js';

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
export function barTable({ rows, unit = 'mol', quantity = '物質量', aria = `反応前と反応後の${quantity}` }) {
  const W = 560, rowH = 30, L = 96, R = 70, T = 26;
  const H = T + rows.length * rowH + 30;
  const max = Math.max(...rows.flatMap(r => [r.before, r.after]), 1e-12);
  const S = (v) => (W - L - R) * v / max;
  return `<figure class="cchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    <text x="${L}" y="16" class="axl">${esc(quantity)} [${esc(unit)}]（上の細い棒：反応前、下の太い棒：反応後）</text>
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

// 全体を成分に分けた横長の帯（分圧・熱の収支など）。segments: [{ name, value }]、total（帯の長さの基準）
export function stackBar({ segments, total, unit, aria = '全体と成分の内訳', title = '全圧と分圧' }) {
  const W = 560, H = 92, L = 10, R = 10, y = 30, h = 26;
  const sum = total || segments.reduce((a, s) => a + s.value, 0);
  let x = L;
  const cls = ['sa', 'sb', 'sc', 'sd'];
  const parts = segments.map((sg, i) => {
    const w = (W - L - R) * Math.max(0, sg.value) / sum;
    const out = `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" class="seg ${cls[i % 4]}"/>
      ${w > 60 ? `<text x="${(x + w / 2).toFixed(1)}" y="${y + 17}" class="seglab" text-anchor="middle">${esc(sg.name)}</text>` : ''}
      <text x="${(x + w / 2).toFixed(1)}" y="${y + h + 16}" class="ax" text-anchor="middle">${esc(Number(sg.value.toPrecision(3)))}</text>`;
    x += w;
    return out;
  }).join('');
  return `<figure class="cchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    <text x="${L}" y="18" class="axl">${esc(title)} [${esc(unit)}]：全体 ${esc(Number(sum.toPrecision(4)))}</text>${parts}</svg>
    <figcaption class="legend">${segments.map((sg, i) => `<span><i class="${cls[i % 4]} box"></i>${esc(sg.name)} ${esc(Number(sg.value.toPrecision(3)))} ${esc(unit)}</span>`).join('')}</figcaption></figure>`;
}

// エンタルピー図：levels [{ name, h }]（h は kJ。0 を基準）。dH があれば反応物→生成物の矢印
export function energyDiagram({ levels, unit = 'kJ', dH = null, aria = 'エンタルピー図' }) {
  const mid = uid('eh');   // 矢印の ID は図ごとに変える（同じ画面に 2 つ描いても重ならない）
  const W = 560, H = 240, T = 28, B = 26, L = 70;
  const hs = levels.map(l => l.h), lo = Math.min(...hs), hi = Math.max(...hs);
  const span = hi - lo || 1;
  const y = (h) => T + (hi - h) / span * (H - T - B);
  const n = levels.length, slot = (W - L - 20) / n;
  const bars = levels.map((l, i) => {
    const x0 = L + i * slot + 10, x1 = x0 + slot - 20, yy = y(l.h);
    return `<line x1="${x0.toFixed(1)}" y1="${yy.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${yy.toFixed(1)}" class="lvl"/>
      <text x="${((x0 + x1) / 2).toFixed(1)}" y="${(yy - 6).toFixed(1)}" class="ax" text-anchor="middle">${esc(l.name)}</text>
      <text x="${((x0 + x1) / 2).toFixed(1)}" y="${(yy + 15).toFixed(1)}" class="ax" text-anchor="middle">${esc(Number(l.h.toPrecision(4)))} ${esc(unit)}</text>`;
  }).join('');
  let arrow = '';
  if (dH != null && n >= 2) {
    const r = levels[0], p = levels.find(l => /生成物/.test(l.name)) || levels[1];
    const x = L - 30, y0 = y(r.h), y1 = y(p.h);
    arrow = `<line x1="${x}" y1="${y0.toFixed(1)}" x2="${x}" y2="${y1.toFixed(1)}" class="arr" marker-end="url(#${mid})"/>
      <text x="${x - 4}" y="${((y0 + y1) / 2 + 4).toFixed(1)}" class="axl" text-anchor="end" transform="rotate(-90 ${x - 4} ${((y0 + y1) / 2).toFixed(1)})">ΔH</text>`;
  }
  return `<figure class="cchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    <defs><marker id="${mid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrh"/></marker></defs>
    <text x="8" y="16" class="axl">エンタルピー（上ほど大きい）${dH != null ? `：ΔH = ${esc(Number(dH.toPrecision(4)))} ${esc(unit)}（${dH < 0 ? '下向き＝発熱' : dH > 0 ? '上向き＝吸熱' : '変化なし'}）` : ''}</text>${arrow}${bars}</svg></figure>`;
}

// ---------------------------------------------------------------- 解説の図のグラフ（Phase 2）
// 引数
//   W, H        座標の大きさ。表示する幅と同じにすると、文字の大きさがそのまま画面の px になる（320〜560）
//   x, y        { label, unit, min, max }。y.scale = 'log' で対数の軸（min・max は正）
//   series      [{ name, pts: [[x, y], …], style? }]。style を省くと SERIES の順に色・線の種類・点の形を割り当てる
//   vlines      [{ x, label }]、hlines [{ y, label }]（補助線）
//   bands       [{ x0, x1, label }]（範囲の帯。斜線の模様と文字で示す）
//   marks       [{ x, y, label, series? }]（大事な点。series の点の形で描く）
//   aria        図の内容を言葉で（読み上げ用）。table { head, rows } で数値の表を付ける
// 戻り値 { html, X, Y }（X・Y は値 → 座標。テストで、描いた座標を値に戻して計算と比べるのに使う）
export function plot({ W = 560, H, x, y, series, vlines = [], hlines = [], bands = [], marks = [], aria, table = null, title = '', markEvery = 70 }) {
  H = H || Math.round(Math.min(340, Math.max(230, W * 0.62)));
  const L = 50, R = 12, B = 42;
  // 縦の補助線の文字は図の上の余白に置く。重なるときは 2 段に
  const vl = vlines.filter(v => v.label);
  let T = (title ? 22 : 6) + (vl.length ? 16 : 6);
  const log = y.scale === 'log';
  const xs = series.flatMap(s => s.pts.map(p => p[0]));
  const ys = series.flatMap(s => s.pts.map(p => p[1])).filter(v => !log || v > 0);
  const fx = niceTicks(x.min ?? Math.min(...xs), x.max ?? Math.max(...xs), W < 420 ? 4 : 6);
  let fy;
  if (log) {
    const lo = Math.floor(Math.log10(y.min ?? Math.min(...ys))), hi = Math.ceil(Math.log10(y.max ?? Math.max(...ys)));
    const k = Math.max(1, Math.ceil((hi - lo) / (H < 260 ? 5 : 7)));
    const ticks = []; for (let e = hi; e >= lo; e -= k) ticks.push(e);
    fy = { lo, hi, ticks: ticks.reverse(), log: true };
  } else fy = niceTicks(y.min ?? Math.min(0, ...ys), y.max ?? Math.max(...ys), H < 260 ? 5 : 7);
  const X = (v) => L + (v - fx.lo) / (fx.hi - fx.lo) * (W - L - R);
  const Yr = (v) => H - B - (v - fy.lo) / (fy.hi - fy.lo) * (H - B - T);
  const Y = log ? (v) => Yr(Math.log10(v)) : Yr;
  const ok = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && (!log || p[1] > 0);
  // 補助線の文字：線の右（入らなければ左）に。先に置いた文字と重なるなら反対側、それでも重なれば上の段へ
  const vlab = [];
  for (const v of [...vl].sort((a, b) => a.x - b.x)) {
    const x = X(v.x), w = textW(v.label);
    const opts = [{ anchor: 'start', tx: x + 4, x0: x + 4, x1: x + 4 + w }, { anchor: 'end', tx: x - 4, x0: x - 4 - w, x1: x - 4 }].filter(o => o.x0 >= 0 && o.x1 <= W);
    let pick = null;
    for (let row = 0; !pick && row < 4; row++) for (const o of (opts.length ? opts : [{ anchor: 'end', tx: x - 4, x0: x - 4 - w, x1: x - 4 }])) if (!pick && !vlab.some(a => a.row === row && a.x1 + 6 > o.x0 && o.x1 + 6 > a.x0)) pick = { ...o, row };
    vlab.push({ v, ...pick });
  }
  const extraTop = Math.max(0, ...vlab.map(a => a.row)) * 13;
  T += extraTop;
  const clip = uid('clip'), hatch = uid('hatch');
  const styles = series.map((s, i) => s.style || SERIES[i % SERIES.length]);
  const path = (pts) => pts.filter(ok).map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(2)},${Y(p[1]).toFixed(2)}`).join('');
  // 系列の点（線に沿って一定の間隔で。系列ごとに位置をずらして重ならないように）
  const markersOf = (s, i) => {
    const out = []; let acc = markEvery * (0.35 + 0.5 * i / Math.max(1, series.length)), prev = null;
    for (const p of s.pts.filter(ok)) {
      const q = [X(p[0]), Y(p[1])];
      if (q[1] < T - 1 || q[1] > H - B + 1) { prev = q; continue; }
      if (prev) acc += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      if (acc >= markEvery) { out.push(marker(styles[i].marker, q[0], q[1], 3.8, `mk ${styles[i].cls}`)); acc = 0; }
      prev = q;
    }
    return out.join('');
  };
  // 線の端の直接のラベル（重なれば上下にずらす）
  const ends = series.map((s, i) => { const p = s.pts.filter(ok).at(-1); return p ? { i, x: X(p[0]), y: Y(p[1]) } : null; }).filter(Boolean)
    .sort((a, b) => a.y - b.y);
  // 線の端が近すぎる（線が重なって終わる）ときは端のラベルを付けない（凡例で読む）
  const endLabels = series.length > 1 && ends.every((e, k) => k === 0 || e.y - ends[k - 1].y >= 15);
  const yTick = (v) => log ? rich(`10^{${v}}`) : tickLabel(v);
  const axisName = (a) => `${rich(a.label)}${a.unit ? ` [${rich(a.unit)}]` : ''}`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${escV(aria)}"><title>${escV(aria)}</title>
    <defs><clipPath id="${clip}"><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}"/></clipPath>${hatchDef(hatch)}</defs>
    ${title ? `<text x="4" y="15" class="axl">${rich(title)}</text>` : ''}
    ${bands.map(b => `<rect x="${X(b.x0).toFixed(1)}" y="${T}" width="${(X(b.x1) - X(b.x0)).toFixed(1)}" height="${H - B - T}" fill="url(#${hatch})" class="band"/>${b.label ? `<text x="${((X(b.x0) + X(b.x1)) / 2).toFixed(1)}" y="${T + 13}" class="lab band-lab" text-anchor="middle">${rich(b.label)}</text>` : ''}`).join('')}
    ${fy.ticks.map(v => { const yy = log ? Yr(v) : Y(v); return `<line x1="${L}" x2="${W - R}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" class="grid"/><text x="${L - 5}" y="${(yy + 4).toFixed(1)}" class="ax" text-anchor="end">${yTick(v)}</text>`; }).join('')}
    ${fx.ticks.map(v => `<line x1="${X(v).toFixed(1)}" x2="${X(v).toFixed(1)}" y1="${T}" y2="${H - B}" class="grid"/><text x="${X(v).toFixed(1)}" y="${H - B + 15}" class="ax" text-anchor="middle">${tickLabel(v)}</text>`).join('')}
    <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis"/>
    <text x="${((L + W - R) / 2).toFixed(1)}" y="${H - 6}" class="axl" text-anchor="middle">${axisName(x)}</text>
    <text x="13" y="${((T + H - B) / 2).toFixed(1)}" class="axl" text-anchor="middle" transform="rotate(-90 13 ${((T + H - B) / 2).toFixed(1)})">${axisName(y)}</text>
    ${vlines.map(v => `<line x1="${X(v.x).toFixed(1)}" x2="${X(v.x).toFixed(1)}" y1="${T}" y2="${H - B}" class="ref"/>`).join('')}
    ${vlab.map(a => `<text x="${a.tx.toFixed(1)}" y="${(T - 5 - (Math.max(0, ...vlab.map(b => b.row)) - a.row) * 13).toFixed(1)}" class="lab" text-anchor="${a.anchor}">${rich(a.v.label)}</text>`).join('')}
    ${hlines.map(h => `<line x1="${L}" x2="${W - R}" y1="${Y(h.y).toFixed(1)}" y2="${Y(h.y).toFixed(1)}" class="ref"/>${h.label ? `<text x="${L + 4}" y="${(Y(h.y) - 4).toFixed(1)}" class="lab">${rich(h.label)}</text>` : ''}`).join('')}
    <g clip-path="url(#${clip})">${series.map((s, i) => `<path d="${path(s.pts)}" class="ser ${styles[i].cls}" data-series="${i}"${styles[i].dash ? ` stroke-dasharray="${styles[i].dash}"` : ''}/>${markersOf(s, i)}`).join('')}</g>
    ${marks.filter(m => ok([m.x, m.y])).map(m => { const st = styles[m.series ?? 0]; const px = X(m.x), py = Y(m.y), w = m.label ? textW(m.label) : 0;
      const right = px + 8 + w > W - R; const below = m.below ?? (py - 8 - 12 < T);
      return `${marker(st.marker, px, py, 5, `mk key ${st.cls}`)}${m.label ? `<text x="${(right ? px - 8 : px + 8).toFixed(1)}" y="${(below ? py + 18 : py - 8).toFixed(1)}" class="lab" text-anchor="${right ? 'end' : 'start'}">${rich(m.label)}</text>` : ''}`; }).join('')}
    ${endLabels ? ends.map(e => `<text x="${(W - R - 3).toFixed(1)}" y="${(Math.max(T + 10, Math.min(H - B - 4, e.y - 7))).toFixed(1)}" class="lab end-lab ${styles[e.i].cls}" text-anchor="end">${rich(series[e.i].label || series[e.i].name)}</text>`).join('') : ''}
  </svg>`;
  const legend = series.length ? `<figcaption class="legend">${series.map((s, i) => `<span>${legendGlyph(styles[i])}${richHTML(s.name)}</span>`).join('')}</figcaption>` : '';
  const tbl = table ? `<details class="vtable"><summary>数値で見る</summary><table><thead><tr>${table.head.map(h => `<th>${richHTML(h)}</th>`).join('')}</tr></thead><tbody>${table.rows.map(r => `<tr>${r.map(c => `<td>${richHTML(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>` : '';
  return { html: `<div class="cchart viz">${svg}${legend}${tbl}</div>`, X, Y, W, H };
}

