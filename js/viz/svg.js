// 図の共通部品（文字列を返すだけ。DOM を触らない）
//   文字の無害化、化学式などの下付き・上付き、図ごとに一意の ID、系列の見た目（色・線の種類・点の形の組）、点の形、模様
export const FILE_VERSION = '0.7.0';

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
