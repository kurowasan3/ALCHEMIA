// 電気化学の計算ツール（画面を持たない。入力の文字列を受け取り、計算過程つきの結果を返す）
//   faraday  電気量と電極で変化する量（ファラデーの法則。逆算・電流効率・電極の質量変化）
//   series   直列につないだ 2 つの電極（流れる電子の物質量が等しい）
// 電極の反応は、電子 e⁻ を含むイオン反応式（半反応式）で与える。どの反応が起こるかの判断はツールではしない。
// 極の名前：電気分解は陽極＝酸化・陰極＝還元、電池（放電）は負極＝酸化・正極＝還元。
import { readQty, report, fail, fmt, fmtMid, qTeX, uTeX, CONST, cleanFloat, unitLabel, strSig } from './core.js';
import { eqTeX, molarMass, parseEquation } from './chem.js';
import { sigFor, ambiguousNote, molar, mTeX, approxNote, toMol, convStep, q, blank, isGas, readEquation } from './stoich.js';

export const FILE_VERSION = '0.9.0';

// よく使う電極の反応（式の欄から選べる）。名前は「何が起こるか」だけにし、極の名前は電気分解・電池で変わるので書かない
export const HALF = [
  ['銅の析出', 'Cu^2+ + 2e- -> Cu'], ['銀の析出', 'Ag+ + e- -> Ag'], ['亜鉛の析出', 'Zn^2+ + 2e- -> Zn'], ['アルミニウムの生成（溶融塩電解）', 'Al^3+ + 3e- -> Al'],
  ['水素の発生（酸性）', '2H+ + 2e- -> H2'], ['水素の発生（中性・塩基性）', '2H2O + 2e- -> H2 + 2OH-'],
  ['塩素の発生', '2Cl- -> Cl2 + 2e-'], ['酸素の発生（中性・酸性）', '2H2O -> O2 + 4H+ + 4e-'], ['酸素の発生（塩基性）', '4OH- -> O2 + 2H2O + 4e-'],
  ['銅の溶解', 'Cu -> Cu^2+ + 2e-'], ['銀の溶解', 'Ag -> Ag+ + e-'], ['亜鉛の溶解', 'Zn -> Zn^2+ + 2e-'],
  ['鉛蓄電池の鉛（放電）', 'Pb + SO4^2- -> PbSO4 + 2e-'], ['鉛蓄電池の酸化鉛(IV)（放電）', 'PbO2 + 4H+ + SO4^2- + 2e- -> PbSO4 + 2H2O'],
  ['燃料電池の水素（酸性）', 'H2 -> 2H+ + 2e-'], ['燃料電池の酸素（酸性）', 'O2 + 4H+ + 4e- -> 2H2O'],
].map(([title, eq]) => ({ title, eq }));

const DEV = { elec: '電気分解', cell: '電池（放電）' };
const poleOf = (dev, ox) => (dev === 'cell' ? (ox ? '負極' : '正極') : (ox ? '陽極' : '陰極'));
const METALS = new Set('Li Be Na Mg Al K Ca Ti V Cr Mn Fe Co Ni Cu Zn Ga Rb Sr Zr Mo Ag Cd Sn Cs Ba W Pt Au Hg Pb'.split(' '));

// ---------------------------------------------------------------- 半反応式
// 戻り値：{ eq, z（電子の係数）, ox（酸化か）, terms: [{ formula, coef, side, charge, atoms }] } または { error, fix }
export function readHalf(text) {
  const p = parseEquation(text);
  if (p.ok && !p.left.some(x => x.electron) && !p.right.some(x => x.electron)) return { error: '電子 e⁻ がありません。電極の反応は、電子 e- を含むイオン反応式で書きます（例：Cu^2+ + 2e- -> Cu）' };
  if (p.ok && p.left.some(x => x.electron) && p.right.some(x => x.electron)) return { error: '電子 e⁻ が両辺にあります。片方の辺にまとめてください' };
  const r = readEquation(text);
  if (r.error) return r;
  const el = r.eq.left.find(x => x.electron), er = r.eq.right.find(x => x.electron);
  const terms = [...r.eq.left.map(x => ({ ...x, side: 'L' })), ...r.eq.right.map(x => ({ ...x, side: 'R' }))].filter(x => !x.electron);
  return { eq: r.eq, z: (el || er).coef, ox: !!er, terms };
}
// 量を考える物質。式を変えて前の選択がなくなったら、生成物のうち水・H⁺・OH⁻ でないもの（なければ反応物）にする
const DULL = new Set(['H2O', 'H+', 'OH-']);
function pickTerm(h, sp) {
  return h.terms.find(t => t.formula === sp) || h.terms.find(t => t.side === 'R' && !DULL.has(t.formula) && !t.charge)
    || h.terms.find(t => !DULL.has(t.formula) && !t.charge) || h.terms.find(t => !DULL.has(t.formula)) || h.terms[0];
}
// 電極に固体として残る（または電極から出ていく）とみなす物質：金属元素を含み、電荷のないもの
const isElectrodeSolid = (t) => !t.charge && !isGas(t.formula) && Object.keys(t.atoms).some(e => METALS.has(e));
const c = (x) => (Number.isInteger(x) ? String(x) : String(cleanFloat(x)));
const mx = (M) => (M.parts.length === 1 && M.parts[0].n === 1 ? cleanFloat(M.M) : mTeX(M));
const amtUnits = (f) => (isGas(f) ? ['g', 'mg', 'mol', 'mmol', 'L', 'mL'] : ['g', 'mg', 'mol', 'mmol']);

// 時間：「965」と単位、または「32分10秒」「2時間8分40秒」。小数点のない時間は、有効数字の桁数に数えない（exact）
export function readTime(vals, key, label) {
  const raw = String(vals[key] ?? '').normalize('NFKC').replace(/\s+/g, '');
  const m = raw.match(/^(?:(\d+)時間)?(?:(\d+)分)?(?:(\d+)秒)?$/);
  if (raw && m) {
    const v = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
    return v > 0 ? { value: v, exact: true, text: raw, tex: `\\text{${raw}}`, unit: 's', parts: m.slice(1).map(x => Number(x || 0)) } : { error: `${label}は 0 より大きい値で入れてください` };
  }
  const r = readQty(vals[key], vals[key + '@u'] || 's', { label, dim: 'time' });
  if (r.error) return r;
  const exact = /^\d+$/.test(raw);
  return { ...r, exact, tex: exact ? `${raw}\\,${uTeX(r.unit)}` : qTeX(r.raw, r.rawSig ?? r.sig, r.unit) };
}
const tVal = (t) => (t.exact ? String(cleanFloat(t.value)) : fmtMid(t.value, t.sig));
function timeStep(steps, t) {
  if (t.parts) {
    const s = t.parts.map((x, i) => (x ? (i === 2 ? `${x}` : `${x}\\times${[3600, 60][i]}`) : null)).filter(Boolean).join('+');
    if (t.parts[0] || t.parts[1]) steps.push({ tex: `t=${s}=${cleanFloat(t.value)}\\ \\mathrm s`, note: '時間を秒に直す（1 A は 1 秒あたり 1 C）', conv: true });
  } else if (t.unit !== 's') steps.push({ tex: `t=${t.tex}=${tVal(t)}\\ \\mathrm s`, note: '時間を秒に直す（1 A は 1 秒あたり 1 C）', conv: true });
}
const sigIn = (list) => list.filter(x => x && !x.exact);
const timeNote = (t) => (t && t.exact ? '小数点のない時間は正確な値とみなし、有効数字の桁数には数えていません。' : null);
const F_TEX = '9.65\\times10^{4}';
const LAW_F = { id: 'faraday', name: 'ファラデーの電気分解の法則', tex: 'n_{\\ce{e-}}=\\dfrac{Q}{F}=\\dfrac{It}{F}' };

// 物質量 → 質量・気体の体積（共通）
function massAndVolume(t, n, sig, ctx, steps, result, word, keys = { m: 'm', V: 'V' }) {
  const M = molar(t.formula, ctx); if (M.error) return M;
  if (t.charge) return { M };
  const m = n * M.M;
  steps.push({ tex: `m_{\\ce{${t.formula}}}=${fmtMid(n, sig)}\\ \\mathrm{mol}\\times${cleanFloat(M.M)}\\ \\mathrm{g/mol}=${fmtMid(m, sig)}\\ \\mathrm g`, note: `モル質量 $M=${mx(M)}$`,
    ask: { key: keys.m, label: `${t.formula} の質量`, value: m, unit: 'g' } });
  result.push({ label: `${word}${t.formula} の質量`, tex: qTeX(m, sig, 'g'), value: m, unit: 'g', sig });
  if (isGas(t.formula)) {
    const V = n * CONST.Vm.v;
    steps.push({ tex: `V_{\\ce{${t.formula}}}=${fmtMid(n, sig)}\\ \\mathrm{mol}\\times22.4\\ \\mathrm{L/mol}=${fmtMid(V, sig)}\\ \\mathrm L`, note: '標準状態（0 ℃，1.013×10⁵ Pa）の気体の体積',
      ask: { key: keys.V, label: `${t.formula} の体積（標準状態、L）`, value: V, unit: 'L', alts: [{ value: V / 1000, why: 'mL と L を取り違えた' }] } });
    result.push({ label: `${word}${t.formula} の体積（標準状態）`, tex: qTeX(V, sig, 'L'), value: V, unit: 'L', sig });
  }
  return { M };
}
// 既知の量 → 物質量（共通）
function knownMol(v, key, t, ctx, sig, steps, askKey) {
  const A = q(v, key, { label: `${t.formula} の量`, dims: ['amount', 'mass', 'volume'], unit: 'g' }); if (A.error) return A;
  if (A.dim === 'volume' && !isGas(t.formula)) return { error: `${t.formula} は標準状態で気体ではないので、体積から物質量は求められません` };
  const M = molar(t.formula, ctx); if (M.error) return M;
  const s = sig(A);
  convStep(steps, A, { mass: 'g', amount: 'mol', volume: 'L' }[A.dim]);
  const r = toMol(A, M.M, t.formula);
  if (r.tex) steps.push({ tex: `n_{\\ce{${t.formula}}}=${r.tex.replace(/^n=/, '')}=${fmtMid(r.n, s)}\\ \\mathrm{mol}`, note: A.dim === 'mass' ? `モル質量 $M=${mx(M)}$` : '標準状態の気体',
    ask: { key: askKey, label: `${t.formula} の物質量`, value: r.n, unit: 'mol', alts: [{ value: A.value, why: 'g（または L）をそのまま物質量として使った' }] } });
  return { A, n: r.n, M };
}
const poleStep = (h, dev) => {
  const names = dev === 'cell' ? ['負極', '正極'] : ['陽極', '陰極'];
  return { tex: `${eqTeX(h.eq)}\\quad\\text{（${h.ox ? '酸化' : '還元'}：${poleOf(dev, h.ox)}）}`, note: `電子 e⁻ が${h.ox ? '右辺にあるので、電子を放出する酸化' : '左辺にあるので、電子を受け取る還元'}。${dev === 'cell' ? '電池では、酸化が起こる極が負極、還元が起こる極が正極' : '電気分解では、酸化が起こる極が陽極、還元が起こる極が陰極'}。`,
    ask: { kind: 'choice', key: 'pole', label: 'この反応が起こる極は？', options: names, value: h.ox ? 0 : 1, whyWrong: names.map((_, i) => (i === (h.ox ? 0 : 1) ? '' : `電子 e⁻ は${h.ox ? '右辺（放出する＝酸化）' : '左辺（受け取る＝還元）'}にあります`)) } };
};

// =====================================================================================
// faraday：電気量と電極で変化する量
// =====================================================================================
const DIR = { fwd: '電気量 → 物質の量', inv: '物質の量 → 電気量・時間・電流・電流効率' };
const SRC = { It: '電流と時間', Q: '電気量', ne: '電子の物質量' };
const faraday = {
  id: 'faraday', theme: 'electrolysis', name: '電気量と物質の量',
  goal: '流した電気量から、電極で生じる・消費される物質の量を求める（逆算・電流効率も）',
  defaults: { dev: 'elec', eq: 'Cu^2+ + 2e- -> Cu', sp: 'Cu', dir: 'fwd', src: 'It', I: '2.00', 'I@u': 'A', t: '965', 't@u': 's', Q: '', 'Q@u': 'C_', ne: '', 'ne@u': 'mol', a: '', 'a@u': 'g', eff: '' },
  inputs(v) {
    const h = readHalf(v.eq || '');
    const out = [{ key: 'dev', type: 'select', label: '装置', options: Object.entries(DEV) },
      { key: 'eq', type: 'equation', label: '電極の反応（電子 e- を含む式）', presets: HALF, presetLabel: 'よく使う電極の反応から選ぶ', help: '例：Cu^2+ + 2e- -> Cu、2H2O -> O2 + 4H+ + 4e-' }];
    if (h.error) return out;
    const t = pickTerm(h, v.sp);
    if (v.sp !== t.formula) v.sp = t.formula;
    out.push({ key: 'sp', type: 'select', label: '量を考える物質', options: h.terms.map(x => [x.formula, x.formula]) },
      { key: 'dir', type: 'select', label: '求める向き', options: Object.entries(DIR) });
    if (v.dir === 'inv') {
      out.push({ key: 'a', type: 'qty', label: `${t.formula} の変化した量`, units: amtUnits(t.formula) },
        { key: 'I', type: 'qty', label: '電流', units: ['A', 'mA'], optional: true, help: '電流だけなら時間、時間だけなら電流、両方なら電流効率を求める' },
        { key: 't', type: 'qty', label: '時間', units: ['s', 'min', 'h'], optional: true, help: '「32分10秒」のようにも書ける' });
      if (blank(v, 'I') || blank(v, 't')) out.push({ key: 'eff', type: 'qty', label: '電流効率', units: ['%'], optional: true, help: '空欄なら 100 %' });
      return out;
    }
    out.push({ key: 'src', type: 'select', label: 'わかっているもの', options: Object.entries(SRC) });
    const s = v.src in SRC ? v.src : 'It';
    if (s === 'It') out.push({ key: 'I', type: 'qty', label: '電流', units: ['A', 'mA'] }, { key: 't', type: 'qty', label: '時間', units: ['s', 'min', 'h'], help: '「32分10秒」のようにも書ける' });
    if (s === 'Q') out.push({ key: 'Q', type: 'qty', label: '電気量', units: ['C_'] });
    if (s === 'ne') out.push({ key: 'ne', type: 'qty', label: '電子の物質量', units: ['mol', 'mmol'] });
    out.push({ key: 'eff', type: 'qty', label: '電流効率', units: ['%'], optional: true, help: '流した電気量のうち、この反応に使われた割合。空欄なら 100 %' });
    return out;
  },
  compute(v, ctx) {
    const h = readHalf(v.eq || '');
    if (h.error) return { ...fail(h.error), fix: h.fix };
    const dev = v.dev in DEV ? v.dev : 'elec', dir = v.dir === 'inv' ? 'inv' : 'fwd';
    const t = pickTerm(h, v.sp), { z } = h, nu = t.coef, F = CONST.F.v;
    const pole = poleOf(dev, h.ox), word = t.side === 'R' ? '生じる ' : '消費される ';
    const steps = [poleStep(h, dev)], given = [{ label: `${pole}の反応`, tex: eqTeX(h.eq) }], result = [], warnings = [], notes = [];
    const ratio = { tex: `\\ce{e-}:\\ce{${t.formula}}=${c(z)}:${c(nu)}` };
    let E = null;
    if (!blank(v, 'eff') && !(dir === 'inv' && !blank(v, 'I') && !blank(v, 't'))) {
      E = readQty(v.eff, '%', { label: '電流効率', dim: 'ratio' }); if (E.error) return fail(E.error);
      if (E.value > 1) return fail('電流効率は 100 % をこえません');
      given.push({ label: '電流効率', tex: qTeX(E.raw, E.rawSig ?? E.sig, '%') });
    }
    const eta = E ? E.value : 1;
    let I = null, T = null, used = [], ne, n, Qtot, M, target, sig;

    if (dir === 'fwd') {
      const src = v.src in SRC ? v.src : 'It';
      if (src === 'It') {
        I = q(v, 'I', { label: '電流', dim: 'current', unit: 'A' }); if (I.error) return fail(I.error);
        T = readTime(v, 't', '時間'); if (T.error) return fail(T.error);
        used = [I, T, E]; sig = sigFor(ctx, sigIn(used));
        given.push({ label: '電流', tex: qTeX(I.raw, I.rawSig ?? I.sig, I.unit) }, { label: '時間', tex: T.tex });
        convStep(steps, I, 'A'); timeStep(steps, T);
        Qtot = I.value * T.value;
        steps.push({ tex: `Q=It=${fmtMid(I.value, I.sig)}\\ \\mathrm A\\times${tVal(T)}\\ \\mathrm s=${fmtMid(Qtot, sig)}\\ \\mathrm C`, note: '電気量 [C] = 電流 [A] × 時間 [s]',
          ask: { key: 'Q', label: '流れた電気量（C）', value: Qtot, unit: 'C_', alts: [{ value: I.value * T.value / 60, why: '時間を秒に直していない（分のまま計算した）' }, { value: I.value * T.value / 3600, why: '時間を秒に直していない（時間のまま計算した）' }] } });
      } else if (src === 'Q') {
        const X = q(v, 'Q', { label: '電気量', dim: 'charge', unit: 'C_' }); if (X.error) return fail(X.error);
        used = [X, E]; sig = sigFor(ctx, sigIn(used)); Qtot = X.value; given.push({ label: '電気量', tex: qTeX(X.raw, X.rawSig ?? X.sig, 'C_') });
      } else {
        const X = q(v, 'ne', { label: '電子の物質量', dim: 'amount', unit: 'mol' }); if (X.error) return fail(X.error);
        used = [X, E]; sig = sigFor(ctx, sigIn(used)); ne = X.value; Qtot = ne * F; given.push({ label: '電子の物質量', tex: qTeX(X.raw, X.rawSig ?? X.sig, X.unit) });
        convStep(steps, X, 'mol');
      }
      if (ne == null) {
        ne = Qtot / F;
        steps.push({ tex: `n_{\\ce{e-}}=\\dfrac{Q}{F}=\\dfrac{${fmtMid(Qtot, sig)}\\ \\mathrm C}{${F_TEX}\\ \\mathrm{C/mol}}=${fmtMid(ne, sig)}\\ \\mathrm{mol}`, note: '電子 1 mol の電気量は $9.65\\times10^{4}$ C',
          ask: { key: 'ne', label: '流れた電子の物質量', value: ne, unit: 'mol' } });
      }
      let nu_e = ne;
      if (E) {
        nu_e = ne * eta;
        steps.push({ tex: `n_{\\ce{e-}}'=${fmtMid(ne, sig)}\\times\\dfrac{${fmtMid(E.raw, sig)}}{100}=${fmtMid(nu_e, sig)}\\ \\mathrm{mol}`, note: 'この反応に使われた電子だけを数える。残りはほかの反応（水素の発生など）に使われた',
          ask: { key: 'neu', label: 'この反応に使われた電子の物質量', value: nu_e, unit: 'mol', alts: [{ value: ne / eta, why: '電流効率で割っている（使われた電子は、流れた電子より少ない）' }] } });
      }
      n = nu_e * nu / z;
      steps.push({ tex: `n_{\\ce{${t.formula}}}=${fmtMid(nu_e, sig)}\\ \\mathrm{mol}\\times\\dfrac{${c(nu)}}{${c(z)}}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, note: `係数の比 $${ratio.tex}$`,
        ask: { key: 'n', label: `${t.formula} の物質量`, value: n, unit: 'mol', alts: z === nu ? [] : [{ value: nu_e, why: `電子との係数の比（${c(z)}：${c(nu)}）を使っていない` }, { value: nu_e * z / nu, why: '係数の比を逆にした' }] } });
      result.push({ label: '流れた電子の物質量', tex: qTeX(ne, sig, 'mol'), value: ne, unit: 'mol', sig }, { label: `${word}${t.formula} の物質量`, tex: qTeX(n, sig, 'mol'), value: n, unit: 'mol', sig });
      const r = massAndVolume(t, n, sig, ctx, steps, result, word); if (r.error) return fail(r.error);
      M = r.M; ne = nu_e;
      target = `${pole}で${word}${t.formula} の量`;
    } else {
      const hasI = !blank(v, 'I'), hasT = !blank(v, 't');
      if (hasI) { I = q(v, 'I', { label: '電流', dim: 'current', unit: 'A' }); if (I.error) return fail(I.error); }
      if (hasT) { T = readTime(v, 't', '時間'); if (T.error) return fail(T.error); }
      const K = knownMol(v, 'a', t, ctx, (A) => (sig = sigFor(ctx, sigIn([A, I, T, E]))), steps, 'n'); if (K.error) return fail(K.error);
      used = [K.A, I, T, E]; n = K.n; M = K.M;
      given.push({ label: `${t.formula} の変化した量`, tex: qTeX(K.A.raw, K.A.rawSig ?? K.A.sig, K.A.unit) });
      if (I) given.push({ label: '電流', tex: qTeX(I.raw, I.rawSig ?? I.sig, I.unit) });
      if (T) given.push({ label: '時間', tex: T.tex });
      ne = n * z / nu;
      steps.push({ tex: `n_{\\ce{e-}}=${fmtMid(n, sig)}\\ \\mathrm{mol}\\times\\dfrac{${c(z)}}{${c(nu)}}=${fmtMid(ne, sig)}\\ \\mathrm{mol}`, note: `係数の比 $${ratio.tex}$`,
        ask: { key: 'ne', label: 'この反応に使われた電子の物質量', value: ne, unit: 'mol', alts: z === nu ? [] : [{ value: n, why: `電子との係数の比（${c(z)}：${c(nu)}）を使っていない` }, { value: n * nu / z, why: '係数の比を逆にした' }] } });
      const Qn = ne * F;
      steps.push({ tex: `Q=n_{\\ce{e-}}F=${fmtMid(ne, sig)}\\ \\mathrm{mol}\\times${F_TEX}\\ \\mathrm{C/mol}=${fmtMid(Qn, sig)}\\ \\mathrm C`, note: 'この反応に使われた電気量', ask: { key: 'Q', label: 'この反応に使われた電気量（C）', value: Qn, unit: 'C_' } });
      result.push({ label: '使われた電子の物質量', tex: qTeX(ne, sig, 'mol'), value: ne, unit: 'mol', sig }, { label: '使われた電気量', tex: qTeX(Qn, sig, 'C_'), value: Qn, unit: 'C_', sig });
      Qtot = Qn / eta;
      if (I && T) {
        convStep(steps, I, 'A'); timeStep(steps, T);
        const Qf = I.value * T.value, e = Qn / Qf;
        Qtot = Qf;
        steps.push({ tex: `Q_{\\text{流れた}}=It=${fmtMid(I.value, I.sig)}\\ \\mathrm A\\times${tVal(T)}\\ \\mathrm s=${fmtMid(Qf, sig)}\\ \\mathrm C`, note: '流れた電気量の全体', ask: { key: 'Qf', label: '流れた電気量（C）', value: Qf, unit: 'C_' } },
          { tex: `\\dfrac{${fmtMid(Qn, sig)}\\ \\mathrm C}{${fmtMid(Qf, sig)}\\ \\mathrm C}\\times100=${fmtMid(e * 100, sig)}\\ \\%`, note: '電流効率 = この反応に使われた電気量 ÷ 流れた電気量', ask: { key: 'eff', label: '電流効率（%）', value: e * 100, unit: '%', alts: [{ value: 100 / e, why: '割る向きが逆（流れた電気量で割る）' }] } });
        result.push({ label: '電流効率', tex: qTeX(e * 100, sig, '%'), value: e * 100, unit: '%', sig });
        if (e > 1.005) warnings.push('電流効率が 100 % をこえました。流れた電気量より多くの電気量は使えないので、反応式・量・単位を確かめてください。');
        else if (e < 0.995) notes.push(`残りの電気量 ${fmt((1 - e) * 100, 2)} % は、同じ極で起こる別の反応に使われたと考えられます。`);
        target = '電流効率';
      } else {
        if (E) {
          steps.push({ tex: `Q_{\\text{流れた}}=\\dfrac{${fmtMid(Qn, sig)}\\ \\mathrm C}{${cleanFloat(eta)}}=${fmtMid(Qtot, sig)}\\ \\mathrm C`, note: '使われない分も流す必要があるので、電流効率で割る', ask: { key: 'Qf', label: '流す必要がある電気量（C）', value: Qtot, unit: 'C_', alts: [{ value: Qn * eta, why: '電流効率をかけている（必要な電気量は、使われる電気量より多い）' }] } });
          result.push({ label: '流す電気量', tex: qTeX(Qtot, sig, 'C_'), value: Qtot, unit: 'C_', sig });
        }
        target = '流れた電気量';
        if (I) {
          convStep(steps, I, 'A');
          const s = Qtot / I.value;
          steps.push({ tex: `t=\\dfrac{Q}{I}=\\dfrac{${fmtMid(Qtot, sig)}\\ \\mathrm C}{${fmtMid(I.value, I.sig)}\\ \\mathrm A}=${fmtMid(s, sig)}\\ \\mathrm s`, ask: { key: 't', label: '電気分解した時間（秒）', value: s, unit: 's', alts: [{ value: s / 60, why: '分で答えている' }] } });
          result.push({ label: '時間', tex: qTeX(s, sig, 's'), value: s, unit: 's', sig });
          if (s >= 60) result.push({ label: '時間（分）', tex: `${fmt(s / 60, sig)}\\ \\text{分}`, value: s / 60, unit: 'min', sig });
          target = '電流を流した時間';
        }
        if (T) {
          timeStep(steps, T);
          const i = Qtot / T.value;
          steps.push({ tex: `I=\\dfrac{Q}{t}=\\dfrac{${fmtMid(Qtot, sig)}\\ \\mathrm C}{${tVal(T)}\\ \\mathrm s}=${fmtMid(i, sig)}\\ \\mathrm A`, ask: { key: 'I', label: '電流（A）', value: i, unit: 'A', alts: [{ value: i * 60, why: '時間を分のまま使った' }] } });
          result.push({ label: '電流', tex: qTeX(i, sig, 'A'), value: i, unit: 'A', sig });
          target = '電流';
        }
      }
    }

    // 電極の質量変化：固体（金属元素を含む、電荷のない物質）の出入りだけを数える
    const solids = h.terms.filter(isElectrodeSolid);
    if (solids.length) {
      const parts = [];
      for (const x of solids) { const m = molarMass(x.formula, ctx.table); if (!m.ok) return fail(m.error); parts.push({ ...x, M: m.M, s: x.side === 'R' ? 1 : -1 }); }
      const per = parts.reduce((a, x) => a + x.s * x.coef * x.M, 0), dm = ne / z * per;
      if (parts.length > 1) steps.push({ tex: `\\Delta m=(${parts.map((x, i) => `${x.s < 0 ? '-' : i ? '+' : ''}${x.coef === 1 ? '' : `${c(x.coef)}\\times`}${cleanFloat(x.M)}`).join('')})\\ \\mathrm{g/mol}\\times\\dfrac{${fmtMid(ne, sig)}\\ \\mathrm{mol}}{${c(z)}}=${fmtMid(dm, sig)}\\ \\mathrm g`,
        note: `電極に残る固体だけを数える（${parts.map(x => `${x.formula} が${x.s > 0 ? '増える' : '減る'}`).join('、')}）`, ask: { key: 'dm', label: `${pole}の質量変化（g。減るなら負）`, value: dm, unit: 'g', signHint: '符号が逆です（増えるのは生じる固体、減るのは消費される固体）' } });
      result.push({ label: `${pole}の質量変化`, tex: `${qTeX(Math.abs(dm), sig, 'g')}\\ \\text{${dm < 0 ? '減少' : '増加'}}`, value: dm, unit: 'g', sig });
      notes.push(`${pole}の質量変化は、${parts.map(x => x.formula).join('・')} がすべて電極の固体として出入りするとした値です。極に付かずに落ちたり、溶けたりする場合は使えません。`);
    }
    const per = M && !t.charge ? M.M : null, yv = per ? n * per : n;
    const y0 = per ? { label: `${t.formula} の質量`, unit: 'g', min: 0 } : { label: `${t.formula} の物質量`, unit: 'mol', min: 0 };
    const xm = Qtot * 1.3, k = (per || 1) * nu / z / F, act = yv / Qtot;
    const series = [{ name: act < k * 0.995 ? '実際' : '', pts: [[0, 0], [xm, act * xm]] }];
    if (act < k * 0.995) series.push({ name: '電流効率 100 % のとき', dash: true, pts: [[0, 0], [xm, k * xm]] });
    return report({ given, target,
      laws: [LAW_F, { name: '電気量', tex: 'Q=It' }, { name: '電子と物質の量的関係', tex: `n_{\\text{物質}}=n_{\\ce{e-}}\\times\\dfrac{\\nu}{z}` }],
      conditions: ['電流は一定で、時間は秒で表す。', `この極で起こる反応は、書いた式の反応${E || (I && T && dir === 'inv') ? '（電流効率の分）' : 'だけ'}とする。`, 'イオンや水が途中でなくならない（なくなると、別の反応に切り替わる）。', ...(isGas(t.formula) ? ['生じた気体は水に溶けず、体積は標準状態（22.4 L/mol）で考える。'] : [])],
      setup: [{ tex: `Q\\ \\to\\ n_{\\ce{e-}}\\ \\to\\ n_{\\ce{${t.formula}}}\\qquad ${ratio.tex}` }],
      why: '電子 1 mol の電気量は決まっている（電気素量 × アボガドロ定数 = F）。電極では、式の係数の比で電子と物質が反応するので、電気量がわかれば電子の物質量がわかり、変化する物質の量が決まる。',
      steps, units: 'A = C/s なので A × s = C。C ÷ (C/mol) = mol。',
      result, notes: [...notes, timeNote(T), ambiguousNote(sigIn(used), ctx), M && approxNote(M), '反対の極にも、同じ物質量の電子が流れる。'].filter(Boolean), warnings,
      chart: { type: 'line', x: { label: '流れた電気量', unit: 'C', min: 0 }, y: y0, series, marks: [{ x: Qtot, y: yv, label: '今回' }], aria: `流れた電気量と ${t.formula} の量の関係（比例）` } });
  },
  practice: {
    levels: [0, 1, 2, 3, 4],
    gen(level, R) {
      const metal = [['Cu^2+ + 2e- -> Cu', 'Cu', '硫酸銅(II) 水溶液', 2, 63.5], ['Ag+ + e- -> Ag', 'Ag', '硝酸銀水溶液', 1, 108]];
      const gas = [['2H2O -> O2 + 4H+ + 4e-', 'O2', '硫酸ナトリウム水溶液（白金電極）の陽極', 4], ['2Cl- -> Cl2 + 2e-', 'Cl2', '塩化ナトリウム水溶液（炭素電極）の陽極', 2], ['2H2O + 2e- -> H2 + 2OH-', 'H2', '塩化ナトリウム水溶液（炭素電極）の陰極', 2]];
      const I = R.pick(['0.500', '1.00', '2.00', '2.50']), t = R.pick([965, 1930, 3860, 4825]);
      const base = { ...faraday.defaults, dev: 'elec' };
      const m = R.pick(metal), g = R.pick(gas);
      if (level === 0) return { vals: { ...base, eq: m[0], sp: m[1], I, t: String(t) }, prompt: `${m[2]}を ${I} A の電流で ${t} 秒間電気分解した。流れた電気量と、流れた電子の物質量を求めよ。`, asks: ['Q', 'ne'] };
      if (level === 1) return { vals: { ...base, eq: m[0], sp: m[1], I, t: String(t) }, prompt: `${m[2]}を ${I} A の電流で ${t} 秒間電気分解したところ、一方の極で $\\ce{${m[0]}}$ の反応が起こった。この反応が起こる極と、析出する金属の質量を答えよ。`, asks: ['pole', 'ne', 'n', 'm'] };
      if (level === 2) {
        const mm = `${Math.floor(t / 60)}分${t % 60}秒`;
        return { vals: { ...base, eq: g[0], sp: g[1], I, t: mm }, prompt: `${g[2]}では $\\ce{${g[0]}}$ の反応が起こる。${I} A で ${mm}間電気分解したとき、発生する気体の標準状態での体積を求めよ。`, asks: ['Q', 'ne', 'n', 'V'] };
      }
      if (level === 3) {
        const mass = strSig(R.pick([0.01, 0.02, 0.03]) / m[3] * m[4], 3);
        return { vals: { ...base, eq: m[0], sp: m[1], dir: 'inv', a: mass, 'a@u': 'g', I, t: '' }, prompt: `${m[2]}を ${I} A の一定電流で電気分解したところ、陰極に ${m[1]} が ${mass} g 析出した。電流を流した時間（秒）を求めよ。`, asks: ['n', 'ne', 'Q', 't'] };
      }
      const e = R.pick([0.6, 0.75, 0.8, 0.9]), mz = strSig(Number(I) * t / 96500 / 2 * 65 * e, 3);
      return { vals: { ...base, eq: 'Zn^2+ + 2e- -> Zn', sp: 'Zn', dir: 'inv', a: mz, 'a@u': 'g', I, t: String(t) }, prompt: `硫酸亜鉛水溶液を ${I} A で ${t} 秒間電気分解したところ、陰極に亜鉛が ${mz} g 析出し、同時に水素も発生した。亜鉛の析出の電流効率（%）を求めよ。`, asks: ['n', 'ne', 'Q', 'Qf', 'eff'] };
    },
  },
};

// =====================================================================================
// series：直列につないだ 2 つの電極
// =====================================================================================
const series = {
  id: 'series', theme: 'electrolysis', name: '直列の電解槽',
  goal: '直列なら流れる電子の物質量が等しいことを使い、一方の電極の量からもう一方の量を求める',
  defaults: { eq1: 'Ag+ + e- -> Ag', s1: 'Ag', a: '1.08', 'a@u': 'g', eq2: 'Cu^2+ + 2e- -> Cu', s2: 'Cu' },
  inputs(v) {
    const p = { presets: HALF, presetLabel: 'よく使う電極の反応から選ぶ' };
    const h1 = readHalf(v.eq1 || ''), h2 = readHalf(v.eq2 || '');
    const out = [{ key: 'eq1', type: 'equation', label: '電極 1 の反応（量がわかっている方）', ...p }];
    if (!h1.error) {
      const t = pickTerm(h1, v.s1); v.s1 = t.formula;
      out.push({ key: 's1', type: 'select', label: '電極 1 の物質', options: h1.terms.map(x => [x.formula, x.formula]) }, { key: 'a', type: 'qty', label: `${t.formula} の変化した量`, units: amtUnits(t.formula) });
    }
    out.push({ key: 'eq2', type: 'equation', label: '電極 2 の反応（求める方）', ...p });
    if (!h2.error) { v.s2 = pickTerm(h2, v.s2).formula; out.push({ key: 's2', type: 'select', label: '電極 2 の物質', options: h2.terms.map(x => [x.formula, x.formula]) }); }
    return out;
  },
  compute(v, ctx) {
    const h1 = readHalf(v.eq1 || ''), h2 = readHalf(v.eq2 || '');
    if (h1.error) return { ...fail(`電極 1：${h1.error}`), fix: h1.fix };
    if (h2.error) return { ...fail(`電極 2：${h2.error}`), fix: h2.fix };
    const t1 = pickTerm(h1, v.s1), t2 = pickTerm(h2, v.s2), steps = [], result = [];
    let sig;
    const K = knownMol(v, 'a', t1, ctx, (A) => (sig = sigFor(ctx, [A])), steps, 'n1'); if (K.error) return fail(K.error);
    const ne = K.n * h1.z / t1.coef, n2 = ne * t2.coef / h2.z;
    steps.push({ tex: `n_{\\ce{e-}}=${fmtMid(K.n, sig)}\\ \\mathrm{mol}\\times\\dfrac{${c(h1.z)}}{${c(t1.coef)}}=${fmtMid(ne, sig)}\\ \\mathrm{mol}`, note: `電極 1 の係数の比 $\\ce{e-}:\\ce{${t1.formula}}=${c(h1.z)}:${c(t1.coef)}$。直列なので、電極 2 にも同じ物質量の電子が流れる`,
      ask: { key: 'ne', label: '流れた電子の物質量', value: ne, unit: 'mol', alts: h1.z === t1.coef ? [] : [{ value: K.n, why: '電子との係数の比を使っていない' }, { value: K.n * t1.coef / h1.z, why: '係数の比を逆にした' }] } },
    { tex: `n_{\\ce{${t2.formula}}}=${fmtMid(ne, sig)}\\ \\mathrm{mol}\\times\\dfrac{${c(t2.coef)}}{${c(h2.z)}}=${fmtMid(n2, sig)}\\ \\mathrm{mol}`, note: `電極 2 の係数の比 $\\ce{e-}:\\ce{${t2.formula}}=${c(h2.z)}:${c(t2.coef)}$`,
      ask: { key: 'n2', label: `${t2.formula} の物質量`, value: n2, unit: 'mol', alts: [...(Math.abs(n2 - K.n) > 1e-12 ? [{ value: K.n, why: '等しいのは電子の物質量で、物質の物質量ではない' }] : []), ...(h2.z === t2.coef ? [] : [{ value: ne * h2.z / t2.coef, why: '係数の比を逆にした' }])] } });
    result.push({ label: '流れた電子の物質量', tex: qTeX(ne, sig, 'mol'), value: ne, unit: 'mol', sig }, { label: `電極 2 の ${t2.formula} の物質量`, tex: qTeX(n2, sig, 'mol'), value: n2, unit: 'mol', sig });
    const r = massAndVolume(t2, n2, sig, ctx, steps, result, '電極 2 の ', { m: 'm2', V: 'V2' }); if (r.error) return fail(r.error);
    const xm = ne * 1.3, line = (h, t) => [[0, 0], [xm, xm * t.coef / h.z]];
    return report({ given: [{ label: '電極 1 の反応', tex: eqTeX(h1.eq) }, { label: `${t1.formula} の変化した量`, tex: qTeX(K.A.raw, K.A.rawSig ?? K.A.sig, K.A.unit) }, { label: '電極 2 の反応', tex: eqTeX(h2.eq) }],
      target: `電極 2 で${t2.side === 'R' ? '生じる' : '消費される'} ${t2.formula} の量`,
      laws: [{ name: '直列の回路', tex: 'n_{\\ce{e-}}\\text{（電極 1）}=n_{\\ce{e-}}\\text{（電極 2）}' }, LAW_F],
      conditions: ['2 つの電極は同じ回路に直列につながっている（同じ槽の陽極と陰極も同じ）。並列のときは電流が分かれるので使えない。', 'それぞれの極で起こる反応は、書いた式の反応だけとする（電流効率 100 %）。', ...(isGas(t2.formula) ? ['生じた気体は水に溶けず、体積は標準状態（22.4 L/mol）で考える。'] : [])],
      setup: [{ tex: `n_{\\ce{${t1.formula}}}\\ \\to\\ n_{\\ce{e-}}\\ \\to\\ n_{\\ce{${t2.formula}}}` }],
      why: '直列の回路では、どこでも同じ電流が同じ時間流れる。だから、どの電極を出入りする電子の物質量も等しい。',
      steps, units: 'g ÷ (g/mol) = mol。係数の比には単位がない。', result,
      notes: ['等しいのは電子の物質量。析出する金属の物質量や質量は、イオンの価数とモル質量で変わる。', ambiguousNote([K.A], ctx), approxNote(K.M), r.M && approxNote(r.M)].filter(Boolean), warnings: [],
      chart: { type: 'line', x: { label: '流れた電子の物質量', unit: 'mol', min: 0 }, y: { label: '変化した物質の物質量', unit: 'mol', min: 0 }, series: [{ name: `電極 1：${t1.formula}`, pts: line(h1, t1) }, { name: `電極 2：${t2.formula}`, dash: true, pts: line(h2, t2) }], marks: [{ x: ne, y: K.n }, { x: ne, y: n2 }], aria: '流れた電子の物質量と、2 つの電極で変化した物質の物質量の関係' } });
  },
  practice: {
    levels: [2, 3],
    gen(level, R) {
      const A = R.pick([['Ag+ + e- -> Ag', 'Ag', '硝酸銀水溶液', 1, 108], ['Cu^2+ + 2e- -> Cu', 'Cu', '硫酸銅(II) 水溶液', 2, 63.5]]);
      const a = strSig(R.pick([0.01, 0.02, 0.04, 0.05]) / A[3] * A[4], 3);
      if (level === 2) {
        const B = A[1] === 'Ag' ? ['Cu^2+ + 2e- -> Cu', 'Cu', '硫酸銅(II) 水溶液'] : ['Ag+ + e- -> Ag', 'Ag', '硝酸銀水溶液'];
        return { vals: { eq1: A[0], s1: A[1], a, 'a@u': 'g', eq2: B[0], s2: B[1] }, prompt: `${A[2]}の槽と${B[2]}の槽を直列につなぎ、白金電極で電気分解したところ、${A[2]}の陰極に ${A[1]} が ${a} g 析出した。${B[2]}の陰極に析出した ${B[1]} の質量を求めよ。`, asks: ['n1', 'ne', 'n2', 'm2'] };
      }
      return { vals: { eq1: A[0], s1: A[1], a, 'a@u': 'g', eq2: '2H2O -> O2 + 4H+ + 4e-', s2: 'O2' }, prompt: `${A[2]}を白金電極で電気分解したところ、陰極に ${A[1]} が ${a} g 析出した。陽極（$\\ce{2H2O -> O2 + 4H+ + 4e-}$）で発生した酸素の標準状態での体積を求めよ。`, asks: ['n1', 'ne', 'n2', 'V2'] };
    },
  },
};

export const TOOLS = [faraday, series];
