// Phase 3（後半）：熱化学の計算ツール（画面を持たない純粋な関数）
//   heat     熱量 Q = mcΔT（比熱・熱容量・モル比熱、熱の収支、反応エンタルピーの測定）
//   rxnheat  反応エンタルピーと反応量（式の向き・係数・物質量と熱量）
//   hess     ヘスの法則（式の組み合わせを求める／生成エンタルピーから）
//   bond     結合エネルギーからの反応エンタルピーの概算
// 符号：エンタルピー変化 ΔH（発熱なら負）で書く（2022 年からの高校化学の表し方）。
//   旧来の「反応熱 Q（発熱を正）」とは Q = −ΔH の関係。
import { readQty, report, fail, fmt, fmtMid, qTeX, uTeX, cleanFloat, sigAfterAdd, parseNum, unitLabel, convert, strSig } from './core.js';
import { parseFormula, parseEquation, ceTeX } from './chem.js';
import { sigFor, ambiguousNote, molar, q, blank, isGas, toMol } from './stoich.js';
import { FORMATION, BOND, MOLECULE_BONDS, SOURCES, bondTeX } from './refdata.js';

const AQ_GAS_TH = new Set(['HCl', 'NH3', 'HBr', 'HI', 'H2S']);   // 水溶液としてもよく出る気体
export const FILE_VERSION = '0.6.0';

const T_UNITS = ['C', 'K'];
const kJ = (j) => j / 1000;
const signWord = (dH) => (dH < 0 ? '発熱' : dH > 0 ? '吸熱' : '熱の出入りなし');
const pm = (x, sig) => `${x > 0 ? '+' : ''}${fmt(x, sig)}`;

// ---------------------------------------------------------------- 状態つきの化学式・熱化学方程式
// 「H2O(l)」「C(黒鉛)」「CO2(気)」→ { key: 'H2O(l)', formula: 'H2O', phase: 'l' }
const PHASE_JA = { 固: 's', 液: 'l', 気: 'g', 黒鉛: 's', 固体: 's', 液体: 'l', 気体: 'g', aq: 'aq' };
export function speciesKey(s) {
  const t = String(s).normalize('NFKC').replace(/\s+/g, '');
  const m = t.match(/^(.*?)\((s|l|g|aq|固|液|気|黒鉛|固体|液体|気体)\)$/);
  const formula = m ? m[1] : t, phase = m ? (PHASE_JA[m[2]] || m[2]) : '';
  return { formula, phase, key: phase ? `${formula}(${phase})` : formula };
}
// 熱化学方程式を読む：係数つきの項に分け、状態も保つ。{ ok, terms: [{ coef, side, formula, phase, key, atoms }] }
export function parseThermo(src) {
  const s = String(src ?? '').normalize('NFKC').replace(/→|⟶/g, '->').replace(/⇄|⇌|<->/g, '<=>').trim();
  const am = s.match(/\s*(<=>|->|=)\s*/);
  if (!am) return { ok: false, error: '矢印（->）がありません' };
  const sides = [s.slice(0, am.index), s.slice(am.index + am[0].length)];
  const terms = [];
  for (const [k, side] of sides.entries()) {
    for (const raw of side.split(/\s+\+\s+|\s*\+\s*(?=[\d(A-Z])/).map(x => x.trim()).filter(Boolean)) {
      const m = raw.match(/^(\d+\/\d+|\d*\.\d+|\d+)?\s*(.+)$/);
      const sk = speciesKey(m[2]);
      const f = parseFormula(sk.formula);
      if (!f.ok) return { ok: false, error: `「${raw}」：${f.error}` };
      const coef = m[1] ? (m[1].includes('/') ? m[1].split('/').reduce((a, b) => a / b) : Number(m[1])) : 1;
      terms.push({ coef, side: k ? 'R' : 'L', ...sk, atoms: f.atoms, charge: f.charge });
    }
  }
  if (!terms.some(t => t.side === 'L') || !terms.some(t => t.side === 'R')) return { ok: false, error: '左辺と右辺の両方に物質を書いてください' };
  // 原子のつり合い
  const diff = {};
  for (const t of terms) for (const [el, n] of Object.entries(t.atoms)) diff[el] = (diff[el] || 0) + (t.side === 'R' ? 1 : -1) * t.coef * n;
  const bad = Object.entries(diff).filter(([, d]) => Math.abs(d) > 1e-9);
  if (bad.length) return { ok: false, error: `原子の数がつり合っていません（${bad.map(([el, d]) => `${el} が${d > 0 ? '右辺' : '左辺'}に ${Math.abs(cleanFloat(d))} 個多い`).join('、')}）` };
  return { ok: true, terms };
}
const frac = (c) => {
  if (Math.abs(c - Math.round(c)) < 1e-9) return String(Math.round(c));
  for (const d of [2, 3, 4, 6]) if (Math.abs(c * d - Math.round(c * d)) < 1e-9) return `${Math.round(c * d)}/${d}`;
  return String(cleanFloat(c));
};
const termTeX = (t, k = 1) => `${Math.abs(t.coef * k) === 1 ? '' : frac(Math.abs(t.coef * k))}${t.formula}${t.phase ? `(${t.phase})` : ''}`;
export function thermoTeX(terms, k = 1) {
  const L = terms.filter(t => (t.side === 'L') === (k > 0)), R = terms.filter(t => (t.side === 'R') === (k > 0));
  return `\\ce{${L.map(t => termTeX(t, k)).join(' + ')} -> ${R.map(t => termTeX(t, k)).join(' + ')}}`;
}
// 物質ごとの係数（生成物 +、反応物 −）
const vec = (terms) => { const v = {}; for (const t of terms) v[t.key] = (v[t.key] || 0) + (t.side === 'R' ? 1 : -1) * t.coef; return v; };

// 反応量と熱量：ΔH（式どおり 1 組あたり）と、ある物質の物質量 n から、出入りする熱 q = ΔH × n/ν
export function heatForAmount(dH, nu, n) { return dH * n / nu; }

// =====================================================================================
// heat：Q = mcΔT
// =====================================================================================
const HMODE = { q: '熱量 Q を求める', dT: '温度の変化（後の温度）を求める', mix: '熱の収支（混ぜた後の温度）', rxn: '反応エンタルピーの測定（溶解熱・中和熱など）' };
const CMODE = { c: '比熱 c（1 g あたり）', C: '熱容量 C（物体全体）', Cm: 'モル比熱（1 mol あたり）' };
const heat = {
  id: 'heat', theme: 'heat', name: '熱量の計算（Q = mcΔT）',
  goal: '比熱・質量・温度変化から熱量を、熱の収支から温度を、測定から反応エンタルピーを求める',
  defaults: { mode: 'rxn', cmode: 'c', m: '50', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', t1: '20.0', 't1@u': 'C', t2: '26.6', 't2@u': 'C', formula: 'NaOH', n: '2.0', 'n@u': 'g' },
  inputs(v) {
    const m = v.mode in HMODE ? v.mode : 'q';
    const out = [{ key: 'mode', type: 'select', label: '何を求める？', options: Object.entries(HMODE) }];
    const cfield = () => {
      const cm = v.cmode in CMODE ? v.cmode : 'c';
      const L = [{ key: 'cmode', type: 'select', label: '熱の受け取りやすさの与え方', options: Object.entries(CMODE) }];
      if (cm === 'C') L.push({ key: 'C', type: 'qty', label: '熱容量 C', units: ['J/K', 'kJ/K'] });
      else if (cm === 'Cm') L.push({ key: 'n', type: 'qty', label: '物質量 n', units: ['mol', 'mmol'] }, { key: 'Cm', type: 'qty', label: 'モル比熱', units: ['J/(mol·K)'] });
      else L.push({ key: 'm', type: 'qty', label: '質量 m', units: ['g', 'kg'] }, { key: 'c', type: 'qty', label: '比熱 c', units: ['J/(g·K)', 'J/(kg·K)'], help: '水は 4.2 J/(g·K)（4.18 とする問題もある）' });
      return L;
    };
    // 温度の与え方：前後の温度か、温度変化 ΔT か（問題文が「6.7 K 上がった」のように温度差で与えるとき）
    const tfield = (l1, l2) => [{ key: 'tmode', type: 'select', label: '温度の与え方', options: [['tt', '前後の温度'], ['dT', '温度変化 ΔT']] },
      ...(v.tmode === 'dT' ? [{ key: 'dT', type: 'qty', label: '温度変化 ΔT（上がれば正、下がれば負）', units: ['dK'] }] : [{ key: 't1', type: 'qty', label: l1, units: T_UNITS }, { key: 't2', type: 'qty', label: l2, units: T_UNITS }])];
    if (m === 'q') return [...out, ...cfield(), ...tfield('はじめの温度', 'あとの温度')];
    if (m === 'dT') return [...out, ...cfield(), { key: 'Q', type: 'qty', label: '受け取った熱量（放出なら負）', units: ['J', 'kJ'] }, { key: 't1', type: 'qty', label: 'はじめの温度', units: T_UNITS }];
    if (m === 'mix') return [...out,
      { key: 'm1', type: 'qty', label: '物体 1 の質量', units: ['g', 'kg'] }, { key: 'c1', type: 'qty', label: '物体 1 の比熱', units: ['J/(g·K)'] }, { key: 't1', type: 'qty', label: '物体 1 の温度', units: T_UNITS },
      { key: 'm2', type: 'qty', label: '物体 2 の質量', units: ['g', 'kg'] }, { key: 'c2', type: 'qty', label: '物体 2 の比熱', units: ['J/(g·K)'] }, { key: 't2', type: 'qty', label: '物体 2 の温度', units: T_UNITS }];
    return [...out,
      { key: 'm', type: 'qty', label: '溶液（水）の質量', units: ['g', 'kg'], help: '溶液の質量で計算するか、水だけの質量で近似するかは問題文に従う' },
      { key: 'c', type: 'qty', label: '溶液の比熱', units: ['J/(g·K)'] },
      ...tfield('反応前の温度', '反応後の温度（最高・最低）'),
      { key: 'formula', type: 'formula', label: '反応した物質（化学式）', optional: true },
      { key: 'n', type: 'qty', label: '反応した量', units: ['mol', 'g', 'mmol'] }];
  },
  compute(v, ctx) {
    const mode = v.mode in HMODE ? v.mode : 'q';
    const steps = [], given = [], warnings = [];
    const T = (key, label) => q(v, key, { label, dim: 'temp', unit: 'C' });
    const cCheck = (c) => {
      if (c.value > 20) warnings.push(`比熱 ${fmt(c.value, 3)} J/(g·K) は大きすぎます（ふつうの物質は 0.1〜4.2 程度）。単位（J/(g·K) と J/(kg·K)）を確かめてください。`);
      if (c.value < 0.05) warnings.push(`比熱 ${fmt(c.value, 3)} J/(g·K) は小さすぎます。J/(kg·K) の値を J/(g·K) として入れていないか確かめてください。`);
    };
    // 熱の受け取りやすさ（mc・C・nCm）→ 熱容量 J/K
    const capacity = () => {
      const cm = v.cmode in CMODE ? v.cmode : 'c';
      if (cm === 'C') { const C = q(v, 'C', { label: '熱容量', dim: 'heatCap', unit: 'J/K' }); if (C.error) return C; given.push({ label: '熱容量', tex: qTeX(C.raw, C.rawSig, C.unit) }); return { cap: C.value, tex: `${fmtMid(C.value, C.sig)}`, form: 'C\\Delta T', parts: [C], name: 'C' }; }
      if (cm === 'Cm') {
        const n = q(v, 'n', { label: '物質量', dim: 'amount', unit: 'mol' }); if (n.error) return n;
        const Cm = q(v, 'Cm', { label: 'モル比熱', dim: 'molarHeat', unit: 'J/(mol·K)' }); if (Cm.error) return Cm;
        given.push({ label: '物質量', tex: qTeX(n.raw, n.rawSig, n.unit) }, { label: 'モル比熱', tex: qTeX(Cm.raw, Cm.rawSig, Cm.unit) });
        return { cap: n.value * Cm.value, tex: `${fmtMid(n.value, n.sig)}\\times${fmtMid(Cm.value, Cm.sig)}`, form: 'nC_{\\mathrm m}\\Delta T', parts: [n, Cm], name: 'nC_m' };
      }
      const m = q(v, 'm', { label: '質量', dim: 'mass', unit: 'g' }); if (m.error) return m;
      const c = q(v, 'c', { label: '比熱', dim: 'specHeat', unit: 'J/(g·K)' }); if (c.error) return c;
      cCheck(c);
      given.push({ label: '質量', tex: qTeX(m.raw, m.rawSig, m.unit) }, { label: '比熱', tex: qTeX(c.raw, c.rawSig, c.unit) });
      if (m.unit !== 'g') steps.push({ tex: `m=${fmt(m.raw, m.rawSig)}\\,\\mathrm{kg}=${fmtMid(m.value, m.sig)}\\ \\mathrm g`, note: '比熱が J/(g·K) なので質量は g', conv: true });
      if (c.unit !== 'J/(g·K)') steps.push({ tex: `c=${fmt(c.raw, c.rawSig)}\\,\\mathrm{J/(kg\\cdot K)}=${fmtMid(c.value, c.sig)}\\ \\mathrm{J/(g\\cdot K)}`, conv: true });
      return { cap: m.value * c.value, tex: `${fmtMid(m.value, m.sig)}\\times${fmtMid(c.value, c.sig)}`, form: 'mc\\Delta T', parts: [m, c], name: 'mc' };
    };
    const dTstep = (A, B) => {
      const d = B.value - A.value;
      const sd = d === 0 ? 1 : sigAfterAdd(d, [A.unit === 'C' ? A.dp : A.dp, B.dp]) || 2;
      steps.push({ tex: `\\Delta T=${fmt(B.raw, B.rawSig)}-${fmt(A.raw, A.rawSig)}${A.unit !== B.unit ? '\\ (\\text{K にそろえて})' : ''}=${fmt(d, sd)}\\ \\mathrm K`, note: '温度差は ℃ でも K でも同じ数値。引き算なので、有効数字は位で決まる（20.0 → 26.6 なら 6.6 で 2 桁）', ask: { key: 'dT', label: '温度差 ΔT', value: d, unit: 'K' } });
      return { d, sd };
    };
    // 温度変化：前後の温度から引き算するか、ΔT を直接読む。{ d, sd, A, B }（ΔT を直接読んだときは A・B は null）
    const getDT = (l1, l2) => {
      if (v.tmode === 'dT') {
        const D = q(v, 'dT', { label: '温度変化 ΔT', dim: 'tempDiff', unit: 'dK', positive: false }); if (D.error) return D;
        if (D.value === 0) return { error: '温度変化が 0 では、熱の出入りを測れません' };
        given.push({ label: '温度変化', tex: `\\Delta T=${pm(D.raw, D.rawSig)}\\ \\mathrm K` });
        return { d: D.value, sd: D.sig, A: null, B: null };
      }
      const A = T('t1', l1); if (A.error) return A;
      const B = T('t2', l2); if (B.error) return B;
      given.push({ label: l1, tex: qTeX(A.raw, A.rawSig, A.unit) }, { label: l2, tex: qTeX(B.raw, B.rawSig, B.unit) });
      return { ...dTstep(A, B), A, B };
    };
    const law = { name: '熱量', tex: 'Q=mc\\Delta T' };
    const conds = ['比熱は温度によらず一定とみなす。容器・温度計・空気への熱の出入りは無視する（断熱）。', '$Q>0$ は受け取った熱（温度が上がる）、$Q<0$ は放出した熱。', '比熱 c は 1 g あたり、熱容量 C は物体全体（$C=mc$）、モル比熱は 1 mol あたり。どれを与えられたかで式が変わる。'];
    if (mode === 'q' || mode === 'dT') {
      const K = capacity(); if (K.error) return fail(K.error);
      if (mode === 'q') {
        const G = getDT('はじめの温度', 'あとの温度'); if (G.error) return fail(G.error);
        const { d, sd, A, B } = G;
        const sig = Math.min(sigFor(ctx, K.parts), Math.max(1, sd));
        const Q = K.cap * d;
        steps.push({ tex: `Q=${K.form.replace('\\Delta T', '')}\\,\\Delta T=${K.tex}\\times${fmtMid(d, sd)}=${fmtMid(Q, sig)}\\ \\mathrm J`, ask: { key: 'Q', label: '熱量 Q（J）', value: Q, unit: 'J', alts: B ? [{ value: K.cap * B.raw, why: '温度差ではなく、あとの温度を使った' }, { value: K.cap * (B.value + A.value - 2 * 273), why: '温度を引かずに足した' }] : [], signHint: '符号が逆です（温度が上がれば Q は正＝熱を受け取った）' } });
        return report({ given, target: '熱量 Q', laws: [law], conditions: conds, setup: [{ tex: `Q=${K.form}` }],
          why: '温度を 1 K 上げるのに必要な熱が熱容量。比熱はその 1 g あたりの値なので、熱容量は $mc$。温度変化に比例して熱が必要になる。',
          steps, units: '$\\mathrm g\\times\\mathrm{J/(g\\cdot K)}\\times\\mathrm K=\\mathrm J$。kJ にするには 1000 で割る。',
          result: [{ label: '熱量', tex: `${pm(Q, sig)}\\ \\mathrm J = ${pm(kJ(Q), sig)}\\ \\mathrm{kJ}`, value: Q, unit: 'J', sig }, { label: '向き', tex: `\\text{${Q >= 0 ? '受け取った（温度が上がった）' : '放出した（温度が下がった）'}}`, value: null }],
          notes: [`答えの桁は、温度差（${fmt(d, sd)} K、${sd} 桁）で決まることが多い。測定の温度は小数第 1 位まで読もう。`],
          warnings: [...warnings, ...[ambiguousNote(K.parts, ctx)].filter(Boolean)] });
      }
      const A = T('t1', 'はじめの温度'); if (A.error) return fail(A.error);
      given.push({ label: 'はじめの温度', tex: qTeX(A.raw, A.rawSig, A.unit) });
      const Qv = q(v, 'Q', { label: '熱量', dim: 'energy', unit: 'J', positive: false }); if (Qv.error) return fail(Qv.error);
      given.push({ label: '熱量', tex: qTeX(Qv.raw, Qv.rawSig, Qv.unit) });
      if (Qv.unit !== 'J') steps.push({ tex: `Q=${fmt(Qv.raw, Qv.rawSig)}\\,\\mathrm{kJ}=${fmtMid(Qv.value, Qv.sig)}\\ \\mathrm J`, conv: true });
      const sig = sigFor(ctx, [...K.parts, Qv]);
      const d = Qv.value / K.cap, t2 = A.value + d;
      if (t2 <= 0) return fail('計算した温度が 0 K 以下になります。熱量の大きさや符号を確かめてください');
      steps.push({ tex: `\\Delta T=\\dfrac{Q}{${K.name === 'C' ? 'C' : K.name === 'mc' ? 'mc' : 'nC_{\\mathrm m}'}}=\\dfrac{${fmtMid(Qv.value, sig)}}{${K.tex}}=${fmtMid(d, sig)}\\ \\mathrm K`, ask: { key: 'dT', label: '温度差 ΔT', value: d, unit: 'K' } });
      const sd2 = sigAfterAdd(t2, [A.dp, Math.floor(Math.log10(Math.abs(d) || 1)) - sig + 1]) || sig;
      steps.push({ tex: `t=${fmt(A.unit === 'C' ? A.raw : A.value, A.rawSig)}+(${fmtMid(d, sig)})=${fmt(A.unit === 'C' ? t2 - 273 : t2, sd2)}\\ ${A.unit === 'C' ? '{}^\\circ\\mathrm C' : '\\mathrm K'}` });
      if (t2 - 273 > 100 && K.name === 'mc') warnings.push('水なら 100 ℃ で沸騰し始め、それ以上は温度が上がらずに蒸発に熱が使われます（状態変化を含むときは Q = mcΔT だけでは計算できない）。');
      return report({ given, target: 'あとの温度', laws: [law], conditions: conds, setup: [{ tex: `\\Delta T=\\dfrac{Q}{${K.name === 'C' ? 'C' : K.name === 'mc' ? 'mc' : 'nC_{\\mathrm m}'}}` }],
        why: '$Q=mc\\Delta T$ を $\\Delta T$ について解く。熱を受け取れば温度が上がり、放出すれば下がる。',
        steps, units: '熱量は J にそろえる（kJ なら ×1000）。', result: [{ label: 'あとの温度', tex: `${fmt(A.unit === 'C' ? t2 - 273 : t2, sd2)}\\ ${A.unit === 'C' ? '{}^\\circ\\mathrm C' : '\\mathrm K'}`, value: t2, unit: 'K', sig: sd2 }],
        notes: ['状態変化（融解・蒸発）が途中で起こるときは、その熱（融解熱・蒸発熱）を別に足す。'], warnings });
    }
    if (mode === 'mix') {
      const p = ['1', '2'].map(k => ({ m: q(v, `m${k}`, { label: `物体 ${k} の質量`, dim: 'mass', unit: 'g' }), c: q(v, `c${k}`, { label: `物体 ${k} の比熱`, dim: 'specHeat', unit: 'J/(g·K)' }), t: T(`t${k}`, `物体 ${k} の温度`) }));
      for (const x of p) for (const y of [x.m, x.c, x.t]) if (y.error) return fail(y.error);
      p.forEach((x, i) => { cCheck(x.c); given.push({ label: `物体 ${i + 1}`, tex: `${qTeX(x.m.raw, x.m.rawSig, x.m.unit)},\\ ${qTeX(x.c.raw, x.c.rawSig, x.c.unit)},\\ ${qTeX(x.t.raw, x.t.rawSig, x.t.unit)}` }); });
      const [a, b] = p.map(x => x.m.value * x.c.value);
      const Tf = (a * p[0].t.value + b * p[1].t.value) / (a + b);
      const sig = sigFor(ctx, p.flatMap(x => [x.m, x.c]));
      steps.push({ tex: `${fmtMid(p[0].m.value, sig)}\\times${fmtMid(p[0].c.value, sig)}\\times(t-${fmt(p[0].t.raw, p[0].t.rawSig)})+${fmtMid(p[1].m.value, sig)}\\times${fmtMid(p[1].c.value, sig)}\\times(t-${fmt(p[1].t.raw, p[1].t.rawSig)})=0`, note: '高温の物体が失った熱 = 低温の物体が得た熱（受け取った熱の和が 0）' });
      const tout = p[0].t.unit === 'C' ? Tf - 273 : Tf;
      const sd = sigAfterAdd(tout, [p[0].t.dp, p[1].t.dp]) || sig;
      steps.push({ tex: `t=\\dfrac{${fmtMid(a, sig)}\\times${fmt(p[0].t.raw, p[0].t.rawSig)}+${fmtMid(b, sig)}\\times${fmt(p[1].t.raw, p[1].t.rawSig)}}{${fmtMid(a, sig)}+${fmtMid(b, sig)}}=${fmt(tout, Math.min(sd, sig + 1))}\\ ${p[0].t.unit === 'C' ? '{}^\\circ\\mathrm C' : '\\mathrm K'}`, note: '熱容量（mc）で重みをつけた平均の温度', ask: { key: 't', label: `混ぜた後の温度（${p[0].t.unit === 'C' ? '℃' : 'K'}）`, value: tout, unit: p[0].t.unit, alts: [{ value: (p[0].t.raw + p[1].t.raw) / 2, why: '質量・比熱の違いを考えず、温度の平均をとった' }] } });
      const Q1 = a * (Tf - p[0].t.value);
      return report({ given, target: '混ぜた後の温度', laws: [law, { name: '熱量の保存（熱の収支）', tex: 'Q_1+Q_2=0' }],
        conditions: [...conds, '混ぜた物体どうしの間でだけ熱が移り、外とは熱をやりとりしない。状態変化・反応は起こらない。'],
        setup: [{ tex: 'm_1c_1(t-t_1)+m_2c_2(t-t_2)=0' }],
        why: 'エネルギーは保存されるので、高温側が放出した熱はすべて低温側が受け取る。受け取った熱（符号つき）の和が 0。',
        steps, units: '両辺とも J（g × J/(g·K) × K）。温度は ℃ のままでも差だけが効くので同じ答えになる。',
        result: [{ label: '混ぜた後の温度', tex: `${fmt(tout, Math.min(sd, sig + 1))}\\ ${p[0].t.unit === 'C' ? '{}^\\circ\\mathrm C' : '\\mathrm K'}`, value: tout, unit: p[0].t.unit, sig }, { label: '物体 1 が受け取った熱', tex: `${pm(Q1, sig)}\\ \\mathrm J`, value: Q1, unit: 'J', sig }],
        notes: ['混ぜた後の温度は、必ず 2 つの温度のあいだに入る（入らなければ符号のミス）。'], warnings,
        chart: { type: 'line', x: { label: '物体 2 の質量', unit: 'g', min: 0 }, y: { label: '混ぜた後の温度', unit: p[0].t.unit === 'C' ? '℃' : 'K' },
          series: [{ name: '物体 2 の量を変えたとき', pts: Array.from({ length: 21 }, (_, k) => { const m2 = p[1].m.value * 2 * k / 20; const b2 = m2 * p[1].c.value; const T2 = (a * p[0].t.value + b2 * p[1].t.value) / (a + b2); return [m2, p[0].t.unit === 'C' ? T2 - 273 : T2]; }) }],
          marks: [{ x: p[1].m.value, y: tout, label: '今の条件' }] } });
    }
    // rxn：反応エンタルピーの測定
    const m = q(v, 'm', { label: '溶液の質量', dim: 'mass', unit: 'g' }); if (m.error) return fail(m.error);
    const c = q(v, 'c', { label: '比熱', dim: 'specHeat', unit: 'J/(g·K)' }); if (c.error) return fail(c.error);
    cCheck(c);
    const N = q(v, 'n', { label: '反応した量', dims: ['amount', 'mass'], unit: 'mol' }); if (N.error) return fail(N.error);
    let nv = N.value, M = null;
    if (N.dim === 'mass') { if (blank(v, 'formula')) return fail('反応した量を質量で入れたときは、化学式も入れてください'); M = molar(v.formula, ctx); if (M.error) return fail(M.error); nv = N.value / M.M; }
    given.push({ label: '溶液', tex: `${qTeX(m.raw, m.rawSig, m.unit)},\\ ${qTeX(c.raw, c.rawSig, c.unit)}` }, { label: '反応した量', tex: `${blank(v, 'formula') ? '' : ceTeX(v.formula) + '\\ '}${qTeX(N.raw, N.rawSig, N.unit)}` });
    const G = getDT('反応前の温度', '反応後の温度'); if (G.error) return fail(G.error);
    const { d, sd } = G;
    const sig = Math.min(sigFor(ctx, [m, c, N]), Math.max(1, sd));
    const qs = m.value * c.value * d;
    steps.push({ tex: `q_{\\text{溶液}}=mc\\Delta T=${fmtMid(m.value, sig)}\\times${fmtMid(c.value, sig)}\\times${fmtMid(d, sd)}=${fmtMid(qs, sig)}\\ \\mathrm J`, note: '溶液（まわり）が受け取った熱', ask: { key: 'q', label: '溶液が受け取った熱（J）', value: qs, unit: 'J' } });
    if (M) steps.push({ tex: `n=\\dfrac{${fmtMid(N.value, sig)}}{${cleanFloat(M.M)}}=${fmtMid(nv, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: '反応した物質量', value: nv, unit: 'mol', alts: [{ value: N.value, why: '質量（g）をそのまま物質量として使った' }] } });
    const dH = -kJ(qs) / nv;
    steps.push({ tex: `\\Delta H=-\\dfrac{q_{\\text{溶液}}}{n}=-\\dfrac{${fmtMid(kJ(qs), sig)}\\ \\mathrm{kJ}}{${fmtMid(nv, sig)}\\ \\mathrm{mol}}=${pm(dH, sig)}\\ \\mathrm{kJ/mol}`, note: '反応（系）が放出した熱 = 溶液（外界）が受け取った熱。だから ΔH は q の符号を逆にしたもの',
      ask: { key: 'dH', label: '反応エンタルピー ΔH（kJ/mol）', value: dH, unit: 'kJ/mol', signHint: '符号が逆です（考えられる原因：溶液の温度が上がった＝反応が熱を放出した＝ΔH は負）', alts: [{ value: -qs / nv, why: 'J を kJ に直していない' }, ...(M ? [{ value: -kJ(qs) / N.value, why: '質量を物質量として割った' }] : [])] } });
    return report({ given, target: '1 mol あたりの反応エンタルピー ΔH', laws: [law, { name: '反応エンタルピー（定圧で出入りする熱）', tex: '\\Delta H=-\\dfrac{q_{\\text{外界}}}{n}' }],
      conditions: [...conds, '反応で出入りした熱はすべて溶液の温度変化に使われたとする（容器の熱容量・放熱は無視。実験では放熱を補正するため、グラフを外挿して最高温度を求める）。', '溶液の比熱は水と同じとみなすことが多い。'],
      setup: [{ tex: 'q=mc\\Delta T,\\quad \\Delta H=-\\dfrac{q}{n}' }],
      why: '定圧で反応させたとき、系（反応する物質）が失ったエンタルピーは、熱として外界（溶液）に渡る。外界が受け取った熱 $q$ を測れば、$\\Delta H=-q/n$ がわかる。',
      steps, units: 'J → kJ（÷1000）、mol で割って kJ/mol。',
      result: [{ label: '反応エンタルピー', tex: `\\Delta H=${pm(dH, sig)}\\ \\mathrm{kJ/mol}`, value: dH, unit: 'kJ/mol', sig }, { label: '判定', tex: `\\text{${signWord(dH)}反応（温度が${d > 0 ? '上がった' : '下がった'}）}`, value: null }],
      notes: ['発熱反応では溶液の温度が上がり、ΔH < 0。旧来の書き方の「反応熱 Q（発熱を正）」では Q = −ΔH。', `温度差 ${fmt(d, sd)} K が ${sd} 桁なので、答えも ${sig} 桁。`],
      warnings: [...warnings, ...[ambiguousNote([m, N], ctx)].filter(Boolean)] });
  },
  practice: {
    levels: [0, 1, 2, 3],
    gen(level, R) {
      if (level === 0) { const m = R.pick(['100', '200', '50.0']), t2 = R.pick(['30.0', '35.0', '45.0']); return { vals: { mode: 'q', cmode: 'c', m, 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', t1: '20.0', 't1@u': 'C', t2, 't2@u': 'C' }, prompt: `水 ${m} g（比熱 4.2 J/(g·K)）を 20.0 ℃ から ${t2} ℃ にするのに必要な熱量は何 J か。`, asks: ['dT', 'Q'] }; }
      if (level === 1) { const C = R.pick(['500', '800', '1200']); return { vals: { mode: 'q', cmode: 'C', C, 'C@u': 'J/K', t1: '25.0', 't1@u': 'C', t2: R.pick(['18.0', '20.0']), 't2@u': 'C' }, prompt: `熱容量 ${C} J/K の金属を冷やしたときの熱量を求めよ（放出なら負）。比熱ではなく熱容量で与えられていることに注意。`, asks: ['dT', 'Q'] }; }
      if (level === 2) { const [m1, t1, m2, t2] = R.pick([['100', '80.0', '100', '20.0'], ['50', '90.0', '150', '10.0'], ['200', '60.0', '100', '30.0']]); return { vals: { mode: 'mix', m1, 'm1@u': 'g', c1: '4.2', 'c1@u': 'J/(g·K)', t1, 't1@u': 'C', m2, 'm2@u': 'g', c2: '4.2', 'c2@u': 'J/(g·K)', t2, 't2@u': 'C' }, prompt: `${t1} ℃ の水 ${m1} g と ${t2} ℃ の水 ${m2} g を混ぜた。混ぜた後の温度は何 ℃ か（外との熱の出入りはない）。`, asks: ['t'] }; }
      const [f, g, dt] = R.pick([['NaOH', '2.0', '10.0'], ['NaOH', '4.0', '20.0'], ['NH4NO3', '8.0', '-6.0']]);
      const t2 = String((20.0 + Number(dt)).toFixed(1));
      return { vals: { mode: 'rxn', m: '50', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', t1: '20.0', 't1@u': 'C', t2, 't2@u': 'C', formula: f, n: g, 'n@u': 'g' }, prompt: `水 48 g に ${f} ${g} g を溶かすと、溶液（50 g、比熱 4.2 J/(g·K)）の温度が 20.0 ℃ から ${t2} ℃ になった。${f} の溶解エンタルピー（kJ/mol）を求めよ。符号に注意。`, asks: ['dT', 'q', 'n', 'dH'] };
    },
  },
};

// =====================================================================================
// rxnheat：反応エンタルピーと反応量
// =====================================================================================
const TRANS = { none: 'そのまま', reverse: '逆向きにする', scale: '係数を k 倍する', both: '逆向きにして k 倍' };
const rxnheat = {
  id: 'rxnheat', theme: 'thermo-eq', name: '反応エンタルピーと反応量',
  goal: '熱化学反応式の向き・係数を変えたときの ΔH と、反応した量に応じた熱量を求める',
  defaults: { eq: 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', dH: '-891', 'dH@u': 'kJ', trans: 'none', k: '2', sp: '0', amt: '4.0', 'amt@u': 'g' },
  inputs(v) {
    const r = parseThermo(v.eq || '');
    const out = [{ key: 'eq', type: 'equation', label: '熱化学反応式（状態を書く：H2O(l) など）', help: '例：CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)' },
      { key: 'dH', type: 'qty', label: 'この式の ΔH（発熱なら負）', units: ['kJ', 'kJ/mol'], help: 'kJ/mol（燃焼エンタルピー・生成エンタルピーなど）は、下で選ぶ「量のわかっている物質」1 mol あたりの値として読む' },
      { key: 'trans', type: 'select', label: '式の変え方', options: Object.entries(TRANS) }];
    if (v.trans === 'scale' || v.trans === 'both') out.push({ key: 'k', type: 'number', label: 'k（何倍にするか。1/2 も可）' });
    if (r.ok) out.push({ key: 'sp', type: 'select', label: '量のわかっている物質', options: r.terms.map((t, i) => [String(i), `${t.formula}${t.phase ? `(${t.phase})` : ''}`]) }, { key: 'amt', type: 'qty', label: 'その物質の量（空欄なら式の変形だけ）', units: ['mol', 'g', 'L', 'mmol'], optional: true });
    return out;
  },
  compute(v, ctx) {
    const r = parseThermo(v.eq || ''); if (!r.ok) return fail(`熱化学反応式：${r.error}`);
    const du = v['dH@u'] === 'kJ/mol' ? 'kJ/mol' : 'kJ';
    const D = readQty(v.dH, du, { label: 'ΔH', dim: du === 'kJ' ? 'energy' : 'molarEnergy', positive: false }); if (D.error) return fail(D.error);
    if (D.raw === 0) return fail('ΔH が 0 では計算する意味がありません');
    const steps = [];
    // kJ/mol は「選んだ物質 1 mol あたり」（燃焼エンタルピー・生成エンタルピーと同じ読み方）。式 1 組あたりに直す：係数をかける
    let dH = D.raw;
    const ref = r.terms[Number(v.sp ?? 0)] || r.terms[0];
    if (du === 'kJ/mol') {
      dH = D.raw * ref.coef;
      if (ref.coef !== 1) steps.push({ tex: `\\Delta H=${pm(D.raw, D.rawSig)}\\ \\mathrm{kJ/mol}\\times${frac(ref.coef)}\\ \\mathrm{mol}=${pm(dH, D.rawSig)}\\ \\mathrm{kJ}`, note: `与えた値は ${ref.formula} 1 mol あたり。式には ${ref.formula} が ${frac(ref.coef)} mol あるので、式 1 組あたりは係数倍`, conv: true });
    }
    const given = [{ label: '熱化学反応式', tex: `${thermoTeX(r.terms)}\\quad \\Delta H=${pm(D.raw, D.rawSig)}\\ ${du === 'kJ' ? '\\mathrm{kJ}' : `\\mathrm{kJ/mol}\\ (\\ce{${ref.formula}}\\ 1\\,\\mathrm{mol}\\ \\text{あたり})`}` }];
    const trans = v.trans in TRANS ? v.trans : 'none';
    let k = 1;
    if (trans === 'scale' || trans === 'both') { const kk = String(v.k ?? '').includes('/') ? String(v.k).split('/').map(Number).reduce((a, b) => a / b) : parseNum(v.k).value; if (!(kk > 0) || !Number.isFinite(kk)) return fail('k は正の数で入れてください（逆向きは「逆向きにする」で選ぶ）'); k = kk; }
    const s = trans === 'reverse' || trans === 'both' ? -1 : 1;
    const dH2 = dH * k * s;
    const sig = sigFor(ctx, [D]);
    if (trans !== 'none') {
      steps.push({ tex: `${thermoTeX(r.terms, s * k)}\\quad \\Delta H'=${s < 0 ? '-' : ''}${k !== 1 ? `${frac(k)}\\times` : ''}(${pm(dH, D.rawSig)})=${pm(dH2, sig)}\\ \\mathrm{kJ}`,
        note: `${s < 0 ? '逆向きにすると ΔH の符号が変わる（発熱 ⇄ 吸熱）。' : ''}${k !== 1 ? `係数を ${frac(k)} 倍すると、ΔH も ${frac(k)} 倍（ΔH は反応の量に比例する示量性の量）。` : ''}`,
        ask: { key: 'dH2', label: '変えた式の ΔH（kJ）', value: dH2, unit: 'kJ', signHint: '符号が逆です（考えられる原因：逆向きにしたのに符号を変えていない、または変える必要がないのに変えた）', alts: [{ value: dH * s, why: '係数を変えたのに ΔH を変えていない' }, { value: dH * k, why: '逆向きにしたのに符号を変えていない' }] } });
    }
    const result = [{ label: '式の ΔH', tex: `${pm(dH2, sig)}\\ \\mathrm{kJ}\\ (${signWord(dH2)})`, value: dH2, unit: 'kJ', sig }];
    let target = trans === 'none' ? '反応した量に応じた熱量' : '変えた式の ΔH';
    if (!blank(v, 'amt')) {
      const i = Number(v.sp ?? 0), t = r.terms[i];
      if (!t) return fail('量のわかっている物質を選んでください');
      const A = q(v, 'amt', { label: `${t.formula} の量`, dims: ['amount', 'mass', 'volume'], unit: 'mol' }); if (A.error) return fail(A.error);
      given.push({ label: `${t.formula} の量`, tex: qTeX(A.raw, A.rawSig, A.unit) });
      let n = A.value;
      // v0.5.4（H1）：体積は標準状態の気体の体積としてだけ換算する。(aq)・(l)・(s) の物質や、状態を書いていない HCl・NH3 などは換算しない
      if (A.dim === 'volume') {
        if (t.phase && t.phase !== 'g') return fail(`${t.formula}(${t.phase}) の体積は、気体の体積として 22.4 L/mol で換算できません。水溶液なら、モル濃度 × 体積で物質量（mol）に直して入れてください`);
        if (!t.phase && AQ_GAS_TH.has(t.formula)) return fail(`${t.formula} の状態が書かれていないので、体積が気体の体積か水溶液の体積か決められません。気体なら反応式に (g) をつけ、水溶液ならモル濃度 × 体積で物質量（mol）に直して入れてください`);
      }
      if (A.dim !== 'amount') {
        const M = molar(t.formula, ctx); if (M.error) return fail(M.error);
        const c = toMol(A, M.M, t.formula); n = c.n;
        steps.push({ tex: `n_{\\ce{${t.formula}}}=${c.tex}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: `${t.formula} の物質量`, value: n, unit: 'mol', alts: [{ value: A.value, why: 'g（または L）をそのまま物質量として使った' }] } });
        if (A.dim === 'volume' && !isGas(t.formula)) return fail(`${t.formula} は標準状態で気体ではないので、体積から物質量は求められません`);
      }
      const sig2 = sigFor(ctx, [D, A]);
      const qv = heatForAmount(dH, t.coef, n);
      steps.push({ tex: `\\Delta H_{\\text{実際}}=${pm(dH, D.rawSig)}\\ \\mathrm{kJ}\\times\\dfrac{${fmtMid(n, sig2)}\\ \\mathrm{mol}}{${frac(t.coef)}\\ \\mathrm{mol}}=${pm(qv, sig2)}\\ \\mathrm{kJ}`, note: `もとの式は ${t.formula} ${frac(t.coef)} mol あたり。熱量は反応した量に比例する`,
        ask: { key: 'q', label: '反応した量でのエンタルピー変化（kJ）', value: qv, unit: 'kJ', signHint: '符号が逆です（発熱なら負：ΔH の符号は式と同じ）', alts: [{ value: dH * n, why: `係数 ${frac(t.coef)} で割り忘れた（式は ${frac(t.coef)} mol あたり）` }, { value: dH * n * t.coef, why: '係数で割るところをかけた' }] } });
      result.push({ label: `${t.formula} ${fmt(A.raw, A.rawSig)} ${unitLabel(A.unit)} 反応したとき`, tex: `\\Delta H=${pm(qv, sig2)}\\ \\mathrm{kJ}\\ \\to\\ ${fmt(Math.abs(qv), sig2)}\\ \\mathrm{kJ}\\ \\text{の熱を${qv < 0 ? '放出' : '吸収'}}`, value: qv, unit: 'kJ', sig: sig2 });
      target = trans === 'none' ? `${t.formula} が反応したときに出入りする熱` : target + 'と、反応した量に応じた熱量';
    }
    return report({ given, target,
      laws: [{ name: '熱化学反応式', tex: '\\text{反応式}\\quad \\Delta H=\\cdots\\ \\mathrm{kJ}' }, { name: '熱量と反応量の比例', tex: 'q=\\Delta H\\times\\dfrac{n}{\\nu}' }],
      conditions: ['ΔH は、書いた反応式の係数どおり（物質量 mol 単位）反応したときのエンタルピー変化。定圧で、反応の前後を同じ温度（ふつう 25 ℃）で比べる。', '物質の状態（g・l・s）が違うと ΔH も違う（H₂O(g) と H₂O(l) の差は蒸発エンタルピー 44 kJ/mol）。'],
      setup: [{ tex: '\\text{逆向き：}\\Delta H\\to-\\Delta H,\\quad k\\ \\text{倍：}\\Delta H\\to k\\Delta H' }],
      why: 'エンタルピーは状態で決まる量（状態量）なので、逆向きの変化ではエンタルピー変化の符号が反対になる。また、反応する量が k 倍になれば、出入りするエネルギーも k 倍になる。',
      steps, units: 'ΔH は「式 1 組あたり」の kJ。1 mol あたり（kJ/mol）と言うときは、どの物質 1 mol あたりかを確かめる。',
      result, notes: ['発熱反応（ΔH < 0）では、生成物のエンタルピーが反応物より小さい。', '旧来の書き方「…＝…＋891 kJ」（反応熱 Q、発熱が正）は ΔH = −891 kJ と同じ意味。'], warnings: [],
      chart: { type: 'energy', levels: [{ name: '反応物', h: 0 }, { name: '生成物', h: dH2 }], unit: 'kJ', dH: dH2 } });
  },
  practice: {
    levels: [1, 2, 3, 4],
    gen(level, R) {
      const set = [['CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', '-891', 0, 16], ['2H2(g) + O2(g) -> 2H2O(l)', '-572', 0, 2], ['C(s) + O2(g) -> CO2(g)', '-394', 0, 12], ['N2(g) + 3H2(g) -> 2NH3(g)', '-92', 2, 17], ['C3H8(g) + 5O2(g) -> 3CO2(g) + 4H2O(l)', '-2219', 0, 44]];
      const [eq, dH, sp, M] = R.pick(set);
      const r = parseThermo(eq), t = r.terms[sp];
      if (level === 1) return { vals: { eq, dH, 'dH@u': 'kJ', trans: 'reverse', k: '1', sp: String(sp), amt: '' }, prompt: `${eq.replace('->', '→')}　ΔH = ${dH} kJ。この式を逆向きにした式の ΔH は？`, asks: ['dH2'] };
      if (level === 2) { const k = R.pick(['2', '1/2', '3']); return { vals: { eq, dH, 'dH@u': 'kJ', trans: R.pick(['scale', 'both']), k, sp: String(sp), amt: '' }, prompt: '', asks: ['dH2'], auto: true }; }
      const g = strSigN(R.pick([0.5, 0.25, 2.0, 0.1]) * t.coef * M);
      if (level === 3) return { vals: { eq, dH, 'dH@u': 'kJ', trans: 'none', k: '1', sp: String(sp), amt: g, 'amt@u': 'g' }, prompt: `${eq.replace('->', '→')}　ΔH = ${dH} kJ。${t.formula} ${g} g が反応したときのエンタルピー変化（kJ）を求めよ。放出か吸収かも考えよう。`, asks: ['n', 'q'] };
      const L = strSigN(R.pick([1.12, 2.24, 5.6, 11.2]));
      const gi = r.terms.findIndex(x => x.side === 'L' && isGas(x.formula));
      return { vals: { eq, dH, 'dH@u': 'kJ', trans: 'none', k: '1', sp: String(gi), amt: L, 'amt@u': 'L' }, prompt: `${eq.replace('->', '→')}　ΔH = ${dH} kJ。標準状態で ${L} L の ${r.terms[gi].formula} が反応したときに出入りする熱を求めよ（係数で割るのを忘れずに）。`, asks: ['n', 'q'] };
    },
  },
};
const strSigN = (x) => strSig(x, 2);

// =====================================================================================
// hess：ヘスの法則
// =====================================================================================
const HESSMODE = { eqs: '熱化学反応式を組み合わせる', formation: '生成エンタルピーから（ΔH = Σ生成物 − Σ反応物）' };
// 有理数の連立方程式 A c = b を解く（A は物質×式）。解が 1 つに決まれば c を返す
function solveLinear(cols, b) {
  const keys = [...new Set([...cols.flatMap(c => Object.keys(c)), ...Object.keys(b)])];
  const n = cols.length;
  const M = keys.map(k => [...cols.map(c => c[k] || 0), b[k] || 0]);
  const rows = M.length; let r = 0; const piv = [];
  for (let c = 0; c < n && r < rows; c++) {
    let p = -1, best = 1e-12;
    for (let i = r; i < rows; i++) if (Math.abs(M[i][c]) > best) { best = Math.abs(M[i][c]); p = i; }
    if (p < 0) continue;
    [M[r], M[p]] = [M[p], M[r]];
    const pv = M[r][c];
    M[r] = M[r].map(x => x / pv);
    for (let i = 0; i < rows; i++) if (i !== r && Math.abs(M[i][c]) > 1e-15) { const f = M[i][c]; M[i] = M[i].map((x, j) => x - f * M[r][j]); }
    piv.push(c); r++;
  }
  for (let i = r; i < rows; i++) if (Math.abs(M[i][n]) > 1e-9) return { ok: false, reason: 'none' };
  if (piv.length < n) {
    // 使わない式がある（自由変数）→ 0 として解く。ただし一意でないときは知らせる
    const free = [...Array(n).keys()].filter(c => !piv.includes(c));
    const sol = Array(n).fill(0);
    piv.forEach((c, i) => { sol[c] = M[i][n]; });
    const unique = free.every(f => M.every(row => Math.abs(row[f]) < 1e-12));
    return { ok: true, c: sol.map(x => Math.round(x * 1e9) / 1e9), unique };
  }
  const sol = Array(n).fill(0);
  piv.forEach((c, i) => { sol[c] = M[i][n]; });
  return { ok: true, c: sol.map(x => Math.round(x * 1e9) / 1e9), unique: true };
}
const COEF_OPTS = [1, -1, 2, -2, 0.5, -0.5, 3, -3, 0];
const coefAct = (c) => (c === 0 ? '使わない' : c > 0 ? (Math.abs(c) === 1 ? 'そのまま使う' : `${frac(c)} 倍する`) : (Math.abs(c) === 1 ? '逆向きにする' : `逆向きにして ${frac(-c)} 倍する`));
const coefWord = (c) => (c === 0 ? '使わない' : `${c < 0 ? '逆向きにして' : 'そのまま'}${Math.abs(c) !== 1 ? ` ${frac(Math.abs(c))} 倍` : ''}`);
const hess = {
  id: 'hess', theme: 'thermo-eq', name: 'ヘスの法則',
  goal: '目的の反応式をつくるために、どの式を逆向き・何倍にして足すかを決め、ΔH を合成する',
  defaults: { mode: 'eqs', target: 'C(s) + 1/2O2(g) -> CO(g)', e1: 'C(s) + O2(g) -> CO2(g)', h1: '-394', e2: 'CO(g) + 1/2O2(g) -> CO2(g)', h2: '-283', e3: '', h3: '', e4: '', h4: '', ov: '' },
  inputs(v) {
    const m = v.mode in HESSMODE ? v.mode : 'eqs';
    const out = [{ key: 'mode', type: 'select', label: '方法', options: Object.entries(HESSMODE) }, { key: 'target', type: 'equation', label: '目的の熱化学反応式（状態を書く）' }];
    if (m === 'formation') return [...out, { key: 'ov', type: 'text', label: '生成エンタルピーを指定（問題文の値。任意）', optional: true, help: '例：CH4(g)=-75, H2O(l)=-286（kJ/mol）。空欄の物質は表の値（OpenStax・25 ℃）を使う' }];
    for (const k of [1, 2, 3, 4]) out.push({ key: `e${k}`, type: 'equation', label: `式 ${k}`, optional: k > 2 }, { key: `h${k}`, type: 'number', label: `式 ${k} の ΔH（kJ）`, unit: 'kJ', optional: k > 2 });
    return out;
  },
  compute(v, ctx) {
    const mode = v.mode in HESSMODE ? v.mode : 'eqs';
    const T = parseThermo(v.target || ''); if (!T.ok) return fail(`目的の式：${T.error}`);
    const tv = vec(T.terms);
    const steps = [], given = [{ label: '目的の式', tex: thermoTeX(T.terms) }];
    if (mode === 'formation') {
      const ov = {};
      for (const part of String(v.ov || '').split(/[,、，\n]/).map(x => x.trim()).filter(Boolean)) {
        const m = part.match(/^(.+?)\s*=\s*(.+)$/); if (!m) return fail(`「${part}」を読めません（例：CH4(g)=-75）`);
        const n = parseNum(m[2]); if (!n.ok) return fail(`「${part}」の値：${n.error}`);
        ov[speciesKey(m[1]).key] = { v: n.value, sig: n.sig, dp: n.dp };
      }
      const rows = [], missing = [];
      for (const t of T.terms) {
        const key = t.key;
        const val = ov[key] ? ov[key].v : FORMATION.values[key];
        if (val === undefined) { missing.push(key); continue; }
        rows.push({ t, val, from: ov[key] ? '指定' : '表', dp: ov[key] ? ov[key].dp : -1 });
      }
      if (missing.length) return fail(`${missing.join('・')} の生成エンタルピーが表にありません。状態（(g)・(l)・(s)）を確かめるか、「生成エンタルピーを指定」に問題文の値を入れてください`);
      const sum = (side) => rows.filter(r => r.t.side === side).reduce((a, r) => a + r.t.coef * r.val, 0);
      const P = sum('R'), Rr = sum('L'), dH = P - Rr;
      const sig = sigAfterAdd(dH, rows.map(r => r.dp)) || 3;
      steps.push({ tex: `\\begin{array}{lr} ${rows.map(r => `\\ce{${termTeX(r.t)}} & ${r.t.coef === 1 ? '' : `${frac(r.t.coef)}\\times`}(${pm(r.val, 4)})\\\\`).join(' ')} \\end{array}`, note: `生成エンタルピー（kJ/mol）${rows.some(r => r.from === '表') ? `。表の値は ${SOURCES[FORMATION.source]}` : ''}。単体（最も安定な状態）は 0` });
      steps.push({ tex: `\\Delta H=\\textstyle\\sum(\\text{生成物})-\\sum(\\text{反応物})=(${pm(P, 5)})-(${pm(Rr, 5)})=${pm(dH, sig)}\\ \\mathrm{kJ}`, ask: { key: 'dH', label: '目的の式の ΔH（kJ）', value: dH, unit: 'kJ', signHint: '符号が逆です（考えられる原因：「反応物 − 生成物」で引いた）', alts: [{ value: Rr - P, why: '「反応物 − 生成物」の順で引いた（生成物 − 反応物）' }, { value: rows.filter(r => r.t.side === 'R').reduce((a, r) => a + r.val, 0) - rows.filter(r => r.t.side === 'L').reduce((a, r) => a + r.val, 0), why: '係数をかけ忘れた' }] } });
      return report({ given, target: '目的の式の ΔH',
        laws: [{ name: '生成エンタルピーからの反応エンタルピー', tex: '\\Delta H=\\sum\\nu\\Delta_{\\mathrm f}H(\\text{生成物})-\\sum\\nu\\Delta_{\\mathrm f}H(\\text{反応物})', law: 'formation-enthalpy' }, { name: 'ヘスの法則', tex: '\\Delta H=\\Delta H_1+\\Delta H_2+\\cdots', law: 'hess' }],
        conditions: ['生成エンタルピーは、単体（25 ℃・1×10⁵ Pa で最も安定な状態）から 1 mol をつくるときの値。単体は 0。', '物質の状態（g・l・s）ごとに値が違う。目的の式の状態と合わせる。'],
        setup: [{ tex: '\\Delta H=\\sum(\\text{生成物の}\\ \\Delta_{\\mathrm f}H\\times\\text{係数})-\\sum(\\text{反応物の}\\ \\Delta_{\\mathrm f}H\\times\\text{係数})' }],
        why: '反応物をいったん単体にばらし（生成の逆：−ΔfH）、単体から生成物をつくる（+ΔfH）と考える。ヘスの法則より、途中の経路によらず ΔH は同じ。',
        steps, units: 'kJ/mol × 係数（mol）= kJ。答えは式 1 組あたりの kJ。',
        result: [{ label: 'ΔH', tex: `${pm(dH, sig)}\\ \\mathrm{kJ}\\ (${signWord(dH)})`, value: dH, unit: 'kJ', sig }],
        notes: ['引き算・足し算なので、答えの桁は位で決まる（生成エンタルピーの小数の位）。', '各物質の生成エンタルピー（kJ/mol）に反応式の係数（mol）をかけてから足す。答えは式 1 組あたりの kJ。', '生成エンタルピーの「標準」は 1×10⁵ Pa（熱化学の標準状態）。気体の体積の「標準状態」（0 ℃・1.013×10⁵ Pa）とは別。'], warnings: [],
        chart: { type: 'energy', levels: [{ name: '反応物', h: Rr }, { name: '生成物', h: P }, { name: '単体', h: 0 }], unit: 'kJ', dH } });
    }
    const eqs = [];
    for (const k of [1, 2, 3, 4]) {
      if (blank(v, `e${k}`) && blank(v, `h${k}`)) continue;
      const e = parseThermo(v[`e${k}`] || ''); if (!e.ok) return fail(`式 ${k}：${e.error}`);
      const h = parseNum(v[`h${k}`]); if (!h.ok) return fail(`式 ${k} の ΔH：${h.empty ? 'ΔH を入れてください' : h.error}`);
      eqs.push({ k, e, h: h.value, dp: h.dp, sig: h.sig });
      given.push({ label: `式 ${k}`, tex: `${thermoTeX(e.terms)}\\quad \\Delta H_{${k}}=${pm(h.value, h.sig)}\\ \\mathrm{kJ}` });
    }
    if (!eqs.length) return fail('組み合わせる熱化学反応式を入れてください');
    const sol = solveLinear(eqs.map(x => vec(x.e.terms)), tv);
    if (!sol.ok) {
      const have = new Set(eqs.flatMap(x => x.e.terms.map(t => t.key)));
      const miss = Object.keys(tv).filter(k => !have.has(k));
      return fail(`これらの式を組み合わせても目的の式になりません。${miss.length ? `目的の式の ${miss.join('・')} を含む式がありません（状態 (g)・(l) の違いも別の物質として扱います）。` : '式が足りないか、状態が合っていない可能性があります。'}`);
    }
    const c = sol.c;
    // ---- 判断の過程を 7 段で示す（計算だけでなく、なぜその向き・倍数にするか）
    const ceK = (k) => `\\ce{${k}}`;
    const mapTeX = (m) => {   // 物質→係数（生成物 +、反応物 −）を反応式に
      const L = Object.entries(m).filter(([, x]) => x < -1e-9), Rr = Object.entries(m).filter(([, x]) => x > 1e-9);
      const one = ([k, x]) => `${Math.abs(Math.abs(x) - 1) < 1e-9 ? '' : frac(Math.abs(x))}${k}`;
      return `\\ce{${L.map(one).join(' + ') || '0'} -> ${Rr.map(one).join(' + ') || '0'}}`;
    };
    const sideOf = (x) => (x < 0 ? '左辺' : '右辺');
    // 1. 目的の式を確かめる
    steps.push({ tex: thermoTeX(T.terms), note: `① 目的の式を確かめる：左辺に ${T.terms.filter(t => t.side === 'L').map(t => `${t.key} ${frac(t.coef)} mol`).join('・')}、右辺に ${T.terms.filter(t => t.side === 'R').map(t => `${t.key} ${frac(t.coef)} mol`).join('・')}。この形と係数をつくるのが目標` });
    // 2. 与えられた式との対応
    const where = Object.keys(tv).map(k => ({ k, in: eqs.map((x, i) => ({ i, v: vec(x.e.terms)[k] || 0 })).filter(o => o.v) }));
    steps.push({ tex: `\\begin{array}{ll}${where.map(w => `${ceK(w.k)} & \\text{${w.in.length ? w.in.map(o => `式 ${eqs[o.i].k}（${sideOf(o.v)}）`).join('、') : 'どの式にもない'}}`).join('\\\\')}\\end{array}`, note: '② 目的の式の物質が、与えられた式のどこにあるかを見る。1 つの式にしか出てこない物質があれば、その式の向きと倍数はそれだけで決まる' });
    if (!sol.unique) steps.push({ tex: '\\text{（組み合わせ方が複数ある：使わない式を 0 倍とした）}' });
    // 3. 向きと倍数を選ぶ（練習で問う）。根拠：その式にだけ出てくる目的の物質、無ければ消すべき途中の物質
    eqs.forEach((x, i) => {
      const ci = c[i], ev = vec(x.e.terms);
      const list = COEF_OPTS.includes(ci) ? COEF_OPTS : [...COEF_OPTS.slice(0, -1), ci, 0];   // 3/2 倍・7/2 倍なども選べるように
      const only = Object.keys(ev).find(k => tv[k] && where.find(w => w.k === k).in.length === 1);
      const why = ci === 0 ? `式 ${x.k} を使わなくても目的の式がつくれる`
        : only ? `${only} は目的の式の${sideOf(tv[only])}に ${frac(Math.abs(tv[only]))} mol、式 ${x.k} では${sideOf(ev[only])}に ${frac(Math.abs(ev[only]))} mol。だから式 ${x.k} は${coefAct(ci)}`
          : `目的の式にない ${Object.keys(ev).filter(k => !tv[k]).join('・') || '物質'} を、ほかの式と打ち消し合わせるため、式 ${x.k} は${coefAct(ci)}`;
      steps.push({ tex: ci === 0 ? `\\text{式 ${x.k}：使わない}` : `${ci < 0 ? '-' : ''}${Math.abs(ci) !== 1 ? frac(Math.abs(ci)) : ''}\\times(\\text{式 ${x.k}})：\\ ${thermoTeX(x.e.terms, ci)}\\quad ${pm(ci * x.h, 4)}\\ \\mathrm{kJ}`,
        note: `③ 向きと倍数を選ぶ：${why}${ci < 0 ? '（逆向きなので ΔH の符号も変わる）' : ''}`,
        ask: { kind: 'choice', key: `c${x.k}`, label: `式 ${x.k} をどうする？`, options: list.map(o => coefWord(o)), value: list.indexOf(ci), whyWrong: Object.fromEntries(list.map((o, j) => [j, only ? `${only} が目的の式で左辺・右辺のどちらに何 mol あるかを見て、向きと倍数を決めよう` : '目的の式にない物質が、ほかの式と打ち消し合うように向きと倍数を決めよう'])) } });
    });
    // 4. 足し合わせる（打ち消す前）
    const lhs = {}, rhs = {};
    eqs.forEach((x, i) => { if (!c[i]) return; for (const t of x.e.terms) { const toL = (t.side === 'L') === (c[i] > 0); const box = toL ? lhs : rhs; box[t.key] = (box[t.key] || 0) + Math.abs(c[i]) * t.coef; } });
    const sumTeX = (b) => Object.entries(b).map(([k, x]) => `${Math.abs(x - 1) < 1e-9 ? '' : frac(x)}${k}`).join(' + ');
    steps.push({ tex: `\\ce{${sumTeX(lhs)} -> ${sumTeX(rhs)}}`, note: '④ 向きと倍数を変えた式を、左辺どうし・右辺どうし足す' });
    // 5. 両辺に出てくる物質を整理する
    const net = {};
    for (const [k, x] of Object.entries(lhs)) net[k] = (net[k] || 0) - x;
    for (const [k, x] of Object.entries(rhs)) net[k] = (net[k] || 0) + x;
    const gone = Object.keys(lhs).filter(k => rhs[k]);
    steps.push({ tex: `\\text{${gone.length ? `両辺から消す：${gone.map(k => `${k} ${frac(Math.min(lhs[k], rhs[k]))} mol`).join('・')}` : '両辺に共通の物質はない'}}\\quad\\Rightarrow\\quad ${mapTeX(net)}`, note: '⑤ 両辺に同じ物質があれば打ち消す（途中の物質は消える）' });
    // 6. ΔH を足す
    const dH = eqs.reduce((a, x, i) => a + c[i] * x.h, 0);
    const used = eqs.filter((_, i) => c[i] !== 0);
    const sig = sigAfterAdd(dH, used.map(x => x.dp)) || 3;
    steps.push({ tex: `\\Delta H=${eqs.map((x, i) => c[i] === 0 ? null : `${c[i] === 1 ? '' : c[i] === -1 ? '-' : `${c[i] < 0 ? '-' : ''}${frac(Math.abs(c[i]))}\\times`}(${pm(x.h, x.sig)})`).filter(Boolean).join('+').replace(/\+-/g, '-')}=${pm(dH, sig)}\\ \\mathrm{kJ}`, note: '⑥ 式を足したのと同じように、ΔH も足す（逆向きは符号を変え、倍数をかける）',
      ask: { key: 'dH', label: '目的の式の ΔH（kJ）', value: dH, unit: 'kJ', signHint: '符号が逆です（考えられる原因：逆向きにした式の符号を変えていない）', alts: [{ value: eqs.reduce((a, x, i) => a + Math.abs(c[i]) * x.h, 0), why: '逆向きにした式の ΔH の符号を変えていない' }, { value: eqs.reduce((a, x, i) => a + Math.sign(c[i]) * x.h, 0), why: '式を何倍かしたのに ΔH をその倍にしていない' }] } });
    // 7. 元の式と照合する
    const keys = new Set([...Object.keys(net), ...Object.keys(tv)]);
    const match = [...keys].every(k => Math.abs((net[k] || 0) - (tv[k] || 0)) < 1e-9);
    steps.push({ tex: `${mapTeX(net)}\\ ${match ? '=' : '\\neq'}\\ ${thermoTeX(T.terms)}`, note: `⑦ 足してできた式を目的の式と照らし合わせる：${match ? '物質・状態・係数がすべて一致（組み合わせは正しい）' : '一致しない（向きか倍数を見直す）'}` });
    // 反応した量での熱量（任意）
    return report({ given, target: '目的の式の ΔH（どの式をどう組み合わせるか）',
      laws: [{ name: 'ヘスの法則（総熱量保存の法則）', tex: '\\Delta H=\\sum_k c_k\\,\\Delta H_k', law: 'hess' }],
      conditions: ['すべての式は同じ条件（ふつう 25 ℃・1×10⁵ Pa）の値。物質の状態（g・l・s）まで一致させる。', '式を逆向きにすれば ΔH の符号が変わり、k 倍すれば ΔH も k 倍。'],
      setup: [{ tex: '\\text{目的の式}=\\sum_k c_k\\times(\\text{式}\\,k)\\ \\Rightarrow\\ \\Delta H=\\sum_k c_k\\,\\Delta H_k' }],
      why: 'エンタルピーは状態だけで決まる（状態量）。反応物から生成物へ、どの経路を通ってもエンタルピーの差は同じなので、式を足し引きしてつくった経路の ΔH を足せば目的の ΔH になる。',
      steps, units: 'すべて kJ（式 1 組あたり）。',
      result: [{ label: 'ΔH', tex: `${pm(dH, sig)}\\ \\mathrm{kJ}\\ (${signWord(dH)})`, value: dH, unit: 'kJ', sig }, { label: '組み合わせ', tex: `\\text{${eqs.map((x, i) => `式 ${x.k}：${coefWord(c[i])}`).join('、')}}`, value: null }],
      notes: ['探し方のコツ：目的の式に 1 回しか出てこない物質から、どの式をどの向きで何倍するかを決める。', '検算：組み合わせた式を実際に足すと、途中の物質（CO₂ など）が両辺で消えて目的の式になる。', 'ΔH は目的の式 1 組あたりの kJ。生成エンタルピー・燃焼エンタルピーのように「物質 1 mol あたり」（kJ/mol）で答えるときは、その物質の係数が 1 の式にしてから答える（係数が 2 なら 2 で割る）。'],
      warnings: [],
      chart: { type: 'energy', levels: [{ name: '目的の反応物', h: 0 }, { name: '目的の生成物', h: dH }], unit: 'kJ', dH } });
  },
  practice: {
    levels: [2, 3, 4, 5],
    gen(level, R) {
      const sets = [
        { target: 'C(s) + 1/2O2(g) -> CO(g)', e: [['C(s) + O2(g) -> CO2(g)', '-394'], ['CO(g) + 1/2O2(g) -> CO2(g)', '-283']], p: '一酸化炭素の生成エンタルピー' },
        { target: 'C(s) + 2H2(g) -> CH4(g)', e: [['C(s) + O2(g) -> CO2(g)', '-394'], ['H2(g) + 1/2O2(g) -> H2O(l)', '-286'], ['CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', '-891']], p: 'メタンの生成エンタルピー' },
        { target: '2C(s) + 3H2(g) -> C2H6(g)', e: [['C(s) + O2(g) -> CO2(g)', '-394'], ['H2(g) + 1/2O2(g) -> H2O(l)', '-286'], ['C2H6(g) + 7/2O2(g) -> 2CO2(g) + 3H2O(l)', '-1561']], p: 'エタンの生成エンタルピー' },
        { target: 'C2H4(g) + H2(g) -> C2H6(g)', e: [['C2H4(g) + 3O2(g) -> 2CO2(g) + 2H2O(l)', '-1411'], ['H2(g) + 1/2O2(g) -> H2O(l)', '-286'], ['C2H6(g) + 7/2O2(g) -> 2CO2(g) + 3H2O(l)', '-1561']], p: 'エチレンへの水素付加の反応エンタルピー' },
      ];
      const S = level === 2 ? sets[0] : level === 3 ? R.pick(sets.slice(1, 3)) : sets[3];
      const vals = { mode: 'eqs', target: S.target, e3: '', h3: '', e4: '', h4: '' };
      S.e.forEach(([e, h], i) => { vals[`e${i + 1}`] = e; vals[`h${i + 1}`] = h; });
      const asks = [...S.e.map((_, i) => `c${i + 1}`), 'dH'];
      if (level === 5) return { vals: { mode: 'formation', target: 'C3H8(g) + 5O2(g) -> 3CO2(g) + 4H2O(l)', ov: 'C3H8(g)=-105, CO2(g)=-394, H2O(l)=-286' }, prompt: '生成エンタルピー（kJ/mol）C₃H₈(g) −105、CO₂(g) −394、H₂O(l) −286 から、プロパンの燃焼エンタルピーを求めよ。（このあと「反応エンタルピーと反応量」で、標準状態 11.2 L のプロパンが燃えたときの熱量も求めてみよう）', asks: ['dH'] };
      return { vals, prompt: `次の熱化学反応式を組み合わせて、${S.p}（${S.target.replace('->', '→')}）の ΔH を求めよ。まず、それぞれの式をどう使うか（向き・倍数）を決める。`, asks };
    },
  },
};

// =====================================================================================
// bond：結合エネルギー
// =====================================================================================
const bondTool = {
  id: 'bond', theme: 'bond', name: '結合エネルギーからの反応エンタルピー',
  goal: '切れる結合と生じる結合のエネルギーから、反応エンタルピーを概算する',
  defaults: { eq: 'H2(g) + Cl2(g) -> 2HCl(g)', ov: '' },
  inputs: () => [
    { key: 'eq', type: 'equation', label: '反応式（気体どうし）', help: `結合の内訳がわかる分子：${Object.keys(MOLECULE_BONDS).join('・')}` },
    { key: 'ov', type: 'text', label: '結合エネルギーを指定（問題文の値。任意）', optional: true, help: '例：H-H=436, Cl-Cl=243, H-Cl=432（kJ/mol）。三重結合は #（N#N）。空欄は表の値' },
  ],
  compute(v, ctx) {
    const T = parseThermo(v.eq || ''); if (!T.ok) return fail(`反応式：${T.error}`);
    const ov = {};
    for (const part of String(v.ov || '').split(/[,、，\n]/).map(x => x.trim()).filter(Boolean)) {
      const m = part.match(/^([A-Za-z]+\s*[-=#≡]\s*[A-Za-z]+(?:\(CO2\))?)\s*=\s*(.+)$/); if (!m) return fail(`「${part}」を読めません（例：H-H=436）`);
      const n = parseNum(m[2]); if (!n.ok || n.value <= 0) return fail(`「${part}」：結合エネルギーは正の数です`);
      ov[m[1].replace(/\s/g, '').replace('≡', '#')] = n;
    }
    const warnings = [], steps = [];
    const unknown = T.terms.filter(t => !MOLECULE_BONDS[t.formula]);
    if (unknown.length) return fail(`${unknown.map(t => t.formula).join('・')} の結合の内訳がわかりません（対応している分子：${Object.keys(MOLECULE_BONDS).join('・')}）`);
    const notGas = T.terms.filter(t => t.phase && t.phase !== 'g');
    if (notGas.length) warnings.push(`${notGas.map(t => t.key).join('・')} は気体ではありません。結合エネルギーは気体の分子についての値なので、液体・固体を含む反応では、蒸発・昇華のエンタルピーを別に足す必要があります（ここでは気体として計算）。`);
    const count = (side) => { const c = {}; for (const t of T.terms.filter(x => x.side === side)) for (const [b, k] of Object.entries(MOLECULE_BONDS[t.formula])) c[b] = (c[b] || 0) + k * t.coef; return c; };
    const br = count('L'), fo = count('R');
    const E = (b) => (ov[b] ? ov[b].value : ov[b.replace('(CO2)', '')] ? ov[b.replace('(CO2)', '')].value : BOND.values[b][0]);
    const srcOf = (b) => (ov[b] || ov[b.replace('(CO2)', '')] ? '問題文' : SOURCES[BOND.values[b][1]].split('『')[0] + '表');
    const sumB = Object.entries(br).reduce((a, [b, k]) => a + k * E(b), 0), sumF = Object.entries(fo).reduce((a, [b, k]) => a + k * E(b), 0);
    const row = (c) => Object.entries(c).map(([b, k]) => `${frac(k)}\\times${bondTeX(b)}\\,(${E(b)})`).join('+');
    steps.push({ tex: `\\text{切れる結合：}${row(br)}=${fmtMid(sumB, 4)}\\ \\mathrm{kJ}`, note: '反応物の分子の結合をすべて切る（吸熱）。係数 × 1 分子中の結合の数', ask: { key: 'sb', label: '切れる結合のエネルギーの和（kJ）', value: sumB, unit: 'kJ', alts: [{ value: Object.entries(br).reduce((a, [b]) => a + E(b), 0), why: '結合の数（係数・1 分子中の本数）をかけていない' }] } });
    steps.push({ tex: `\\text{生じる結合：}${row(fo)}=${fmtMid(sumF, 4)}\\ \\mathrm{kJ}`, note: '生成物の分子の結合ができる（発熱）', ask: { key: 'sf', label: '生じる結合のエネルギーの和（kJ）', value: sumF, unit: 'kJ', alts: [{ value: Object.entries(fo).reduce((a, [b]) => a + E(b), 0), why: '結合の数（係数・1 分子中の本数）をかけていない' }] } });
    const dH = sumB - sumF;
    steps.push({ tex: `\\Delta H\\approx\\sum E_{\\text{切れる}}-\\sum E_{\\text{生じる}}=${fmtMid(sumB, 4)}-${fmtMid(sumF, 4)}=${pm(dH, 3)}\\ \\mathrm{kJ}`,
      ask: { key: 'dH', label: 'ΔH の概算（kJ）', value: dH, unit: 'kJ', signHint: '符号が逆です（考えられる原因：「生じる − 切れる」で引いた）', alts: [{ value: sumF - sumB, why: '「生じる結合 − 切れる結合」の順で引いた' }] } });
    steps.push({ tex: `\\Delta H${dH < 0 ? '<' : '>'}0\\ \\Rightarrow\\ \\text{${signWord(dH)}反応}`, ask: { kind: 'choice', key: 'sign', label: '発熱反応か、吸熱反応か', options: ['発熱反応（ΔH < 0）', '吸熱反応（ΔH > 0）'], value: dH < 0 ? 0 : 1, whyWrong: { 0: '切れる結合の方が強い（和が大きい）と、エネルギーを吸収する', 1: '生じる結合の方が強い（和が大きい）と、エネルギーを放出する' } } });
    const used = [...new Set([...Object.keys(br), ...Object.keys(fo)])];
    return report({ given: [{ label: '反応式', tex: thermoTeX(T.terms) }, { label: '結合エネルギー（kJ/mol）', tex: used.map(b => `${bondTeX(b)}\\ ${E(b)}`).join(',\\ ') }],
      target: '反応エンタルピー ΔH の概算',
      laws: [{ name: '結合エネルギーと反応エンタルピー', tex: '\\Delta H\\approx\\sum E_{\\text{切れる結合}}-\\sum E_{\\text{生じる結合}}', law: 'bond-energy' }],
      conditions: ['反応物も生成物もすべて気体であること（結合エネルギーは気体分子の値）。', `結合エネルギーは多くの分子での平均値なので、ΔH は概算（数〜数十 kJ ずれる）。正確な値は生成エンタルピーやヘスの法則で求める。表の値：${used.map(b => `${b} ${srcOf(b)}`).join('、')}。`],
      setup: [{ tex: '\\Delta H=(\\text{切るのに必要なエネルギー})-(\\text{できるときに放出されるエネルギー})' }],
      why: '反応を「反応物の結合をすべて切ってばらばらの原子にする（吸熱）」→「原子から生成物の結合をつくる（発熱）」の 2 段階と考える。ヘスの法則より、経路によらず ΔH は同じ。',
      steps, units: '結合エネルギーは結合 1 mol あたりの kJ/mol。結合の数（mol）をかけて kJ。',
      result: [{ label: 'ΔH（概算）', tex: `${pm(dH, 3)}\\ \\mathrm{kJ}\\ (${signWord(dH)})`, value: dH, unit: 'kJ', sig: 3 }],
      notes: ['同じ値を生成エンタルピーから求めて比べると、平均値による近似の大きさがわかる（「ヘスの法則」のツールで、生成エンタルピーから）。', `結合エネルギーは「切るのに必要なエネルギー」なので、いつも正の値。`],
      warnings,
      chart: { type: 'energy', levels: [{ name: '反応物', h: 0 }, { name: 'ばらばらの原子', h: sumB }, { name: '生成物', h: dH }], unit: 'kJ', dH } });
  },
  practice: {
    levels: [2, 3, 4],
    gen(level, R) {
      if (level === 2) return { vals: { eq: 'H2(g) + Cl2(g) -> 2HCl(g)', ov: 'H-H=436, Cl-Cl=243, H-Cl=432' }, prompt: '結合エネルギー H–H 436、Cl–Cl 243、H–Cl 432（kJ/mol）から、H₂(g) + Cl₂(g) → 2HCl(g) の ΔH を求めよ。', asks: ['sb', 'sf', 'dH', 'sign'] };
      if (level === 3) return { vals: { eq: 'N2(g) + 3H2(g) -> 2NH3(g)', ov: 'N#N=945, H-H=436, N-H=391' }, prompt: '結合エネルギー N≡N 945、H–H 436、N–H 391（kJ/mol）から、N₂(g) + 3H₂(g) → 2NH₃(g) の ΔH を求めよ（NH₃ 1 分子に N–H は 3 本）。', asks: ['sb', 'sf', 'dH', 'sign'] };
      return { vals: { eq: 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(g)', ov: 'C-H=416, O=O=498, C=O(CO2)=804, O-H=463' }, prompt: '結合エネルギー C–H 416、O=O 498、C=O（CO₂ 中）804、O–H 463（kJ/mol）から、メタンの燃焼（H₂O は気体）の ΔH を求めよ。', asks: ['sb', 'sf', 'dH', 'sign'] };
    },
  },
};

export const TOOLS = [heat, rxnheat, hess, bondTool];
