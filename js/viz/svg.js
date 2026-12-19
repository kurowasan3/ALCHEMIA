// 図の共通部品（文字列を返すだけ。DOM を触らない）
//   文字の無害化、化学式などの下付き・上付き、図ごとに一意の ID、系列の見た目（色・線の種類・点の形の組）、点の形、模様
export const FILE_VERSION = '0.8.0';

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let counter = 0;
export function uid(prefix = 'v') { counter += 1; return `${prefix}${counter.toString(36)}`; }

// 下付き・上付きの簡単な書き方 → SVG の <tspan>
//   H_2SO_4 → H₂SO₄、SO_4^{2-} → SO₄²⁻、E_1 → E₁、10^{-30} → 10⁻³⁰、_{…}・^{…} で複数文字
export function rich(s) {
  const t = String(s ?? '');
  let out = '', i = 0;
  while (i < t.length) {
    const c = t[i];
    if ((c === '_' || c === '^') && i + 1 < t.length) {
      let body, j;
      if (t[i + 1] === '{') { j = t.indexOf('}', i + 2); if (j < 0) j = t.length; body = t.slice(i + 2, j); i = j + 1; }
      else { const m = t.slice(i + 1).match(c === '^' ? /^(\d*[+-]|\d+)/ : /^(\d+|[A-Za-z])/); body = m ? m[1] : t[i + 1]; i += 1 + body.length; }
      out += `<tspan baseline-shift="${c === '_' ? 'sub' : 'super'}" font-size="75%">${esc(body)}</tspan>`;
      continue;
    }
    out += esc(c); i += 1;
  }
  return out;
}
// HTML（凡例・表）の中の同じ書き方 → <sub>・<sup>
export function richHTML(s) {
  return esc(s).replace(/_\{([^}]*)\}|_(\d+|[A-Za-z])/g, (m, a, b) => `<sub>${a ?? b}</sub>`).replace(/\^\{([^}]*)\}|\^(\d*[+-]|\d+)/g, (m, a, b) => `<sup>${a ?? b}</sup>`);
}

// 文字列のおよその幅（px）。全角は 1 字、半角は 0.58 字。下付き・上付きの記号は数えない
export function textW(s, fs = 11.5) {
  let w = 0;
  for (const c of String(s ?? '').replace(/[_^{}]/g, '')) w += /[\u0000-\u024f]/.test(c) ? 0.58 : 1;
  return w * fs;
}

// 系列の見た目：色だけでなく、線の種類と点の形も変える（色の区別がつきにくくても読める）
export const SERIES = [
  { cls: 'v1', dash: '', marker: 'circle', name: '実線・●' },
  { cls: 'v2', dash: '8 4', marker: 'square', name: '破線・■' },
  { cls: 'v3', dash: '2 4', marker: 'triangle', name: '点線・▲' },
  { cls: 'v4', dash: '10 3 2 3', marker: 'diamond', name: '一点鎖線・◆' },
];

export function marker(kind, x, y, r = 4.2, cls = '') {
  const X = x.toFixed(1), Y = y.toFixed(1);
  switch (kind) {
    case 'square': return `<rect x="${(x - r * 0.9).toFixed(1)}" y="${(y - r * 0.9).toFixed(1)}" width="${(r * 1.8).toFixed(1)}" height="${(r * 1.8).toFixed(1)}" class="${cls}"/>`;
    case 'triangle': return `<path d="M${X},${(y - r * 1.15).toFixed(1)}L${(x + r).toFixed(1)},${(y + r * 0.75).toFixed(1)}L${(x - r).toFixed(1)},${(y + r * 0.75).toFixed(1)}Z" class="${cls}"/>`;
    case 'diamond': return `<path d="M${X},${(y - r * 1.2).toFixed(1)}L${(x + r * 1.1).toFixed(1)},${Y}L${X},${(y + r * 1.2).toFixed(1)}L${(x - r * 1.1).toFixed(1)},${Y}Z" class="${cls}"/>`;
    default: return `<circle cx="${X}" cy="${Y}" r="${r.toFixed(1)}" class="${cls}"/>`;
  }
}

// 凡例の見本（線の種類と点の形を、図の中と同じに描いた小さな SVG）
export function legendGlyph(style) {
  return `<svg class="lg" viewBox="0 0 34 12" width="34" height="12" aria-hidden="true"><line x1="1" y1="6" x2="33" y2="6" class="ser ${style.cls}"${style.dash ? ` stroke-dasharray="${style.dash}"` : ''}/>${marker(style.marker, 17, 6, 3.6, `mk ${style.cls}`)}</svg>`;
}

// 斜線の模様（範囲の帯を、色だけでなく模様でも示す）
export function hatchDef(id) {
  return `<pattern id="${id}" patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" class="hatch"/></pattern>`;
}

// ================================================================ Phase 3-1：模式図の共通部品
// 化学式・電荷・反応の矢印・箱・文字の置き場。どれも文字列を返すだけで、ID を使わない（矢じりも図形で描く）ので、同じ画面に何枚描いても重ならない

// ---- 化学式（図鑑のデータ content/chem と同じ書き方）
//   数字は下付き：H2SO4 → H₂SO₄。電荷は ^ のあと、または式の終わりの + −：Cu^2+・SO4^2-・Ag+・Cl- → Cu²⁺・SO₄²⁻・Ag⁺・Cl⁻
//   係数：2KBr の 2 はそのまま。錯イオン：[Cu(NH3)4]^2+。水和水：CuSO4.5H2O → CuSO₄·5H₂O。電子：e- → e⁻
//   状態：(aq)・(s)・(l)・(g) はそのまま。明示の _{…}・^{…} も使える
const MINUS = '−';
export function formulaParts(s) {
  const t = String(s ?? '').trim();
  const out = [];
  const push = (text, k = 'n') => { if (!text) return; const last = out[out.length - 1]; if (last && last.k === k) last.t += text; else out.push({ t: text, k }); };
  const charge = (c) => c.replace(/-/g, MINUS);
  let i = 0;
  const coef = t.match(/^(\d+\/\d+|\d+)(?=[A-Z([e])/);
  if (coef) { push(coef[1]); i = coef[1].length; }
  let afterUnit = false;   // 直前が元素記号・閉じ括弧（数字を下付きにする）
  while (i < t.length) {
    const c = t[i], rest = t.slice(i);
    let m;
    if ((m = rest.match(/^\((aq|s|l|g)\)/))) { push(m[0]); i += m[0].length; afterUnit = false; continue; }
    if (c === '^' || c === '_') {
      let body;
      if (t[i + 1] === '{') { const j = t.indexOf('}', i + 2); body = t.slice(i + 2, j < 0 ? t.length : j); i = (j < 0 ? t.length : j + 1); }
      else { m = t.slice(i + 1).match(c === '^' ? /^(\d*[+-]|\d+)/ : /^(\d+|[A-Za-z])/); body = m ? m[1] : ''; i += 1 + body.length; }
      push(c === '^' ? charge(body) : body, c === '^' ? 'sup' : 'sub');
      afterUnit = false; continue;
    }
    if ((m = rest.match(/^[A-Z][a-z]?/))) { push(m[0]); i += m[0].length; afterUnit = true; continue; }
    if (c === 'e' && /^e[+-]?$|^e-(?=\W|$)/.test(rest)) { push('e'); i += 1; if (t[i] === '-' || t[i] === '+') { push(charge(t[i]), 'sup'); i += 1; } continue; }
    if (/\d/.test(c) && afterUnit) { m = rest.match(/^\d+/); push(m[0], 'sub'); i += m[0].length; continue; }
    if (c === ')' || c === ']') { push(c); i += 1; afterUnit = true; continue; }
    if ((c === '+' || c === '-') && /^([+-])(\(|$)/.test(rest) && i > 0) {   // 式の終わり（か状態の前）の + − は電荷
      m = rest.match(/^[+-]/); push(charge(m[0]), 'sup'); i += 1; afterUnit = false; continue;
    }
    if (c === '.' || c === '·') { push('·'); i += 1; afterUnit = false; continue; }
    push(c); i += 1; afterUnit = /[A-Za-z]/.test(c) ? afterUnit : false;
  }
  return out;
}
export function formula(s) {
  return formulaParts(s).map((p) => (p.k === 'n' ? esc(p.t) : `<tspan baseline-shift="${p.k === 'sub' ? 'sub' : 'super'}" font-size="75%">${esc(p.t)}</tspan>`)).join('');
}
export function formulaHTML(s) {
  return formulaParts(s).map((p) => (p.k === 'n' ? esc(p.t) : `<${p.k}>${esc(p.t)}</${p.k}>`)).join('');
}
export function formulaText(s) {   // 読み上げ・代替テキスト用（下付き・上付きを Unicode の文字に）
  const SUB = '₀₁₂₃₄₅₆₇₈₉', SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', [MINUS]: '⁻', n: 'ⁿ' };
  return formulaParts(s).map((p) => (p.k === 'sub' ? p.t.replace(/\d/g, (d) => SUB[d]) : p.k === 'sup' ? [...p.t].map((ch) => SUP[ch] ?? ch).join('') : p.t)).join('');
}
export function formulaW(s, fs = 11.5) {   // 化学式のおよその幅（下付き・上付きは 0.75 倍）
  return formulaParts(s).reduce((w, p) => w + textW(p.t, fs) * (p.k === 'n' ? 1 : 0.75), 0);
}

// ---- 反応式：'2KBr + Cl2 -> 2KCl + Br2'（-> 右向き、<=> 平衡、<- 左向き。v は沈殿 ↓、^ は気体 ↑）
const ARROWS = { '->': 'forward', '<=>': 'equilibrium', '<-': 'reverse' };
export function parseEquation(eq) {
  const m = String(eq).match(/\s(->|<=>|<-)(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?\s/);
  if (!m) throw new Error(`反応式の矢印（-> ・ <=> ・ <-）がありません：${eq}`);
  const side = (s) => s.trim().split(/\s\+\s/).map((x) => {
    const mark = x.match(/\s([v^])$/);
    return { species: mark ? x.slice(0, -2).trim() : x.trim(), mark: mark ? (mark[1] === 'v' ? '↓' : '↑') : '' };
  });
  return { left: side(eq.slice(0, m.index)), right: side(eq.slice(m.index + m[0].length)), arrow: ARROWS[m[1]], above: m[2] || '', below: m[3] || '' };
}

// ---- 矢じり・矢印（矢じりは marker でなく図形なので ID がいらない）
export function arrowHead(x, y, angle, size = 7, cls = 'ahead') {
  const a = angle, s = size, w = s * 0.45;
  const p = (dx, dy) => `${(x + dx * Math.cos(a) - dy * Math.sin(a)).toFixed(1)},${(y + dx * Math.sin(a) + dy * Math.cos(a)).toFixed(1)}`;
  return `<path d="M${p(0, 0)}L${p(-s, -w)}L${p(-s, w)}Z" class="${cls}"/>`;
}
// 直線の矢印。head：'end'・'start'・'both'・'none'
export function arrow({ x1, y1, x2, y2, head = 'end', cls = 'arr', dash = '', size = 7 }) {
  const a = Math.atan2(y2 - y1, x2 - x1), sx = Math.cos(a) * size * 0.8, sy = Math.sin(a) * size * 0.8;
  const e = head === 'end' || head === 'both', s = head === 'start' || head === 'both';
  return `<line x1="${(x1 + (s ? sx : 0)).toFixed(1)}" y1="${(y1 + (s ? sy : 0)).toFixed(1)}" x2="${(x2 - (e ? sx : 0)).toFixed(1)}" y2="${(y2 - (e ? sy : 0)).toFixed(1)}" class="${cls}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>` +
    (e ? arrowHead(x2, y2, a, size, `${cls}-h`) : '') + (s ? arrowHead(x1, y1, a + Math.PI, size, `${cls}-h`) : '');
}
// 反応の矢印（横向き）。kind：forward（→）・reverse（←）・equilibrium（⇌、半分の矢じりの 2 本）。above・below は条件・試薬（化学式の書き方）
export function reactionArrow({ x1, x2, y, kind = 'forward', above = '', below = '', cls = 'rxn' }) {
  let g = '';
  if (kind === 'equilibrium') {
    const d = 2.6, h = 6;
    g += `<line x1="${x1}" y1="${(y - d).toFixed(1)}" x2="${x2}" y2="${(y - d).toFixed(1)}" class="${cls}"/><path d="M${x2},${(y - d).toFixed(1)}L${x2 - h},${(y - d - h * 0.6).toFixed(1)}" class="${cls}"/>`;
    g += `<line x1="${x1}" y1="${(y + d).toFixed(1)}" x2="${x2}" y2="${(y + d).toFixed(1)}" class="${cls}"/><path d="M${x1},${(y + d).toFixed(1)}L${x1 + h},${(y + d + h * 0.6).toFixed(1)}" class="${cls}"/>`;
  } else if (kind === 'reverse') g += arrow({ x1: x2, y1: y, x2: x1, y2: y, cls });
  else g += arrow({ x1, y1: y, x2, y2: y, cls });
  const mid = ((x1 + x2) / 2).toFixed(1);
  if (above) g += `<text x="${mid}" y="${(y - 7).toFixed(1)}" class="lab" text-anchor="middle">${formula(above)}</text>`;
  if (below) g += `<text x="${mid}" y="${(y + 15).toFixed(1)}" class="lab" text-anchor="middle">${formula(below)}</text>`;
  return `<g class="rxn-arrow" data-kind="${kind}">${g}</g>`;
}

// ---- 箱（化学種・操作・状態）。lines は 1 行ずつの文字。chem: true なら化学式として描く
export function box({ x, y, w, h, lines = [], chem = false, cls = 'vbox', r = 6, fs = 11.5 }) {
  const n = lines.length, lh = fs * 1.35, top = y + h / 2 - (n - 1) * lh / 2 + fs * 0.35;
  return `<g class="${cls}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${r}"/>` +
    lines.map((t, k) => `<text x="${(x + w / 2).toFixed(1)}" y="${(top + k * lh).toFixed(1)}" text-anchor="middle">${chem ? formula(t) : rich(t)}</text>`).join('') + '</g>';
}

// ---- 文字の置き場（横一列）：基準の x の右（入らなければ左）に置き、先に置いた文字と重なるなら反対側、それでも重なれば次の段へ
//   items：[{ x, w, …}]、x0〜x1 が使える範囲。戻り値は x の順に { …item, anchor, tx, x0, x1, row }
export function placeLabels(items, { x0 = 0, x1 = Infinity, pad = 4, gap = 6, rows = 4 } = {}) {
  const out = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const opts = [{ anchor: 'start', tx: it.x + pad, x0: it.x + pad, x1: it.x + pad + it.w }, { anchor: 'end', tx: it.x - pad, x0: it.x - pad - it.w, x1: it.x - pad }].filter((o) => o.x0 >= x0 && o.x1 <= x1);
    const cand = opts.length ? opts : [{ anchor: 'end', tx: it.x - pad, x0: it.x - pad - it.w, x1: it.x - pad }];
    let pick = null;
    for (let row = 0; !pick && row < rows; row++) for (const o of cand) if (!pick && !out.some((a) => a.row === row && a.x1 + gap > o.x0 && o.x1 + gap > a.x0)) pick = { ...o, row };
    out.push({ ...it, ...(pick || { ...cand[0], row: rows }) });
  }
  return out;
}
// 箱 [{x0, y0, x1, y1}] の重なりの組（テスト・検査用）
export function overlaps(boxes, gap = 0) {
  const out = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap) out.push([i, j]);
  }
  return out;
}
