// 化学式と化学反応式（画面を持たない純粋な関数）
//   化学式を読む（括弧・水和物・イオンの電荷）、モル質量（内訳つき）、反応式を読む・つり合いを確かめる・係数を求める
// 原子量は図鑑の元素データ（data/zukan.json の elements。exam が高校化学で使う値）を渡して使う。
// Python 側の tools/chemlib.py（データの検査）と同じ読み方をする。両者の一致は tests/calc.test.mjs で確かめる。
export const FILE_VERSION = '0.5.5';

// 原子量の表：{ 記号: { m: 計算に使う値, exam: 高校の慣例の値があるか, ja } }
export function massTable(elements) {
  const t = {};
  for (const e of elements) t[e.sym] = { m: e.exam ?? Math.round(e.mass * 10) / 10, exam: e.exam != null, ja: e.ja };
  return t;
}

// 問題文が原子量を指定するとき（「原子量は Mg = 24.3，O = 16.0」）：表を写して上書きする（元の表は変えない）
//   text の例：'Mg=24.3, O=16.0'。戻り値 { ok, table, used: [[記号, 値]] } か { ok:false, error }
export function withAtomicWeights(table, text) {
  const used = [];
  const parts = String(text ?? '').normalize('NFKC').split(/[,、，;\s]+/).map(x => x.trim()).filter(Boolean);
  if (!parts.length) return { ok: true, table, used };
  const t = { ...table };
  for (const p of parts) {
    const m = p.match(/^([A-Z][a-z]?)=(\d+(?:\.\d+)?)$/);
    if (!m) return { ok: false, error: `「${p}」を読めません（例：Mg=24.3）` };
    if (!table[m[1]]) return { ok: false, error: `元素記号 ${m[1]} がありません` };
    const v = Number(m[2]);
    if (!(v > 0) || Math.abs(v - (table[m[1]].m)) / table[m[1]].m > 0.05) return { ok: false, error: `${m[1]} = ${m[2]} は原子量として表の値（${table[m[1]].m}）と 5 % 以上違います` };
    t[m[1]] = { ...table[m[1]], m: v, exam: true, given: true };
    used.push([m[1], v]);
  }
  return { ok: true, table: t, used };
}

// ---------------------------------------------------------------- 化学式
// 戻り値：{ ok, atoms: { 記号: 個数 }, charge, text } または { ok:false, error }
export function parseFormula(src) {
  let s = String(src ?? '').normalize('NFKC').trim()
    .replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080))
    .replace(/\((aq|s|l|g)\)$/i, '').replace(/\s+/g, '');
  if (!s) return { ok: false, error: '化学式が空です' };
  if (/^e(\^?-|\^\{-\})$/.test(s)) return { ok: true, atoms: {}, charge: -1, text: 'e-', electron: true };
  // 電荷：^2+、^{2+}、^+、末尾の + -（NH4+、OH-）
  let charge = 0;
  const cm = s.match(/\^\{?(\d*)([+-])\}?$/) || s.match(/(?<=[A-Za-z0-9)\]])([+-])$/) && [null, '', s.slice(-1)];
  if (cm) {
    charge = (cm[2] === '+' ? 1 : -1) * (cm[1] ? Number(cm[1]) : 1);
    s = s.replace(/\^\{?\d*[+-]\}?$/, '').replace(/[+-]$/, '');
  }
  const parts = s.split(/[·・•*]|\.(?=[\d/]*[A-Z(])/);   // 水和物 CuSO4·5H2O（. も可。CaSO4·1/2H2O のような分数も）
  const atoms = {};
  for (const part of parts) {
    const m = part.match(/^(\d+\/\d+|\d*)(.*)$/);
    const k = m[1] ? (m[1].includes('/') ? m[1].split('/').reduce((x, y) => x / y) : Number(m[1])) : 1;
    const r = parseGroup(m[2]);
    if (r.error) return { ok: false, error: r.error };
    for (const [el, n] of Object.entries(r.atoms)) atoms[el] = (atoms[el] || 0) + n * k;
  }
  if (!Object.keys(atoms).length) return { ok: false, error: `「${src}」に元素記号がありません` };
  return { ok: true, atoms, charge, text: String(src).trim() };
}
function parseGroup(s) {
  let i = 0;
  const stack = [{}];
  const num = () => { const m = s.slice(i).match(/^\d+/); if (!m) return 1; i += m[0].length; return Number(m[0]); };
  while (i < s.length) {
    const c = s[i];
    if (c === '(' || c === '[') { stack.push({}); i++; continue; }
    if (c === ')' || c === ']') {
      if (stack.length < 2) return { error: '括弧の対応がとれていません' };
      i++;
      const k = num(), top = stack.pop();
      for (const [el, n] of Object.entries(top)) stack[stack.length - 1][el] = (stack[stack.length - 1][el] || 0) + n * k;
      continue;
    }
    const m = s.slice(i).match(/^[A-Z][a-z]?/);
    if (!m) return { error: `「${s}」の ${i + 1} 文字目「${c}」を読めません（元素記号は大文字で始めます）` };
    i += m[0].length;
    const k = num();
    stack[stack.length - 1][m[0]] = (stack[stack.length - 1][m[0]] || 0) + k;
  }
  if (stack.length !== 1) return { error: '括弧の対応がとれていません' };
  return { atoms: stack[0] };
}

// モル質量：{ ok, M, parts: [{ el, n, m, sub }], approx: [記号…] }
export function molarMass(src, table) {
  const f = typeof src === 'string' ? parseFormula(src) : src;
  if (!f.ok) return f;
  if (f.electron) return { ok: false, error: '電子にはモル質量を使いません' };
  const parts = [], approx = [];
  let M = 0;
  for (const [el, n] of Object.entries(f.atoms)) {
    const t = table[el];
    if (!t) return { ok: false, error: `${el} という元素はありません` };
    if (!t.exam) approx.push(el);
    parts.push({ el, n, m: t.m, sub: t.m * n });
    M += t.m * n;
  }
  return { ok: true, M: Math.round(M * 1000) / 1000, parts, approx, formula: f };
}
// 化学式の TeX（mhchem の \ce）
export const ceTeX = (s) => `\\ce{${String(s).replace(/[{}\\]/g, '')}}`;

// ---------------------------------------------------------------- 化学反応式
// 「2H2 + O2 -> 2H2O」「N2 + 3H2 <=> 2NH3」「Zn + H2SO4 → ZnSO4 + H2↑」を読む。係数は整数・分数（1/2）・小数
// 戻り値：{ ok, left: [{ coef, given, formula, atoms, charge }], right: [...], arrow }
export function parseEquation(src) {
  const s = String(src ?? '').normalize('NFKC').replace(/[↑↓]/g, '').replace(/\s+\^(?=\s|$)|\s+v(?=\s|$)/g, '').trim();
  const am = s.match(/\s*(<=>|<->|⇄|⇌|->|→|⟶|=)\s*/);
  if (!am) return { ok: false, error: '矢印（-> や →）がありません' };
  const L = s.slice(0, am.index), R = s.slice(am.index + am[0].length);
  const side = (t) => {
    const terms = /\s\+\s/.test(t) ? t.split(/\s+\+\s+/) : t.split(/(?<!\^)(?<!\^\d)(?<!\^\{\d?)\+(?=\s*[\d(A-Ze])/);
    return terms.map(x => x.trim()).filter(Boolean).map(term => {
      const m = term.match(/^(\d+\/\d+|\d*\.\d+|\d+)?\s*(.+)$/);
      const f = parseFormula(m[2]);
      if (!f.ok) return { error: `「${term}」：${f.error}` };
      const coef = m[1] ? (m[1].includes('/') ? m[1].split('/').reduce((a, b) => a / b) : Number(m[1])) : 1;
      return { coef, given: !!m[1], formula: m[2].replace(/\((aq|s|l|g)\)$/i, '').trim(), atoms: f.atoms, charge: f.charge, electron: f.electron };
    });
  };
  const left = side(L), right = side(R);
  const bad = [...left, ...right].find(x => x.error);
  if (bad) return { ok: false, error: bad.error };
  if (!left.length || !right.length) return { ok: false, error: '左辺と右辺の両方に物質を書いてください' };
  return { ok: true, left, right, arrow: am[1], reversible: /<=>|<->|⇄|⇌/.test(am[1]) };
}
// 原子の数と電荷のつり合い：{ ok, diff: { 記号: 右辺−左辺 }, charge: 右辺−左辺 }
export function balanceCheck(eq, coefs = null) {
  const all = [...eq.left.map((x, i) => [x, -1, i]), ...eq.right.map((x, i) => [x, 1, eq.left.length + i])];
  const diff = {};
  let charge = 0;
  for (const [x, sgn, k] of all) {
    const c = coefs ? coefs[k] : x.coef;
    for (const [el, n] of Object.entries(x.atoms)) diff[el] = (diff[el] || 0) + sgn * c * n;
    charge += sgn * c * (x.charge || 0);
  }
  for (const k of Object.keys(diff)) if (Math.abs(diff[k]) < 1e-9) delete diff[k];
  if (Math.abs(charge) < 1e-9) charge = 0;
  return { ok: !Object.keys(diff).length && !charge, diff, charge };
}
// 係数を求める（原子の数と電荷の保存から、連立方程式を分数で解く）。
//   解が1通りに決まらないとき（独立な反応が2つ以上・つり合わない）は ok:false
export function balance(eq) {
  const sp = [...eq.left.map(x => [x, -1]), ...eq.right.map(x => [x, 1])];
  const els = [...new Set(sp.flatMap(([x]) => Object.keys(x.atoms)))];
  const rows = els.map(el => sp.map(([x, s]) => s * (x.atoms[el] || 0)));
  if (sp.some(([x]) => x.charge)) rows.push(sp.map(([x, s]) => s * (x.charge || 0)));
  const n = sp.length;
  // 有理数で行基本変形
  const F = (p, q = 1) => { const g = gcd(Math.abs(p), Math.abs(q)) || 1; const sg = q < 0 ? -1 : 1; return [sg * p / g, sg * q / g]; };
  const add = (a, b) => F(a[0] * b[1] + b[0] * a[1], a[1] * b[1]), mul = (a, b) => F(a[0] * b[0], a[1] * b[1]), div = (a, b) => F(a[0] * b[1], a[1] * b[0]);
  const M = rows.map(r => r.map(v => F(v)));
  const piv = [];
  let r = 0;
  for (let c = 0; c < n && r < M.length; c++) {
    let p = M.findIndex((row, i) => i >= r && row[c][0] !== 0);
    if (p < 0) continue;
    [M[r], M[p]] = [M[p], M[r]];
    const pv = M[r][c];
    M[r] = M[r].map(v => div(v, pv));
    for (let i = 0; i < M.length; i++) if (i !== r && M[i][c][0] !== 0) { const k = M[i][c]; M[i] = M[i].map((v, j) => add(v, mul([-k[0], k[1]], M[r][j]))); }
    piv.push(c); r++;
  }
  const free = [...Array(n).keys()].filter(c => !piv.includes(c));
  if (free.length !== 1) return { ok: false, error: free.length === 0 ? 'この組み合わせでは原子の数がつり合いません（物質を確かめてください）' : '係数が1通りに決まりません（2つ以上の反応が混ざっています）' };
  const fc = free[0];
  const x = Array(n).fill(null);
  x[fc] = [1, 1];
  piv.forEach((c, i) => { x[c] = [-M[i][fc][0], M[i][fc][1]]; });
  const L = x.reduce((a, v) => lcm(a, v[1]), 1);
  let ints = x.map(v => v[0] * L / v[1]);
  if (ints.every(v => v <= 0)) ints = ints.map(v => -v);
  if (ints.some(v => v <= 0)) return { ok: false, error: '係数が正の数になりません（左辺と右辺の物質を確かめてください）' };
  const g = ints.reduce((a, v) => gcd(a, v));
  return { ok: true, coefs: ints.map(v => v / g) };
}
function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; }
function lcm(a, b) { return a / gcd(a, b) * b; }

// 反応式の TeX（係数を差しかえて）
export function eqTeX(eq, coefs = null) {
  const term = (x, k) => { const c = coefs ? coefs[k] : x.coef; return `${c === 1 ? '' : fracStr(c)}${x.formula}`; };
  const l = eq.left.map((x, i) => term(x, i)).join(' + ');
  const r = eq.right.map((x, i) => term(x, eq.left.length + i)).join(' + ');
  return `\\ce{${l} ${eq.reversible ? '<=>' : '->'} ${r}}`;
}
function fracStr(c) {
  if (Number.isInteger(c)) return String(c);
  for (const d of [2, 3, 4, 6]) if (Math.abs(c * d - Math.round(c * d)) < 1e-9) return `${Math.round(c * d)}/${d}`;
  return String(c);
}
export const species = (eq) => [...eq.left.map(x => ({ ...x, side: 'L' })), ...eq.right.map(x => ({ ...x, side: 'R' }))];
