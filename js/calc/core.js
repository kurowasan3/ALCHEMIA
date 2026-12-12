// 計算ワークベンチの共通部分（画面を持たない純粋な関数だけ。node でもブラウザでも動く）
//   数の読み取り（有効数字の桁数つき）・単位の換算・有効数字での丸めと表示・計算過程の組み立て
// 丸め・TeX の数の書き方は、問題の採点（js/answer.js）と同じ関数を使う（表示が食い違わないように）。
import { roundSig, sciTeX } from '../answer.js';

export const FILE_VERSION = '0.5.2';
export { roundSig, sciTeX };

// ---------------------------------------------------------------- 定数（高校化学の教科書・入試の慣例の値）
//   計算に使う値と、表示・出典の説明。有効数字は「与えられた数値」で決め、定数では桁を落とさない
export const CONST = {
  NA: { v: 6.02e23, tex: 'N_{\\mathrm A}', unitTeX: '/\\mathrm{mol}', name: 'アボガドロ定数', card: 'constants/avogadro' },
  Vm: { v: 22.4, tex: 'V_{\\mathrm m}', unitTeX: '\\mathrm{L/mol}', name: '標準状態（0 ℃，1.013×10⁵ Pa）の気体のモル体積', card: 'constants/molar-volume' },
  R: { v: 8.31e3, tex: 'R', unitTeX: '\\mathrm{Pa\\cdot L/(K\\cdot mol)}', name: '気体定数', card: 'constants/gas-constant' },
  F: { v: 9.65e4, tex: 'F', unitTeX: '\\mathrm{C/mol}', name: 'ファラデー定数', card: 'constants/faraday' },
  Kw: { v: 1.0e-14, tex: 'K_w', unitTeX: '(\\mathrm{mol/L})^2', name: '25 ℃ の水のイオン積', card: 'constants/kw' },
  T0: { v: 273, tex: '273', unitTeX: '\\mathrm K', name: '0 ℃ の絶対温度（高校化学では 273 を使う）', card: 'constants/abs-zero' },
  atm: { v: 1.013e5, tex: '1\\,\\mathrm{atm}', unitTeX: '\\mathrm{Pa}', name: '大気圧', card: 'constants/atm' },
};

// ---------------------------------------------------------------- 数の読み取り
// 「2.50」「1.2e-3」「1.2×10^-3」「1.2x10^(−3)」「6.02×10²³」「１．５」を読む。
// 戻り値：{ ok, value, sig, ambiguous, text } または { ok:false, error }
//   sig：有効数字の桁数（先頭の 0 は数えない。小数点のある数の末尾の 0 は数える）
//   ambiguous：「200」のように小数点のない整数の末尾に 0 があり、桁数があいまいなとき
const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };
export function parseNum(src) {
  let t = String(src ?? '').normalize('NFKC').trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (m) => '^' + [...m].map(c => SUP[c]).join(''))
    .replace(/\s+/g, '').replace(/,/g, '').replace(/[−–―‐]/g, '-');
  if (!t) return { ok: false, error: '数値が入っていません', empty: true };
  let m = t.match(/^([+-]?)(\d*\.?\d*)(?:[eE]([+-]?\d+)|[×xX*]10\^?\(?([+-]?\d+)\)?)?$/);
  if (!m) {
    // 「10^-3」だけ（仮数を書かない）
    const m2 = t.match(/^([+-]?)10\^\(?([+-]?\d+)\)?$/);
    if (m2) return { ok: true, value: Number(m2[1] + '1') * 10 ** Number(m2[2]), sig: 1, ambiguous: false, dp: Number(m2[2]), text: src };
    return { ok: false, error: `「${src}」を数として読めません（例：2.50、1.2×10^-3、1.2e-3）` };
  }
  const [, sign, mant, e1, e2] = m;
  if (!/\d/.test(mant)) return { ok: false, error: `「${src}」を数として読めません` };
  const exp = Number(e1 ?? e2 ?? 0);
  const value = Number(sign + mant) * 10 ** exp;
  if (!Number.isFinite(value)) return { ok: false, error: '大きすぎる・小さすぎる数です' };
  const { sig, ambiguous } = sigOfMantissa(mant);
  // dp：最後の有効な桁の位（10 の何乗の位か）。足し算・引き算の有効数字に使う。「27」は 0、「25.0」は −1、「1.2×10^-3」は −4
  const dp = -((mant.split('.')[1] || '').length) + exp;
  return { ok: true, value: cleanFloat(value), sig, ambiguous, dp, text: src };
}
function sigOfMantissa(mant) {
  const hasDot = mant.includes('.');
  let d = mant.replace('.', '').replace(/^0+/, '');
  if (!d) return { sig: Math.max(1, (mant.split('.')[1] || '').length), ambiguous: false };   // 0、0.00
  if (hasDot) return { sig: d.length, ambiguous: false };
  const trail = d.match(/0*$/)[0].length;
  return { sig: d.length, ambiguous: trail > 0 };
}
// 0.1+0.2 のような浮動小数点の誤差を、表示の前に 15 桁で落とす
export const cleanFloat = (v) => (v === 0 ? 0 : Number(v.toPrecision(15)));

// ---------------------------------------------------------------- 単位
// dim（量の種類）ごとに基準の単位をもち、f 倍すると基準になる。温度だけはずらし（off）がある。
export const UNITS = {
  // 質量（基準 g）
  g: { dim: 'mass', f: 1, tex: '\\mathrm g' }, mg: { dim: 'mass', f: 1e-3, tex: '\\mathrm{mg}' }, kg: { dim: 'mass', f: 1e3, tex: '\\mathrm{kg}' },
  // 物質量（基準 mol）
  mol: { dim: 'amount', f: 1, tex: '\\mathrm{mol}' }, mmol: { dim: 'amount', f: 1e-3, tex: '\\mathrm{mmol}' },
  // 体積（基準 L）
  L: { dim: 'volume', f: 1, tex: '\\mathrm L' }, mL: { dim: 'volume', f: 1e-3, tex: '\\mathrm{mL}' }, cm3: { dim: 'volume', f: 1e-3, tex: '\\mathrm{cm^3}', label: 'cm³' },
  m3: { dim: 'volume', f: 1e3, tex: '\\mathrm{m^3}', label: 'm³' },
  // 圧力（基準 Pa）
  Pa: { dim: 'pressure', f: 1, tex: '\\mathrm{Pa}' }, MPa: { dim: 'pressure', f: 1e6, tex: '\\mathrm{MPa}' }, hPa: { dim: 'pressure', f: 1e2, tex: '\\mathrm{hPa}' }, kPa: { dim: 'pressure', f: 1e3, tex: '\\mathrm{kPa}' },
  atm: { dim: 'pressure', f: 1.013e5, tex: '\\mathrm{atm}' }, mmHg: { dim: 'pressure', f: 1.013e5 / 760, tex: '\\mathrm{mmHg}' },
  // 温度（基準 K）。℃ → K は +273（高校化学の慣例）
  K: { dim: 'temp', f: 1, off: 0, tex: '\\mathrm K' }, C: { dim: 'temp', f: 1, off: 273, tex: '{}^\\circ\\mathrm C', label: '℃' },
  // 濃度（基準 mol/L）
  'mol/L': { dim: 'conc', f: 1, tex: '\\mathrm{mol/L}' }, 'mmol/L': { dim: 'conc', f: 1e-3, tex: '\\mathrm{mmol/L}' },
  // 質量モル濃度（基準 mol/kg）
  'mol/kg': { dim: 'molal', f: 1, tex: '\\mathrm{mol/kg}' },
  // モル質量（基準 g/mol）
  'g/mol': { dim: 'molarMass', f: 1, tex: '\\mathrm{g/mol}' },
  // 密度（基準 g/mL = g/cm³）
  'g/mL': { dim: 'density', f: 1, tex: '\\mathrm{g/mL}' }, 'g/cm3': { dim: 'density', f: 1, tex: '\\mathrm{g/cm^3}', label: 'g/cm³' }, 'g/L': { dim: 'density', f: 1e-3, tex: '\\mathrm{g/L}' },
  // 割合（基準 1）
  '%': { dim: 'ratio', f: 0.01, tex: '\\%' }, frac: { dim: 'ratio', f: 1, tex: '', label: '（小数）' },
  // 個数（粒子の数）
  '個': { dim: 'count', f: 1, tex: '\\text{個}' },
  // 電気（Phase 5 で使う）
  C_: { dim: 'charge', f: 1, tex: '\\mathrm C', label: 'C' }, A: { dim: 'current', f: 1, tex: '\\mathrm A' }, mA: { dim: 'current', f: 1e-3, tex: '\\mathrm{mA}' },
  s: { dim: 'time', f: 1, tex: '\\mathrm s' }, min: { dim: 'time', f: 60, tex: '\\mathrm{min}', label: '分' }, h: { dim: 'time', f: 3600, tex: '\\mathrm h', label: '時間' },
  // エネルギー（Phase 3 で使う）
  kJ: { dim: 'energy', f: 1e3, tex: '\\mathrm{kJ}' }, J: { dim: 'energy', f: 1, tex: '\\mathrm J' },
  // モルあたりのエネルギー（基準 J/mol）：反応エンタルピー・結合エネルギー
  'kJ/mol': { dim: 'molarEnergy', f: 1e3, tex: '\\mathrm{kJ/mol}' }, 'J/mol': { dim: 'molarEnergy', f: 1, tex: '\\mathrm{J/mol}' },
  // 比熱（基準 J/(g·K)）・モル比熱（基準 J/(mol·K)）・熱容量（基準 J/K）。温度差 1 K = 1 ℃ なので /℃ も同じ
  'J/(g·K)': { dim: 'specHeat', f: 1, tex: '\\mathrm{J/(g\\cdot K)}' }, 'J/(kg·K)': { dim: 'specHeat', f: 1e-3, tex: '\\mathrm{J/(kg\\cdot K)}' },
  'J/(mol·K)': { dim: 'molarHeat', f: 1, tex: '\\mathrm{J/(mol\\cdot K)}' },
  'J/K': { dim: 'heatCap', f: 1, tex: '\\mathrm{J/K}' }, 'kJ/K': { dim: 'heatCap', f: 1e3, tex: '\\mathrm{kJ/K}' },
  // 温度差（基準 K）。温度そのもの（temp）と違い、℃ でも K でも同じ数値
  dK: { dim: 'tempDiff', f: 1, tex: '\\mathrm K', label: 'K（= ℃ の差）' },
};
export const unitsOf = (dim) => Object.keys(UNITS).filter(k => UNITS[k].dim === dim);
export const unitLabel = (u) => (UNITS[u] && UNITS[u].label) || u;
export const uTeX = (u) => (UNITS[u] ? UNITS[u].tex : `\\text{${u}}`);
export function toBase(v, u) {
  const U = UNITS[u];
  if (!U) throw new Error(`知らない単位：${u}`);
  return cleanFloat(v * U.f + (U.off || 0));
}
export function fromBase(v, u) {
  const U = UNITS[u];
  if (!U) throw new Error(`知らない単位：${u}`);
  return cleanFloat((v - (U.off || 0)) / U.f);
}
export function convert(v, from, to) {
  if (UNITS[from].dim !== UNITS[to].dim) throw new Error(`${unitLabel(from)} を ${unitLabel(to)} に換算できません`);
  return fromBase(toBase(v, from), to);
}
// 換算の説明（計算過程に出す）：「250 mL = 0.250 L」
export function convTeX(v, from, to, sig, sigTo = sig) {
  if (from === to) return null;
  const w = convert(v, from, to);
  const U = UNITS[from];
  const why = U.dim === 'temp' ? (from === 'C' ? `+273` : '-273') : U.f / UNITS[to].f >= 1 ? `\\times${fmtExact(U.f / UNITS[to].f)}` : `\\div${fmtExact(UNITS[to].f / U.f)}`;
  return { tex: `${fmt(v, sig)}\\,${uTeX(from)}=${fmt(w, sigTo)}\\,${uTeX(to)}`, note: why, value: w };
}
const fmtExact = (x) => { const r = cleanFloat(x); return Number.isInteger(Math.log10(r)) && r >= 1e4 ? `10^{${Math.log10(r)}}` : String(r); };

// ---------------------------------------------------------------- 有効数字
// 掛け算・割り算だけの計算：答えの桁数は、与えられた数値の桁数のうち最も少ないもの
export const sigOfInputs = (...sigs) => Math.max(1, Math.min(...sigs.filter(n => Number.isFinite(n))));
// 表示用：有効数字 sig 桁の TeX。途中の値は 1 桁多く（guard）出して、丸めの誤差をためない
export function fmt(v, sig) {
  if (!Number.isFinite(v)) return '\\text{—}';
  return sciTeX(cleanFloat(v), Math.max(1, Math.min(15, sig)), { strict: true });
}
export const fmtMid = (v, sig) => fmt(v, sig + 1);
// 有効数字の桁を落とさずに値と単位（TeX）
export const qTeX = (v, sig, u) => `${fmt(v, sig)}${u ? `\\,${uTeX(u)}` : ''}`;

// ---------------------------------------------------------------- 入力の検査
// 入力の欄の定義：{ key, dim, units?, min?, max?, positive?, allowZero?, label }
// 戻り値：{ value（基準の単位）, raw（入力した単位の値）, unit, sig, ambiguous } または エラー文
export function readQty(text, unit, spec) {
  const r = parseNum(text);
  if (!r.ok) return { error: r.empty ? `${spec.label}を入れてください` : r.error };
  if (UNITS[unit] && spec.dim && UNITS[unit].dim !== spec.dim) return { error: `${spec.label}の単位 ${unitLabel(unit)} が合いません` };
  const base = UNITS[unit] ? toBase(r.value, unit) : r.value;
  if (spec.dim === 'temp' && base <= 0) return { error: `${spec.label}：絶対温度は 0 K より大きくなります（${r.value} ${unitLabel(unit)} = ${base} K）` };
  if (spec.positive !== false && spec.dim !== 'temp') {
    if (base < 0) return { error: `${spec.label}は負になりません` };
    if (base === 0 && !spec.allowZero) return { error: `${spec.label}が 0 では計算できません` };
  }
  if (spec.max != null && base > spec.max) return { error: spec.maxMsg || `${spec.label}は ${spec.max} 以下です` };
  let sig = r.sig, dp = r.dp;
  // ℃ → K は足し算（+273）なので、有効数字は位で決まる：27 ℃ → 300 K（3 桁）、25.0 ℃ → 298.0 K（4 桁）
  if (UNITS[unit] && UNITS[unit].off) { const s2 = sigAfterAdd(base, [r.dp, 0]); if (s2) sig = s2; }
  else if (UNITS[unit]) dp = r.dp + Math.round(Math.log10(UNITS[unit].f));
  return { value: base, raw: r.value, unit, sig, rawSig: r.sig, dp, ambiguous: r.ambiguous };
}
// 足し算・引き算の有効数字：最後の桁の位がいちばん高い（粗い）ものにそろえる。結果の値と、各項の位（dp）から桁数を出す
//   例：101.3 kPa − 3.6 kPa（位 −1）＝ 97.7（3 桁）、27 + 273 ＝ 300（位 0 → 3 桁）
export function sigAfterAdd(value, dps) {
  const d = Math.max(...dps.filter(Number.isFinite));
  if (!Number.isFinite(d) || !value) return null;
  return Math.max(1, Math.floor(Math.log10(Math.abs(value))) - d + 1);
}

// ---------------------------------------------------------------- 計算過程
// 計算の結果は、この形に組み立てて返す（画面は js/workbench.js が描く）
//   given   与えられた条件 [{ label, tex }]
//   target  求める量（文）
//   laws    使う法則・公式 [{ name, tex, law?（content/laws.json の ID） }]
//   conditions 適用条件（文の配列）：その公式が使える前提（一定に保つ量・近似・状態）
//   setup   立式（代入の前の式：求める量について解いた形）[{ tex, note? }]
//   why     公式が成り立つ理由（文。$…$ で数式）
//   steps   代入と計算 [{ tex, note?, ask? }]。ask は練習モードで入力させる値 { key, label, value, unit, sig }
//   units   単位の確認（文）
//   result  最終結果 [{ label, tex, value, unit, sig }]
//   notes   結果の意味と注意（文）
//   warnings 計算はできるが、学習上の注意が要る条件（文）
//   chart   グラフの材料（js/calc/chart.js に渡す）
export function report(o) {
  return { ok: true, given: [], laws: [], conditions: [], setup: [], steps: [], result: [], notes: [], warnings: [], ...o };
}
export const fail = (...errors) => ({ ok: false, errors: errors.flat().filter(Boolean) });

// 練習モードの答え合わせ。
//   正解：入力した桁数で正しい値を丸めたものと一致、または相対誤差 0.5 % 以内（途中で丸めた誤差は許す）。
//   桁数が少なすぎる（2 桁未満）ときは、値が合っていても「桁が足りない」と返す（整数で答える量は除く）。
//   桁が 10^n 倍ずれているとき・符号が逆のときは、そのことを知らせる（単位の換算ミスの手がかり）
export function checkAnswer(text, ask) {
  const r = parseNum(text);
  if (!r.ok) return { ok: false, error: r.error };
  const v = r.value, want = ask.value;
  if (ask.integer) return { ok: Math.abs(v - want) < 1e-9, hint: Math.abs(v - want) < 1e-9 ? '' : '整数で答える量です' };
  if (want === 0) return { ok: Math.abs(v) < 1e-12 };
  const ulp = (x, sg) => 10 ** (Math.floor(Math.log10(Math.abs(x))) - sg + 1);
  const rel = Math.abs(v - want) / Math.abs(want);
  const good = rel <= 0.005 || Math.abs(v - want) <= ulp(v, r.sig) * 0.5001;   // 入力した桁で正しく丸めた値
  if (good && r.sig < 2 && rel > 1e-9) return { ok: false, rel, hint: '値は合っていますが、有効数字が足りません（2 桁以上で答えてください）' };
  if (good) return { ok: true, rel };
  // 計算過程から作った「よくある誤り」の値と照らし合わせる（当てはまるものを「考えられる原因」として返す。断定はしない）
  const causes = (ask.alts || []).filter(a => Number.isFinite(a.value) && a.value !== 0 && Math.abs(v - a.value) / Math.abs(a.value) <= 0.01).map(a => a.why);
  if (causes.length) return { ok: false, rel, causes: [...new Set(causes)], hint: `考えられる原因：${[...new Set(causes)].join('／')}` };
  const ratio = v / want;
  const pow = Math.round(Math.log10(Math.abs(ratio)));
  if (pow !== 0 && Math.abs(Math.abs(ratio) / 10 ** pow - 1) <= 0.01) return { ok: false, rel, hint: `桁が 10^${pow} 倍ずれています。単位の換算（mL と L、kPa と Pa、g と kg など）を確かめてください` };
  if (Math.abs(ratio + 1) <= 0.01) return { ok: false, rel, hint: ask.signHint || '符号が逆です（考えられる原因：発熱・吸熱の向き、反応式を逆にしたときの符号）' };
  const near = rel <= 0.05;
  return { ok: false, rel, near, hint: near ? '近い値です。途中の値を丸めすぎていないか（途中は 1 桁多く残す）確かめてください' : '' };
}

// ---------------------------------------------------------------- 練習の問題を作る乱数（シードつき）
export function rng(seed) {
  let x = (seed >>> 0) || 1;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return {
    next,
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    // 有効数字 sig 桁の、a 以上 b 以下の「きりのよい」数（文字列で返す：入力欄にそのまま入れる）
    num: (a, b, sig) => {
      const v = a + next() * (b - a);
      return strSig(v, sig);
    },
  };
}
// 有効数字 sig 桁の文字列（指数は使わない範囲で）。入力欄に入れる与えられた値に使う
export function strSig(v, sig) {
  if (v === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(v)));
  if (e >= 6 || e <= -4) { const m = (v / 10 ** e).toFixed(sig - 1); return `${m}×10^${e}`; }
  if (e >= sig) return String(Math.round(roundSig(v, sig)));   // 2桁で 1300 のような数は、整数で（あいまいだが問題文では普通）
  return cleanFloat(roundSig(v, sig)).toFixed(Math.max(0, sig - 1 - e));
}
