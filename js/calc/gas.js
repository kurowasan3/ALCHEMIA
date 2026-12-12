// Phase 3（前半）：気体の計算ツール（画面を持たない純粋な関数）
//   idealgas  気体の状態方程式 PV = nRT（P・V・n・T・モル質量のどれかを求める。R の単位系を切りかえる）
//   gaslaw    気体の状態変化（ボイル・シャルル・体積一定・ボイル・シャルル・アボガドロ）
//   partial   混合気体と分圧（ドルトンの法則）・分圧からの逆算・水上置換
//   gasvol    気体の反応と体積（同温・同圧での体積比、反応後の気体、温度・圧力の変化）
// 化学量論の部分（反応式・物質量・反応表）は stoich.js を使う（同じ計算を二重に書かない）。
import { readQty, report, fail, fmt, fmtMid, qTeX, uTeX, CONST, strSig, cleanFloat, unitLabel, sigAfterAdd, convert, parseNum } from './core.js';
import { molarMass, eqTeX, ceTeX } from './chem.js';
import { sigFor, ambiguousNote, molar, approxNote, convStep, q, blank, isGas, readEquation, mTeX, iceTeX } from './stoich.js';
import { waterVaporPressure, WATER_VP, SOURCES } from './refdata.js';

export const FILE_VERSION = '0.5.5';

const P_UNITS = ['Pa', 'kPa', 'hPa', 'MPa', 'atm', 'mmHg'];
const V_UNITS = ['L', 'mL', 'm3', 'cm3'];
const T_UNITS = ['C', 'K'];
const R_SYS = {
  PaL: { R: 8.31e3, P: 'Pa', V: 'L', tex: '8.31\\times10^{3}\\ \\mathrm{Pa\\cdot L/(K\\cdot mol)}', name: '8.31×10³ Pa·L/(K·mol)' },
  SI: { R: 8.31, P: 'Pa', V: 'm3', tex: '8.31\\ \\mathrm{Pa\\cdot m^3/(K\\cdot mol)}\\ (=\\mathrm{J/(K\\cdot mol)})', name: '8.31 Pa·m³/(K·mol) = J/(K·mol)' },
  atmL: { R: 8.31e3 / 1.013e5, P: 'atm', V: 'L', tex: '0.0820\\ \\mathrm{atm\\cdot L/(K\\cdot mol)}', name: '0.0820 atm·L/(K·mol)' },
  custom: { R: null, P: 'Pa', V: 'L', name: '問題文の値（Pa·L/(K·mol)）' },
};
// 問題文が R を指定するとき（例：8.3×10³）。指定どおりに計算しないと、3 桁目が正答と食い違うことがある（v0.5.2 の監査）
function readR(v) {
  if (v.sys !== 'custom') return { S: R_SYS[v.sys] || R_SYS.PaL };
  const r = parseNum(v.Rc);
  if (!r.ok) return { error: r.empty ? '気体定数 R の値を入れてください（Pa·L/(K·mol)。例：8.3×10^3）' : `R：${r.error}` };
  if (!(r.value > 0)) return { error: '気体定数 R は正の値です' };
  if (r.value < 1e3 || r.value > 1e4) return { error: `R = ${r.value} は Pa·L/(K·mol) の値として大きさが合いません（8.31×10³ 前後）。単位を確かめてください` };
  return { S: { R: r.value, P: 'Pa', V: 'L', tex: `${fmt(r.value, r.sig)}\\ \\mathrm{Pa\\cdot L/(K\\cdot mol)}`, name: `${r.value} Pa·L/(K·mol)（問題文の値）`, sig: r.sig, custom: true } };
}
const TEMP = (vals, key, label) => q(vals, key, { label, dim: 'temp', unit: 'C' });
const PRES = (vals, key, label) => q(vals, key, { label, dim: 'pressure', unit: 'kPa' });
const VOL = (vals, key, label) => q(vals, key, { label, dim: 'volume', unit: 'L' });
// 理想気体からのずれが大きくなる条件への注意（拒否はしない）
function idealWarn(P, T) {
  const w = [];
  if (P && P.value > 1e7) w.push(`圧力 ${fmt(P.value / 1e6, 3)} MPa は高く、実在気体では理想気体からのずれが大きくなります（分子の体積・分子間力が効く）。`);
  if (T && T.value < 150) w.push(`温度 ${fmt(T.value, 3)} K は低く、多くの気体は凝縮するか、理想気体からのずれが大きくなります。`);
  return w;
}
const kelvinStep = (steps, T) => { if (T.unit === 'C') steps.push({ tex: `T=${fmt(T.raw, T.rawSig)}+273=${fmt(T.value, T.sig)}\\ \\mathrm K`, note: '状態方程式・気体の法則の温度は、いつも絶対温度（K）', conv: true }); };
// 圧力・体積を R の単位系にそろえる段
function toSys(steps, Q, unit, label) {
  if (Q.unit === unit) return Q.value === undefined ? Q.raw : convert(Q.raw, Q.unit, unit);
  const v = convert(Q.raw, Q.unit, unit);
  steps.push({ tex: `${label}=${fmt(Q.raw, Q.rawSig ?? Q.sig)}\\,${uTeX(Q.unit)}=${fmtMid(v, Q.sig)}\\,${uTeX(unit)}`, note: `R の単位（${unitLabel(unit)}）にそろえる`, conv: true });
  return v;
}

// =====================================================================================
// idealgas：PV = nRT
// =====================================================================================
const UNK = { P: '圧力 P', V: '体積 V', n: '物質量 n', T: '絶対温度 T', M: 'モル質量 M（分子量）' };
const idealgas = {
  id: 'idealgas', theme: 'gas-state', name: '気体の状態方程式',
  goal: '圧力・体積・物質量・温度のうち 3 つから残りを、または質量からモル質量を求める',
  defaults: { unk: 'V', sys: 'PaL', P: '1.0×10^5', 'P@u': 'Pa', V: '', 'V@u': 'L', nmode: 'mol', n: '0.50', 'n@u': 'mol', m: '', 'm@u': 'g', formula: '', T: '27', 'T@u': 'C' },
  inputs(v) {
    const u = v.unk in UNK ? v.unk : 'V';
    const L = [
      { key: 'unk', type: 'select', label: '求める量', options: Object.entries(UNK) },
      { key: 'sys', type: 'select', label: '気体定数 R の値と単位', options: Object.entries(R_SYS).map(([k, x]) => [k, x.name]) },
      ...(v.sys === 'custom' ? [{ key: 'Rc', type: 'number', label: '気体定数 R（Pa·L/(K·mol)）', help: '問題文が R を指定するときはその値（例：8.3×10^3）' }] : []),
    ];
    if (u !== 'P') L.push({ key: 'P', type: 'qty', label: '圧力 P', units: P_UNITS });
    if (u !== 'V') L.push({ key: 'V', type: 'qty', label: '体積 V', units: V_UNITS });
    if (u === 'M') L.push({ key: 'm', type: 'qty', label: '気体の質量 m', units: ['g', 'mg', 'kg'] });
    else if (u !== 'n') {
      L.push({ key: 'nmode', type: 'select', label: '物質量の与え方', options: [['mol', '物質量で'], ['mass', '質量と化学式で']] });
      if (v.nmode === 'mass') L.push({ key: 'formula', type: 'formula', label: '気体（化学式）' }, { key: 'm', type: 'qty', label: '気体の質量 m', units: ['g', 'mg', 'kg'] });
      else L.push({ key: 'n', type: 'qty', label: '物質量 n', units: ['mol', 'mmol'] });
    } else if (v.formula !== undefined) L.push({ key: 'formula', type: 'formula', label: '気体（化学式・質量も出すとき）', optional: true });
    if (u !== 'T') L.push({ key: 'T', type: 'qty', label: '温度', units: T_UNITS });
    return L;
  },
  compute(v, ctx) {
    const u = v.unk in UNK ? v.unk : 'V';
    const RR = readR(v); if (RR.error) return fail(RR.error);
    const S = RR.S;
    const steps = [], given = [], warnings = [];
    let P, V, n, T, m, M = null;
    if (u !== 'P') { P = PRES(v, 'P', '圧力'); if (P.error) return fail(P.error); given.push({ label: '圧力', tex: qTeX(P.raw, P.rawSig, P.unit) }); }
    if (u !== 'V') { V = VOL(v, 'V', '体積'); if (V.error) return fail(V.error); given.push({ label: '体積', tex: qTeX(V.raw, V.rawSig, V.unit) }); }
    if (u !== 'T') { T = TEMP(v, 'T', '温度'); if (T.error) return fail(T.error); given.push({ label: '温度', tex: qTeX(T.raw, T.rawSig, T.unit) }); }
    if (u === 'M' || (u !== 'n' && v.nmode === 'mass')) { m = q(v, 'm', { label: '質量', dim: 'mass', unit: 'g' }); if (m.error) return fail(m.error); given.push({ label: '質量', tex: qTeX(m.raw, m.rawSig, m.unit) }); }
    if (u !== 'n' && u !== 'M' && v.nmode !== 'mass') { n = q(v, 'n', { label: '物質量', dim: 'amount', unit: 'mol' }); if (n.error) return fail(n.error); given.push({ label: '物質量', tex: qTeX(n.raw, n.rawSig, n.unit) }); }
    if ((u !== 'n' && u !== 'M' && v.nmode === 'mass') || (u === 'n' && !blank(v, 'formula'))) { M = molar(v.formula, ctx); if (M.error) return fail(M.error); given.push({ label: '気体', tex: ceTeX(v.formula) }); }
    const sig = sigFor(ctx, [P, V, T, n, m, S.custom ? { sig: S.sig } : null].filter(Boolean));
    warnings.push(...[ambiguousNote([P, V, n, m].filter(Boolean), ctx), M && approxNote(M)].filter(Boolean), ...idealWarn(P, T));
    if (M && !isGas(v.formula)) warnings.push(`${v.formula} は常温・常圧で気体でないかもしれません。気体の状態方程式は、その条件で気体として存在するときだけ使えます。`);
    // 単位をそろえる
    if (T) kelvinStep(steps, T);
    const Ps = P ? toSys(steps, P, S.P, 'P') : null;
    const Vs = V ? toSys(steps, V, S.V, 'V') : null;
    let nv = n ? n.value : null;
    if (n && n.unit !== 'mol') steps.push({ tex: `n=${fmt(n.raw, n.rawSig)}\\,\\mathrm{mmol}=${fmtMid(n.value, sig)}\\ \\mathrm{mol}`, conv: true });
    if (m && M) { nv = m.value / M.M; steps.push({ tex: `n=\\dfrac{m}{M}=\\dfrac{${fmtMid(m.value, sig)}}{${cleanFloat(M.M)}}=${fmtMid(nv, sig)}\\ \\mathrm{mol}`, note: `M = ${mTeX(M)}`, ask: { key: 'n', label: '物質量', value: nv, unit: 'mol' } }); }
    const R = S.R, Tv = T ? T.value : null;
    const RT = S.custom ? fmt(S.R, S.sig) : `${S === R_SYS.atmL ? '0.0820' : S === R_SYS.SI ? '8.31' : '8.31\\times10^{3}'}`;
    const setup = { P: 'P=\\dfrac{nRT}{V}', V: 'V=\\dfrac{nRT}{P}', n: 'n=\\dfrac{PV}{RT}', T: 'T=\\dfrac{PV}{nR}', M: 'M=\\dfrac{mRT}{PV}\\quad\\left(n=\\dfrac{m}{M}\\ \\text{を代入}\\right)' }[u];
    let val, unitOut, alts = [], res = [];
    const Kalt = (f) => (T && T.unit === 'C' ? [{ value: f(T.raw), why: '温度を ℃ のまま代入した（K に直していない）' }] : []);
    if (u === 'P') {
      val = nv * R * Tv / Vs; unitOut = S.P;
      steps.push({ tex: `P=\\dfrac{${fmtMid(nv, sig)}\\times${RT}\\times${fmtMid(Tv, sig)}}{${fmtMid(Vs, sig)}}=${fmtMid(val, sig)}\\ ${uTeX(S.P)}`, ask: { key: 'P', label: `圧力（${unitLabel(S.P)}）`, value: val, unit: S.P, alts: Kalt(t => nv * R * t / Vs) } });
      const Pa = convert(val, S.P, 'Pa');
      res.push({ label: '圧力', tex: `${qTeX(Pa, sig, 'Pa')} = ${qTeX(Pa / 1e3, sig, 'kPa')} = ${qTeX(Pa / 1.013e5, sig, 'atm')}`, value: Pa, unit: 'Pa', sig });
    } else if (u === 'V') {
      val = nv * R * Tv / Ps; unitOut = S.V;
      steps.push({ tex: `V=\\dfrac{${fmtMid(nv, sig)}\\times${RT}\\times${fmtMid(Tv, sig)}}{${fmtMid(Ps, sig)}}=${fmtMid(val, sig)}\\ ${uTeX(S.V)}`, ask: { key: 'V', label: `体積（${unitLabel(S.V)}）`, value: val, unit: S.V, alts: Kalt(t => nv * R * t / Ps) } });
      const L = convert(val, S.V, 'L');
      res.push({ label: '体積', tex: `${qTeX(L, sig, 'L')} = ${qTeX(L * 1e3, sig, 'mL')}`, value: L, unit: 'L', sig });
    } else if (u === 'n') {
      val = Ps * Vs / (R * Tv); unitOut = 'mol';
      steps.push({ tex: `n=\\dfrac{${fmtMid(Ps, sig)}\\times${fmtMid(Vs, sig)}}{${RT}\\times${fmtMid(Tv, sig)}}=${fmtMid(val, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: '物質量', value: val, unit: 'mol', alts: Kalt(t => Ps * Vs / (R * t)) } });
      res.push({ label: '物質量', tex: qTeX(val, sig, 'mol'), value: val, unit: 'mol', sig });
      if (M) { steps.push({ tex: `m=nM=${fmtMid(val, sig)}\\times${cleanFloat(M.M)}=${fmtMid(val * M.M, sig)}\\ \\mathrm g` }); res.push({ label: '質量', tex: qTeX(val * M.M, sig, 'g'), value: val * M.M, unit: 'g', sig }); }
    } else if (u === 'T') {
      val = Ps * Vs / (nv * R); unitOut = 'K';
      steps.push({ tex: `T=\\dfrac{${fmtMid(Ps, sig)}\\times${fmtMid(Vs, sig)}}{${fmtMid(nv, sig)}\\times${RT}}=${fmtMid(val, sig)}\\ \\mathrm K`, ask: { key: 'T', label: '絶対温度', value: val, unit: 'K' } });
      res.push({ label: '温度', tex: `${qTeX(val, sig, 'K')}\\ (= ${fmt(val - 273, Math.max(1, sig - 1))}\\ {}^\\circ\\mathrm C)`, value: val, unit: 'K', sig });
    } else {
      val = m.value * R * Tv / (Ps * Vs); unitOut = 'g/mol';
      steps.push({ tex: `M=\\dfrac{${fmtMid(m.value, sig)}\\times${RT}\\times${fmtMid(Tv, sig)}}{${fmtMid(Ps, sig)}\\times${fmtMid(Vs, sig)}}=${fmtMid(val, sig)}\\ \\mathrm{g/mol}`, note: '気体の密度 $d=m/V$ を使うと $M=\\dfrac{dRT}{P}$ とも書ける', ask: { key: 'M', label: 'モル質量', value: val, unit: 'g/mol', alts: Kalt(t => m.value * R * t / (Ps * Vs)) } });
      res.push({ label: 'モル質量', tex: qTeX(val, sig, 'g/mol'), value: val, unit: 'g/mol', sig }, { label: '分子量', tex: fmt(val, sig), value: val, unit: '', sig });
    }
    if (!Number.isFinite(val) || val <= 0) return fail('計算できない組み合わせです（0 で割っていないか確かめてください）');
    // グラフ：今の n・T での P–V（反比例）
    const nn = u === 'n' ? val : u === 'M' ? m.value / val : nv, TT = u === 'T' ? val : Tv;
    const Vl = convert(u === 'V' ? val : Vs, S.V, 'L'), Pk = convert(u === 'P' ? val : Ps, S.P, 'kPa');
    const chart = { type: 'line', x: { label: '体積', unit: 'L', min: 0 }, y: { label: '圧力', unit: 'kPa', min: 0 },
      series: [{ name: `${fmt(nn, 3).replace(/\\times10\^\{(-?\d+)\}/, 'e$1')} mol・${Math.round(TT)} K の等温線（PV = 一定）`, pts: Array.from({ length: 40 }, (_, k) => { const x = Vl * (0.3 + k * 2.7 / 39); return [x, nn * 8.31e3 * TT / x / 1e3]; }) },
        { name: `温度を 2 倍（${Math.round(2 * TT)} K）にしたとき`, pts: Array.from({ length: 40 }, (_, k) => { const x = Vl * (0.3 + k * 2.7 / 39); return [x, nn * 8.31e3 * 2 * TT / x / 1e3]; }), dash: true }],
      marks: [{ x: Vl, y: Pk, label: '今の状態' }], aria: '圧力と体積の関係（等温線）' };
    return report({
      given, target: UNK[u],
      laws: [{ name: '気体の状態方程式', tex: 'PV=nRT', law: 'ideal-gas-law' }, ...(m ? [{ name: '物質量の定義', tex: 'n=\\dfrac{m}{M}', law: 'mole-def' }] : [])],
      conditions: [
        '理想気体（分子の大きさと分子間力を無視できる）とみなす。高温・低圧ほど実在気体もよく従う。',
        '$T$ は絶対温度（K）。℃ は +273 して使う。',
        '気体だけに使える。液体・固体の体積には使えない。混合気体では、$P$ を全圧にすると $n$ は全物質量、分圧にするとその成分の物質量になる。',
      ],
      setup: [{ tex: setup, note: '求める量について式を解いてから代入する' }],
      why: 'ボイル・シャルルの法則より $\\dfrac{PV}{T}$ は一定で、アボガドロの法則より同温・同圧では $V\\propto n$ だから、$\\dfrac{PV}{T}$ は物質量に比例する：$PV=nRT$。比例定数 $R$ は気体の種類によらない。',
      steps,
      units: `R の単位 ${S.name} に合わせて、P は ${unitLabel(S.P)}、V は ${unitLabel(S.V)}、T は K で代入する。R は単位系で値が変わる：$8.31\\times10^{3}\\,\\mathrm{Pa\\cdot L}=8.31\\,\\mathrm{Pa\\cdot m^3}$（1 L = $10^{-3}$ m³）、$0.0820\\,\\mathrm{atm\\cdot L}$（1 atm = $1.013\\times10^{5}$ Pa）。`,
      result: res,
      notes: [
        `答えは有効数字 ${sig} 桁。℃ → K は足し算なので、温度の桁は位で決まる（例：27 ℃ → 300 K）。`,
        u === 'M' ? '求めたモル質量を、候補の気体の分子量と比べると気体を決められる。' : 'P・V・n・T のうち 2 つを変えたときの変化は「気体の状態変化」のツールで、どれを一定にしているかを確かめながら計算できる。',
      ],
      warnings, chart,
    });
  },
  practice: {
    levels: [0, 1, 2, 3],
    gen(level, R) {
      if (level === 0) {
        const n = R.pick(['0.10', '0.20', '0.50', '1.0']), T = R.pick(['300', '400', '600']);
        return { vals: { unk: 'P', sys: 'PaL', V: R.pick(['1.0', '2.0', '10']), 'V@u': 'L', nmode: 'mol', n, 'n@u': 'mol', T, 'T@u': 'K' }, prompt: '', asks: ['P'], auto: true };
      }
      if (level === 1) {
        const t = R.pick(['27', '127', '57', '-23']);
        return { vals: { unk: 'V', sys: 'PaL', P: R.pick(['1.0×10^5', '2.0×10^5', '5.0×10^4']), 'P@u': 'Pa', nmode: 'mol', n: R.pick(['0.10', '0.25', '0.40']), 'n@u': 'mol', T: t, 'T@u': 'C' }, prompt: '', asks: ['V'], auto: true };
      }
      if (level === 2) {
        const [f, M] = R.pick([['CO2', 44], ['O2', 32], ['N2', 28], ['CH4', 16]]);
        const nn = R.pick([0.050, 0.10, 0.20]);
        return { vals: { unk: 'P', sys: 'PaL', V: R.pick(['500', '250', '200']), 'V@u': 'mL', nmode: 'mass', formula: f, m: strSig(nn * M, 2), 'm@u': 'g', T: '27', 'T@u': 'C' }, prompt: '', asks: ['n', 'P'], auto: true };
      }
      // 3：分子量の決定（mL・kPa・℃ を直してから）
      const [f, M] = R.pick([['C3H8', 44], ['C2H6', 30], ['CH4', 16], ['C4H10', 58]]);
      const Pk = R.pick([100, 101.3, 80.0]), V = R.pick([500, 830, 250]), t = R.pick([27, 47, 77]);
      const m = (Pk * 1e3) * (V / 1000) / (8.31e3 * (t + 273)) * M;
      return { vals: { unk: 'M', sys: 'PaL', P: String(Pk), 'P@u': 'kPa', V: String(V), 'V@u': 'mL', m: strSig(m, 3), 'm@u': 'g', T: String(t), 'T@u': 'C' }, prompt: `ある気体 ${strSig(m, 3)} g は、${t} ℃・${Pk} kPa で ${V} mL を占めた。この気体のモル質量を求めよ（候補：${['CH4', 'C2H6', 'C3H8', 'C4H10'].join('・')}）。`, asks: ['M'], sig: 3 };
    },
  },
};

// =====================================================================================
// gaslaw：気体の状態変化
// =====================================================================================
const LAWS = {
  boyle: { name: 'ボイルの法則', keep: '温度 T と物質量 n', vars: ['P', 'V'], tex: 'P_1V_1=P_2V_2', law: 'boyle' },
  charles: { name: 'シャルルの法則', keep: '圧力 P と物質量 n', vars: ['V', 'T'], tex: '\\dfrac{V_1}{T_1}=\\dfrac{V_2}{T_2}', law: 'charles' },
  gaylussac: { name: '体積一定の変化（圧力 ∝ 絶対温度）', keep: '体積 V と物質量 n', vars: ['P', 'T'], tex: '\\dfrac{P_1}{T_1}=\\dfrac{P_2}{T_2}', law: 'boyle-charles' },
  combined: { name: 'ボイル・シャルルの法則', keep: '物質量 n', vars: ['P', 'V', 'T'], tex: '\\dfrac{P_1V_1}{T_1}=\\dfrac{P_2V_2}{T_2}', law: 'boyle-charles' },
  avogadro: { name: 'アボガドロの法則', keep: '温度 T と圧力 P', vars: ['V', 'n'], tex: '\\dfrac{V_1}{n_1}=\\dfrac{V_2}{n_2}', law: 'avogadro' },
};
const VAR = { P: ['圧力', P_UNITS, 'pressure', 'kPa'], V: ['体積', V_UNITS, 'volume', 'L'], T: ['温度', T_UNITS, 'temp', 'C'], n: ['物質量', ['mol', 'mmol'], 'amount', 'mol'] };
const LAW_KEYS = Object.keys(LAWS);
const gaslaw = {
  id: 'gaslaw', theme: 'gas-state', name: '気体の状態変化（気体の法則）',
  goal: '何を一定にしたまま変化させたかを読み取り、変化後の圧力・体積・温度を求める',
  defaults: { law: 'combined', unk: 'V', P1: '1.0×10^5', 'P1@u': 'Pa', V1: '2.0', 'V1@u': 'L', T1: '27', 'T1@u': 'C', P2: '2.0×10^5', 'P2@u': 'Pa', T2: '127', 'T2@u': 'C' },
  inputs(v) {
    const L = LAWS[v.law] || LAWS.combined;
    const unk = L.vars.includes(v.unk) ? v.unk : L.vars[L.vars.length - 1];
    const out = [
      { key: 'law', type: 'select', label: '一定に保つ量（→ 使う法則）', options: LAW_KEYS.map(k => [k, `${LAWS[k].keep} 一定`]) },
      { key: 'unk', type: 'select', label: '変化後の何を求める？', options: L.vars.map(x => [x, VAR[x][0]]) },
    ];
    for (const x of L.vars) out.push({ key: `${x}1`, type: 'qty', label: `変化前の${VAR[x][0]}`, units: VAR[x][1] });
    for (const x of L.vars) if (x !== unk) out.push({ key: `${x}2`, type: 'qty', label: `変化後の${VAR[x][0]}`, units: VAR[x][1] });
    return out;
  },
  compute(v, ctx) {
    const lawKey = LAWS[v.law] ? v.law : 'combined';
    const L = LAWS[lawKey];
    const unk = L.vars.includes(v.unk) ? v.unk : L.vars[L.vars.length - 1];
    const s1 = {}, s2 = {}, given = [], steps = [];
    for (const x of L.vars) {
      const a = q(v, `${x}1`, { label: `変化前の${VAR[x][0]}`, dim: VAR[x][2], unit: VAR[x][3] }); if (a.error) return fail(a.error); s1[x] = a;
      given.push({ label: `変化前の${VAR[x][0]}`, tex: qTeX(a.raw, a.rawSig, a.unit) });
      if (x !== unk) { const b = q(v, `${x}2`, { label: `変化後の${VAR[x][0]}`, dim: VAR[x][2], unit: VAR[x][3] }); if (b.error) return fail(b.error); s2[x] = b; given.push({ label: `変化後の${VAR[x][0]}`, tex: qTeX(b.raw, b.rawSig, b.unit) }); }
    }
    // 単位：比をとるので P・V は 1 と 2 で同じ単位ならそのまま。違えばそろえる。T は K
    for (const x of ['P', 'V', 'n']) if (s1[x] && s2[x] && s1[x].unit !== s2[x].unit) steps.push({ tex: `${x}_2=${fmt(s2[x].raw, s2[x].rawSig)}\\,${uTeX(s2[x].unit)}=${fmtMid(convert(s2[x].raw, s2[x].unit, s1[x].unit), s2[x].sig)}\\,${uTeX(s1[x].unit)}`, note: '変化前と変化後の単位をそろえる（比をとるので、同じ単位ならそのままでよい）', conv: true });
    for (const [st, sub] of [[s1, 1], [s2, 2]]) if (st.T && st.T.unit === 'C') steps.push({ tex: `T_${sub}=${fmt(st.T.raw, st.T.rawSig)}+273=${fmt(st.T.value, st.T.sig)}\\ \\mathrm K`, note: '温度は絶対温度に直す（比例するのは絶対温度）', conv: true });
    const u1 = (x) => (x === 'T' ? 'K' : s1[x].unit);
    const val1 = (x) => (x === 'T' ? s1.T.value : s1[x].raw);
    const val2 = (x) => (x === 'T' ? s2.T.value : convert(s2[x].raw, s2[x].unit, s1[x].unit));
    const sig = sigFor(ctx, [...Object.values(s1), ...Object.values(s2)]);
    // 法則を選ぶ段（練習で問う）
    const lawIdx = LAW_KEYS.indexOf(lawKey);
    steps.push({ tex: `\\text{一定：${L.keep}}\\ \\Longrightarrow\\ ${L.tex}`, note: `「${L.keep}」が一定なので${L.name}`, ask: { kind: 'choice', key: 'law', label: '使う法則（何が一定か）', options: LAW_KEYS.map(k => `${LAWS[k].name}（${LAWS[k].keep} 一定）`), value: lawIdx, whyWrong: Object.fromEntries(LAW_KEYS.map((k, i) => [i, `${LAWS[k].name}は「${LAWS[k].keep}」が一定のとき。問題文で変えていない量を探そう`])) } });
    // 求める量：x2 = x1 × Π（比）
    let num = val1(unk), texParts = [], alts = [];
    const factor = (x, inverse) => { const r = inverse ? val1(x) / val2(x) : val2(x) / val1(x); num *= r; texParts.push(inverse ? `\\dfrac{${fmtMid(val1(x), sig)}}{${fmtMid(val2(x), sig)}}` : `\\dfrac{${fmtMid(val2(x), sig)}}{${fmtMid(val1(x), sig)}}`); };
    // 比例・反比例：P と V は反比例、V と T・P と T・V と n は比例
    const rel = { P: { V: -1, T: 1 }, V: { P: -1, T: 1, n: 1 }, T: { P: 1, V: 1 }, n: { V: 1 } };
    for (const x of L.vars) if (x !== unk) factor(x, rel[unk][x] < 0);
    const xu = unk === 'T' ? 'K' : u1(unk);
    steps.push({ tex: `${unk}_2=${fmtMid(val1(unk), sig)}\\times${texParts.join('\\times')}=${fmtMid(num, sig)}\\ ${uTeX(xu)}`, note: unk === 'T' ? '求めた温度は K。℃ にするには −273' : '比例する量は分子に、反比例する量は分母に（大きくなるか小さくなるかで確かめる）',
      ask: { key: 'x2', label: `変化後の${VAR[unk][0]}（${unitLabel(xu)}）`, value: num, unit: xu, alts: [
        ...(L.vars.includes('T') && (s1.T?.unit === 'C' || s2.T?.unit === 'C') && unk !== 'T' ? [{ value: val1(unk) * L.vars.filter(x => x !== unk).reduce((a, x) => a * (x === 'T' ? (rel[unk].T < 0 ? s1.T.raw / s2.T.raw : s2.T.raw / s1.T.raw) : (rel[unk][x] < 0 ? val1(x) / val2(x) : val2(x) / val1(x))), 1), why: '温度を ℃ のまま比にした（比例するのは絶対温度）' }] : []),
        { value: val1(unk) * L.vars.filter(x => x !== unk).reduce((a, x) => a * (rel[unk][x] < 0 ? val2(x) / val1(x) : val1(x) / val2(x)), 1), why: '比を逆にした（比例と反比例の取り違え）' },
      ] } });
    if (!(num > 0) || !Number.isFinite(num)) return fail('計算できない組み合わせです');
    const res = [{ label: `変化後の${VAR[unk][0]}`, tex: unk === 'T' ? `${qTeX(num, sig, 'K')}\\ (= ${fmt(num - 273, Math.max(1, sig - 1))}\\ {}^\\circ\\mathrm C)` : qTeX(num, sig, xu), value: num, unit: xu, sig }];
    const warnings = [ambiguousNote([...Object.values(s1), ...Object.values(s2)], ctx)].filter(Boolean);
    if (unk === 'T' && num < 100) warnings.push('求めた温度が非常に低く、実際にはその前に凝縮します（理想気体としての計算）。');
    // グラフ
    let chart = null;
    if (lawKey === 'boyle' || lawKey === 'combined') {
      const k1 = val1('P') * val1('V'), k2 = (unk === 'P' ? num : val2('P')) * (unk === 'V' ? num : val2('V'));
      const Vs = [val1('V'), unk === 'V' ? num : val2('V')], Vmax = Math.max(...Vs) * 1.8;
      chart = { type: 'line', x: { label: '体積', unit: unitLabel(u1('V')), min: 0 }, y: { label: '圧力', unit: unitLabel(u1('P')), min: 0 },
        series: [{ name: lawKey === 'boyle' ? '温度一定（PV = 一定）' : '変化前の温度の等温線', pts: Array.from({ length: 40 }, (_, k) => { const x = Vmax * (0.12 + k * 0.88 / 39); return [x, k1 / x]; }) },
          ...(lawKey === 'combined' ? [{ name: '変化後の温度の等温線', pts: Array.from({ length: 40 }, (_, k) => { const x = Vmax * (0.12 + k * 0.88 / 39); return [x, k2 / x]; }), dash: true }] : [])],
        marks: [{ x: val1('V'), y: val1('P'), label: '変化前' }, { x: Vs[1], y: unk === 'P' ? num : val2('P'), label: '変化後' }], aria: '圧力と体積の関係' };
    } else if (lawKey === 'charles' || lawKey === 'gaylussac') {
      const Y = lawKey === 'charles' ? 'V' : 'P';
      const T2 = unk === 'T' ? num : s2.T.value, y2 = unk === Y ? num : val2(Y);
      const k = val1(Y) / s1.T.value;
      chart = { type: 'line', x: { label: '絶対温度', unit: 'K', min: 0 }, y: { label: VAR[Y][0], unit: unitLabel(u1(Y)), min: 0 },
        series: [{ name: `${VAR[Y][0]} ∝ 絶対温度（0 K へ延ばすと 0）`, pts: [[0, 0], [Math.max(s1.T.value, T2) * 1.3, k * Math.max(s1.T.value, T2) * 1.3]] }],
        marks: [{ x: s1.T.value, y: val1(Y), label: '変化前' }, { x: T2, y: y2, label: '変化後' }], vlines: [{ x: 273, label: '0 ℃' }], aria: `${VAR[Y][0]}と絶対温度の比例` };
    }
    return report({
      given, target: `変化後の${VAR[unk][0]}`,
      laws: [{ name: L.name, tex: L.tex, law: L.law }],
      conditions: [`一定：${L.keep}（${lawKey === 'combined' ? '容器の気体が出入りしない' : '変えていない量'}）`, '理想気体とみなす。温度は絶対温度（K）で比べる。', ...(lawKey === 'avogadro' ? ['同温・同圧では、気体の種類によらず体積は物質量に比例する。'] : [])],
      setup: [{ tex: L.tex, note: '変化前（1）と変化後（2）を並べる' }],
      why: `状態方程式 $PV=nRT$ で${L.keep}を一定にすると、${lawKey === 'boyle' ? '$PV=nRT$ が一定' : lawKey === 'charles' ? '$V/T=nR/P$ が一定' : lawKey === 'gaylussac' ? '$P/T=nR/V$ が一定' : lawKey === 'combined' ? '$PV/T=nR$ が一定' : '$V/n=RT/P$ が一定'}になる。どの法則も、状態方程式で一定の量を決めたものにすぎない。`,
      steps, units: '比をとる量（P・V・n）は、1 と 2 で同じ単位なら換算しなくてよい。温度だけは必ず K にする（℃ の比は意味がない：0 ℃ で割れなくなる）。',
      result: res,
      notes: ['答えの大小を確かめる：圧縮すれば圧力は大きく、温めれば体積（または圧力）は大きくなるはず。', `答えは有効数字 ${sig} 桁。`],
      warnings, chart,
    });
  },
  practice: {
    levels: [0, 1, 2, 3, 4],
    gen(level, R) {
      if (level === 0) {
        const [P1, V1, P2] = R.pick([['1.0×10^5', '6.0', '3.0×10^5'], ['2.0×10^5', '3.0', '5.0×10^4'], ['1.0×10^5', '10', '2.5×10^5']]);
        return { vals: { law: 'boyle', unk: 'V', P1, 'P1@u': 'Pa', V1, 'V1@u': 'L', P2, 'P2@u': 'Pa' }, prompt: `温度を一定に保ったまま、${P1} Pa で ${V1} L の気体の圧力を ${P2} Pa にした。体積は何 L になるか。`, asks: ['x2'] };
      }
      if (level === 1) {
        const [t1, V1, t2] = R.pick([['27', '3.0', '127'], ['127', '4.0', '27'], ['-73', '2.0', '27']]);
        return { vals: { law: 'charles', unk: 'V', V1, 'V1@u': 'L', T1: t1, 'T1@u': 'C', T2: t2, 'T2@u': 'C' }, prompt: `圧力を一定に保ったまま、${t1} ℃ で ${V1} L の気体を ${t2} ℃ にした。体積は何 L になるか。`, asks: ['x2'] };
      }
      if (level === 2) {
        return { vals: { law: 'combined', unk: 'V', P1: '1.0×10^5', 'P1@u': 'Pa', V1: R.pick(['2.0', '5.0', '3.0']), 'V1@u': 'L', T1: '27', 'T1@u': 'C', P2: R.pick(['2.0×10^5', '5.0×10^4']), 'P2@u': 'Pa', T2: R.pick(['127', '327', '-123']), 'T2@u': 'C' }, prompt: '', asks: ['x2'], auto: true };
      }
      // 3・4：状況から一定の量を読み取って法則を選ぶ
      const sc = R.pick([
        ['boyle', 'ピストン付きの容器に気体を閉じこめ、温度を保ったままゆっくり押し縮めた', { P1: '1.0×10^5', 'P1@u': 'Pa', V1: '600', 'V1@u': 'mL', V2: '150', 'V2@u': 'mL', unk: 'P' }, '圧力は何 Pa になるか'],
        ['gaylussac', '密閉した丈夫な容器（体積は変わらない）の気体を温めた', { P1: '1.0×10^5', 'P1@u': 'Pa', T1: '27', 'T1@u': 'C', T2: '87', 'T2@u': 'C', unk: 'P' }, '圧力は何 Pa になるか'],
        ['charles', '大気圧のもとで、なめらかに動くピストン付きの容器の気体を冷やした', { V1: '500', 'V1@u': 'mL', T1: '27', 'T1@u': 'C', T2: '-33', 'T2@u': 'C', unk: 'V' }, '体積は何 mL になるか'],
        ['avogadro', '同じ温度・圧力のもとで、容器に同じ気体を追加した', { V1: '2.0', 'V1@u': 'L', n1: '0.10', 'n1@u': 'mol', n2: '0.25', 'n2@u': 'mol', unk: 'V' }, '体積は何 L になるか'],
      ]);
      if (level === 4) {
        return { vals: { law: 'combined', unk: 'T', P1: '101.3', 'P1@u': 'kPa', V1: '400', 'V1@u': 'mL', T1: '27', 'T1@u': 'C', P2: '2.0×10^5', 'P2@u': 'Pa', V2: '0.30', 'V2@u': 'L' }, prompt: '27 ℃・101.3 kPa で 400 mL の気体を、気体の出入りがないまま 2.0×10⁵ Pa・0.30 L にした。何 ℃ になったか（求めた K から ℃ に直して確かめよう）。どの量が一定か、単位がそろっているかも確かめる。', asks: ['law', 'x2'] };
      }
      return { vals: { law: sc[0], ...sc[2] }, prompt: `${sc[1]}。${sc[3]}。まず、変わらない量から使う法則を選べ。`, asks: ['law', 'x2'] };
    },
  },
};

// =====================================================================================
// partial：混合気体・分圧・水上置換
// =====================================================================================
const PMODE = { mix: '混合気体の分圧（成分の量から）', back: '分圧から成分の量を求める', water: '水上置換で捕集した気体' };
const RFIELD = { key: 'Rc', type: 'number', label: '気体定数 R（Pa·L/(K·mol)、問題文にあれば）', optional: true, help: '空欄なら 8.31×10^3' };
const SOLUBLE = new Set(['NH3', 'HCl', 'HF', 'SO2', 'NO2', 'Cl2', 'H2S', 'CO2']);
const partial = {
  id: 'partial', theme: 'gas-mix', name: '混合気体・分圧・水上置換',
  goal: '全圧と分圧・モル分率の関係から、混合気体の成分や捕集した気体の量を求める',
  defaults: { mode: 'water', formula: 'H2', Pt: '1.013×10^5', 'Pt@u': 'Pa', t: '27', 't@u': 'C', V: '415', 'V@u': 'mL', pw: '', 'pw@u': 'kPa' },
  inputs(v) {
    const m = v.mode in PMODE ? v.mode : 'water';
    const base = [{ key: 'mode', type: 'select', label: '何を求める？', options: Object.entries(PMODE) }];
    if (m === 'water') return [...base,
      { key: 'formula', type: 'formula', label: '捕集した気体（化学式）' },
      { key: 'Pt', type: 'qty', label: '大気圧（容器内の全圧）', units: P_UNITS, help: '容器の内と外の水面をそろえたとき、容器内の全圧 = 大気圧' },
      { key: 't', type: 'qty', label: '水温（= 気体の温度）', units: T_UNITS },
      { key: 'V', type: 'qty', label: '捕集した気体の体積', units: V_UNITS },
      { key: 'pw', type: 'qty', label: 'その温度の水蒸気圧（問題文にあれば）', units: ['kPa', 'Pa', 'mmHg', 'hPa'], optional: true, help: '空欄なら CRC Handbook の値（5 ℃ ごと。あいだは補間）を使う' }, RFIELD];
    if (m === 'back') return [...base,
      { key: 'formula', type: 'formula', label: '成分（化学式）', optional: true },
      { key: 'Pi', type: 'qty', label: 'その成分の分圧', units: P_UNITS },
      { key: 'V', type: 'qty', label: '容器の体積', units: V_UNITS },
      { key: 't', type: 'qty', label: '温度', units: T_UNITS },
      { key: 'Pt', type: 'qty', label: '全圧（わかれば：モル分率も出す）', units: P_UNITS, optional: true }, RFIELD];
    const comps = ['A', 'B', 'C'].flatMap(k => [{ key: `f${k}`, type: 'formula', label: `成分 ${k}（化学式）`, optional: k === 'C' }, { key: `n${k}`, type: 'qty', label: `成分 ${k} の量`, units: ['mol', 'g', 'mmol'], optional: k === 'C' }]);
    return [...base, ...comps,
      { key: 'know', type: 'select', label: 'わかっている条件', options: [['VT', '容器の体積と温度'], ['Pt', '全圧']] },
      ...(v.know === 'Pt' ? [{ key: 'Pt', type: 'qty', label: '全圧', units: P_UNITS }] : [{ key: 'V', type: 'qty', label: '容器の体積', units: V_UNITS }, { key: 't', type: 'qty', label: '温度', units: T_UNITS }, RFIELD])];
  },
  compute(v, ctx) {
    const mode = v.mode in PMODE ? v.mode : 'water';
    const steps = [], given = [], warnings = [];
    // R：空欄なら 8.31×10³ Pa·L/(K·mol)。問題文が指定するとき（8.3×10³ など）はその値（v0.5.2）
    let R = 8.31e3, RT = '8.31\\times10^{3}', Rsig = null;
    if (!blank(v, 'Rc')) { const r = readR({ sys: 'custom', Rc: v.Rc }); if (r.error) return fail(r.error); R = r.S.R; RT = fmt(r.S.R, r.S.sig); Rsig = r.S.sig; }
    const laws = [{ name: 'ドルトンの分圧の法則', tex: 'P_{\\text{全}}=P_{\\mathrm A}+P_{\\mathrm B}+\\cdots', law: 'dalton-partial' }, { name: '分圧とモル分率', tex: 'P_{\\mathrm A}=P_{\\text{全}}\\times\\dfrac{n_{\\mathrm A}}{n_{\\text{全}}}', law: 'dalton-partial' }, { name: '気体の状態方程式', tex: 'P_{\\mathrm A}V=n_{\\mathrm A}RT', law: 'ideal-gas-law' }];
    const conds = ['混合気体の各成分は、ほかの成分がないかのように容器全体に広がる（理想気体）。分圧は、その成分だけが同じ体積・温度で示す圧力。'];
    if (mode === 'water') {
      const Pt = PRES(v, 'Pt', '大気圧'); if (Pt.error) return fail(Pt.error);
      const T = TEMP(v, 't', '水温'); if (T.error) return fail(T.error);
      const V = VOL(v, 'V', '体積'); if (V.error) return fail(V.error);
      const tC = T.value - 273;
      let Pw, pwFrom;
      if (!blank(v, 'pw')) { const w = readQty(v.pw, v['pw@u'] || 'kPa', { label: '水蒸気圧', dim: 'pressure' }); if (w.error) return fail(w.error); Pw = w; pwFrom = '問題文の値'; }
      else {
        const r = waterVaporPressure(tC);
        if (!r) return fail(`水温 ${fmt(tC, 3)} ℃ の水蒸気圧は表（0〜100 ℃）にありません。問題文の値を入れてください`);
        Pw = { value: r.P, raw: r.P / 1000, unit: 'kPa', sig: 3, rawSig: 3, dp: Math.floor(Math.log10(r.P)) - 2 };
        pwFrom = r.exact ? `表の値（${SOURCES[WATER_VP.source]}）` : `表の値を補間（${SOURCES[WATER_VP.source]}。5 ℃ ごとの値のあいだを ln P と 1/T の直線で補間した近似。1 ℃ ごとの表と比べて 0.03 % 以内）`;
      }
      if (Pw.value >= Pt.value) return fail('水蒸気圧が大気圧以上になっています。この温度では水が沸騰していて、水上置換で気体を集められません');
      kelvinStep(steps, T);
      if (Pt.unit !== 'Pa') steps.push({ tex: `P_{\\text{全}}=${fmt(Pt.raw, Pt.rawSig)}\\,${uTeX(Pt.unit)}=${fmtMid(Pt.value, Pt.sig)}\\ \\mathrm{Pa}`, conv: true });
      if (V.unit !== 'L') steps.push({ tex: `V=${fmt(V.raw, V.rawSig)}\\,${uTeX(V.unit)}=${fmtMid(V.value, V.sig)}\\ \\mathrm L`, conv: true });
      const Pg = Pt.value - Pw.value;
      const sigP = sigAfterAdd(Pg, [Pt.dp, Pw.dp]) || 3;
      steps.push({ tex: `P_{\\text{気体}}=P_{\\text{全}}-P_{\\ce{H2O}}=${fmtMid(Pt.value, Pt.sig)}-${fmtMid(Pw.value, 3)}=${fmtMid(Pg, sigP)}\\ \\mathrm{Pa}`, note: `捕集した気体には水蒸気が飽和している。水蒸気圧 ${fmt(Pw.value / 1000, 3)} kPa は${pwFrom}。引き算なので、桁は位でそろえる`, ask: { key: 'Pg', label: '捕集した気体の分圧（Pa）', value: Pg, unit: 'Pa', alts: [{ value: Pt.value, why: '水蒸気圧を差し引いていない' }, { value: Pt.value + Pw.value, why: '水蒸気圧を足した（引くべきところ）' }] } });
      const sig = Math.min(sigFor(ctx, [V, T]), sigP);
      const n = Pg * V.value / (R * T.value);
      steps.push({ tex: `n=\\dfrac{P_{\\text{気体}}V}{RT}=\\dfrac{${fmtMid(Pg, sig)}\\times${fmtMid(V.value, sig)}}{${RT}\\times${fmtMid(T.value, sig)}}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: '捕集した気体の物質量', value: n, unit: 'mol', alts: [{ value: Pt.value * V.value / (R * T.value), why: '水蒸気圧を差し引いていない（全圧で計算した）' }, { value: Pg * V.value / (R * tC), why: '温度を ℃ のまま代入した' }] } });
      const res = [{ label: '気体の分圧', tex: `${qTeX(Pg, sig, 'Pa')} = ${qTeX(Pg / 1000, sig, 'kPa')}`, value: Pg, unit: 'Pa', sig }, { label: '物質量', tex: qTeX(n, sig, 'mol'), value: n, unit: 'mol', sig }];
      let M = null;
      if (!blank(v, 'formula')) {
        M = molar(v.formula, ctx); if (M.error) return fail(M.error);
        steps.push({ tex: `m=nM=${fmtMid(n, sig)}\\times${cleanFloat(M.M)}=${fmtMid(n * M.M, sig)}\\ \\mathrm g` });
        res.push({ label: '質量', tex: qTeX(n * M.M, sig, 'g'), value: n * M.M, unit: 'g', sig });
        if (SOLUBLE.has(v.formula.trim())) warnings.push(`${v.formula} は水によく溶ける（または一部溶ける）ので、水上置換で集めると量が少なく出ます。ふつうは${v.formula.trim() === 'NH3' ? '上方置換' : '下方置換'}で集めます。`);
      }
      const V0 = n * 22.4;
      res.push({ label: '標準状態での体積（乾燥）', tex: `${qTeX(V0 * 1000, sig, 'mL')}`, value: V0 * 1000, unit: 'mL', sig });
      warnings.push(...[ambiguousNote([Pt, V], ctx)].filter(Boolean));
      return report({
        given: [{ label: '気体', tex: blank(v, 'formula') ? '\\text{—}' : ceTeX(v.formula) }, { label: '大気圧', tex: qTeX(Pt.raw, Pt.rawSig, Pt.unit) }, { label: '水温', tex: qTeX(T.raw, T.rawSig, T.unit) }, { label: '体積', tex: qTeX(V.raw, V.rawSig, V.unit) }, { label: '水蒸気圧', tex: `${fmt(Pw.value / 1000, 3)}\\ \\mathrm{kPa}\\ (\\text{${pwFrom.startsWith('問題') ? '問題文' : '表'}})` }],
        target: '捕集した気体（乾燥した気体）の分圧と物質量',
        laws, conditions: [...conds, '容器の内と外の水面の高さをそろえると、容器内の全圧 = 大気圧になる（そろえないときは水柱の分を補正する）。', '捕集した気体は、その水温の水蒸気で飽和している。気体は水にほとんど溶けないとする。'],
        setup: [{ tex: 'P_{\\text{気体}}=P_{\\text{全}}-P_{\\ce{H2O}},\\quad n=\\dfrac{P_{\\text{気体}}V}{RT}' }],
        why: '容器の中には、集めた気体と水蒸気が混ざっている。ドルトンの法則で全圧は分圧の和なので、水蒸気の分圧（その温度の飽和蒸気圧）を引いたものが、集めた気体の分圧。状態方程式に使うのはこの分圧。',
        steps, units: `圧力は Pa、体積は L にそろえて $R=${RT}$ を使う。水蒸気圧が kPa で与えられたら Pa に直してから引く。`,
        result: res,
        notes: ['水蒸気圧は温度で大きく変わる（25 ℃ で約 3.2 kPa、50 ℃ で約 12 kPa）。問題文の値があればそれを使う。', '引き算 $P_{\\text{全}}-P_{\\ce{H2O}}$ の答えの桁は、位の粗い方にそろえる。'],
        warnings,
        chart: { type: 'stack', total: Pt.value / 1000, unit: 'kPa', segments: [{ name: `${blank(v, 'formula') ? '集めた気体' : v.formula}`, value: Pg / 1000 }, { name: '水蒸気', value: Pw.value / 1000 }] },
      });
    }
    if (mode === 'back') {
      const Pi = PRES(v, 'Pi', '分圧'); if (Pi.error) return fail(Pi.error);
      const V = VOL(v, 'V', '体積'); if (V.error) return fail(V.error);
      const T = TEMP(v, 't', '温度'); if (T.error) return fail(T.error);
      let Pt = null;
      if (!blank(v, 'Pt')) { Pt = PRES(v, 'Pt', '全圧'); if (Pt.error) return fail(Pt.error); if (Pt.value < Pi.value) return fail('分圧が全圧より大きくなっています（分圧は全圧以下）'); }
      const sig = sigFor(ctx, [Pi, V, T, Pt].filter(Boolean));
      kelvinStep(steps, T);
      for (const [Q, nm] of [[Pi, 'P_{\\mathrm A}'], [Pt, 'P_{\\text{全}}']]) if (Q && Q.unit !== 'Pa') steps.push({ tex: `${nm}=${fmt(Q.raw, Q.rawSig)}\\,${uTeX(Q.unit)}=${fmtMid(Q.value, Q.sig)}\\ \\mathrm{Pa}`, conv: true });
      if (V.unit !== 'L') steps.push({ tex: `V=${fmt(V.raw, V.rawSig)}\\,${uTeX(V.unit)}=${fmtMid(V.value, V.sig)}\\ \\mathrm L`, conv: true });
      const n = Pi.value * V.value / (R * T.value);
      steps.push({ tex: `n_{\\mathrm A}=\\dfrac{P_{\\mathrm A}V}{RT}=\\dfrac{${fmtMid(Pi.value, sig)}\\times${fmtMid(V.value, sig)}}{${RT}\\times${fmtMid(T.value, sig)}}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, note: '分圧と容器全体の体積を使う（その成分も容器全体に広がっている）', ask: { key: 'n', label: '成分の物質量', value: n, unit: 'mol', alts: [{ value: Pi.value * V.value / (R * (T.value - 273)), why: '温度を ℃ のまま代入した' }] } });
      const res = [{ label: '成分の物質量', tex: qTeX(n, sig, 'mol'), value: n, unit: 'mol', sig }];
      if (!blank(v, 'formula')) { const M = molar(v.formula, ctx); if (M.error) return fail(M.error); res.push({ label: '成分の質量', tex: qTeX(n * M.M, sig, 'g'), value: n * M.M, unit: 'g', sig }); }
      if (Pt) { const x = Pi.value / Pt.value; steps.push({ tex: `x_{\\mathrm A}=\\dfrac{P_{\\mathrm A}}{P_{\\text{全}}}=${fmtMid(x, sig)}`, note: 'モル分率 = 分圧 ÷ 全圧', ask: { key: 'x', label: 'モル分率', value: x, unit: '' } }); res.push({ label: 'モル分率', tex: fmt(x, sig), value: x, unit: '', sig }, { label: '全物質量', tex: qTeX(n / x, sig, 'mol'), value: n / x, unit: 'mol', sig }); }
      return report({
        given: [{ label: '分圧', tex: qTeX(Pi.raw, Pi.rawSig, Pi.unit) }, { label: '体積', tex: qTeX(V.raw, V.rawSig, V.unit) }, { label: '温度', tex: qTeX(T.raw, T.rawSig, T.unit) }, ...(Pt ? [{ label: '全圧', tex: qTeX(Pt.raw, Pt.rawSig, Pt.unit) }] : [])],
        target: '成分の物質量（とモル分率）', laws, conditions: conds,
        setup: [{ tex: 'n_{\\mathrm A}=\\dfrac{P_{\\mathrm A}V}{RT}' }],
        why: '分圧は「その成分だけが容器全体を占めたときの圧力」なので、分圧・容器の体積・温度で状態方程式が成り立つ。',
        steps, units: `圧力は Pa、体積は L、温度は K で $R=${RT}$。`, result: res,
        notes: ['分圧の比 = 物質量の比 = モル分率の比（同じ容器・同じ温度だから）。'], warnings: [ambiguousNote([Pi, V], ctx)].filter(Boolean),
      });
    }
    // mix
    const comps = [];
    for (const k of ['A', 'B', 'C']) {
      if (blank(v, `f${k}`) && blank(v, `n${k}`)) continue;
      if (blank(v, `f${k}`) || blank(v, `n${k}`)) return fail(`成分 ${k} の化学式と量の両方を入れてください`);
      const M = molar(v[`f${k}`], ctx); if (M.error) return fail(M.error);
      const a = q(v, `n${k}`, { label: `成分 ${k} の量`, dims: ['amount', 'mass'], unit: 'mol' }); if (a.error) return fail(a.error);
      const n = a.dim === 'mass' ? a.value / M.M : a.value;
      if (a.dim === 'mass') steps.push({ tex: `n_{\\ce{${v[`f${k}`]}}}=\\dfrac{${fmtMid(a.value, a.sig)}}{${cleanFloat(M.M)}}=${fmtMid(n, a.sig)}\\ \\mathrm{mol}`, ask: { key: `n${k}`, label: `${v[`f${k}`]} の物質量`, value: n, unit: 'mol', alts: [{ value: a.value, why: '質量（g）をそのまま物質量として使った' }] } });
      comps.push({ k, f: v[`f${k}`].trim(), a, n, M });
    }
    if (comps.length < 2) return fail('2 つ以上の成分を入れてください');
    const nt = comps.reduce((s, c) => s + c.n, 0);
    steps.push({ tex: `n_{\\text{全}}=${comps.map(c => fmtMid(c.n, 3)).join('+')}=${fmtMid(nt, 3)}\\ \\mathrm{mol}`, ask: { key: 'nt', label: '全物質量', value: nt, unit: 'mol' } });
    let Ptot, V = null, T = null, Ptq = null;
    if (v.know === 'Pt') { Ptq = PRES(v, 'Pt', '全圧'); if (Ptq.error) return fail(Ptq.error); Ptot = Ptq.value; }
    else {
      V = VOL(v, 'V', '体積'); if (V.error) return fail(V.error);
      T = TEMP(v, 't', '温度'); if (T.error) return fail(T.error);
      kelvinStep(steps, T);
      if (V.unit !== 'L') steps.push({ tex: `V=${fmt(V.raw, V.rawSig)}\\,${uTeX(V.unit)}=${fmtMid(V.value, V.sig)}\\ \\mathrm L`, conv: true });
      Ptot = nt * R * T.value / V.value;
      steps.push({ tex: `P_{\\text{全}}=\\dfrac{n_{\\text{全}}RT}{V}=\\dfrac{${fmtMid(nt, 3)}\\times${RT}\\times${fmtMid(T.value, 3)}}{${fmtMid(V.value, 3)}}=${fmtMid(Ptot, 3)}\\ \\mathrm{Pa}`, ask: { key: 'Pt', label: '全圧（Pa）', value: Ptot, unit: 'Pa', alts: [{ value: nt * R * (T.value - 273) / V.value, why: '温度を ℃ のまま代入した' }] } });
    }
    const sig = sigFor(ctx, [...comps.map(c => c.a), V, T, Ptq].filter(Boolean));
    const massTot = comps.reduce((s, c) => s + c.n * c.M.M, 0);
    const res = [{ label: '全圧', tex: `${qTeX(Ptot, sig, 'Pa')} = ${qTeX(Ptot / 1000, sig, 'kPa')}`, value: Ptot, unit: 'Pa', sig }];
    comps.forEach((c, i) => {
      const x = c.n / nt, Pi = Ptot * x;
      steps.push({ tex: `P_{\\ce{${c.f}}}=P_{\\text{全}}\\times\\dfrac{${fmtMid(c.n, sig)}}{${fmtMid(nt, sig)}}=${fmtMid(Pi, sig)}\\ \\mathrm{Pa}`, ask: i === 0 ? { key: 'P1', label: `${c.f} の分圧（Pa）`, value: Pi, unit: 'Pa', alts: [{ value: Ptot * c.n * c.M.M / massTot, why: '質量の割合で分けた（分圧の比は物質量の比）' }] } : null });
      res.push({ label: `${c.f} の分圧（モル分率 ${fmt(x, sig)}）`, tex: qTeX(Pi, sig, 'Pa'), value: Pi, unit: 'Pa', sig });
    });
    res.push({ label: '平均分子量', tex: fmt(massTot / nt, sig), value: massTot / nt, unit: '', sig });
    return report({
      given: [...comps.map(c => ({ label: `成分 ${c.k}`, tex: `${ceTeX(c.f)}\\ ${qTeX(c.a.raw, c.a.rawSig, c.a.unit)}` })), ...(Ptq ? [{ label: '全圧', tex: qTeX(Ptq.raw, Ptq.rawSig, Ptq.unit) }] : [{ label: '体積', tex: qTeX(V.raw, V.rawSig, V.unit) }, { label: '温度', tex: qTeX(T.raw, T.rawSig, T.unit) }])],
      target: '全圧・各成分の分圧・モル分率', laws, conditions: conds,
      setup: [{ tex: 'P_{\\text{全}}=\\dfrac{n_{\\text{全}}RT}{V},\\quad P_i=P_{\\text{全}}\\times\\dfrac{n_i}{n_{\\text{全}}}' }],
      why: '理想気体では、圧力は分子の種類によらず物質量だけで決まる。だから全圧は全物質量で決まり、各成分は物質量の割合（モル分率）だけ全圧を分け持つ。',
      steps, units: '分圧の比は物質量の比。質量の比ではない（質量で与えられたら、まず物質量に直す）。', result: res,
      notes: ['分圧の和が全圧になることを確かめよう（検算）。', '平均分子量は全質量 ÷ 全物質量。空気（約 28.8）より大きい気体は空気より重い。'],
      warnings: [ambiguousNote([...comps.map(c => c.a), V].filter(Boolean), ctx)].filter(Boolean),
      chart: { type: 'stack', total: Ptot / 1000, unit: 'kPa', segments: comps.map(c => ({ name: c.f, value: Ptot * c.n / nt / 1000 })) },
    });
  },
  practice: {
    levels: [1, 2, 3, 4],
    gen(level, R) {
      if (level === 1) {
        const [A, B, nA, nB] = R.pick([['N2', 'O2', '0.40', '0.10'], ['H2', 'N2', '0.30', '0.10'], ['CH4', 'O2', '0.10', '0.30']]);
        return { vals: { mode: 'mix', fA: A, nA, 'nA@u': 'mol', fB: B, nB, 'nB@u': 'mol', fC: '', nC: '', know: 'Pt', Pt: '1.0×10^5', 'Pt@u': 'Pa' }, prompt: `${A} ${nA} mol と ${B} ${nB} mol の混合気体の全圧は 1.0×10⁵ Pa。${A} の分圧を求めよ。`, asks: ['nt', 'P1'] };
      }
      if (level === 2) {
        const [A, B, mA, mB] = R.pick([['N2', 'O2', '5.6', '3.2'], ['H2', 'CO2', '0.40', '8.8'], ['CH4', 'O2', '1.6', '6.4']]);
        return { vals: { mode: 'mix', fA: A, nA: mA, 'nA@u': 'g', fB: B, nB: mB, 'nB@u': 'g', fC: '', nC: '', know: 'VT', V: '10', 'V@u': 'L', t: '27', 't@u': 'C' }, prompt: `${A} ${mA} g と ${B} ${mB} g を 10 L の容器に入れ 27 ℃ にした。全圧と ${A} の分圧を求めよ。`, asks: ['nA', 'nB', 'nt', 'Pt', 'P1'] };
      }
      const t = R.pick(['20', '25', '30']), V = R.pick(['415', '249', '830']);
      const Ptk = R.pick(['101.3', '100.0']);
      const pw = { 20: '2.3', 25: '3.2', 30: '4.2' }[t];
      if (level === 3) return { vals: { mode: 'water', formula: 'H2', Pt: Ptk, 'Pt@u': 'kPa', t, 't@u': 'C', V, 'V@u': 'mL', pw, 'pw@u': 'kPa' }, prompt: `亜鉛と希硫酸から生じた水素を、${t} ℃・大気圧 ${Ptk} kPa のもとで水上置換により ${V} mL 捕集した（水面の高さはそろえた）。${t} ℃ の水蒸気圧は ${pw} kPa。水素の物質量を求めよ。`, asks: ['Pg', 'n'], sig: 3 };
      return { vals: { mode: 'water', formula: 'O2', Pt: Ptk, 'Pt@u': 'kPa', t, 't@u': 'C', V, 'V@u': 'mL', pw, 'pw@u': 'kPa' }, prompt: `過酸化水素の分解で生じた酸素を ${t} ℃・${Ptk} kPa で水上置換により ${V} mL 集めた（${t} ℃ の水蒸気圧 ${pw} kPa）。酸素の物質量を求め、それを生じた H₂O₂（2H₂O₂ → 2H₂O + O₂）の物質量も考えよう。`, asks: ['Pg', 'n'], sig: 3 };
    },
  },
};

// =====================================================================================
// gasvol：気体の反応と体積
// =====================================================================================
const gasvol = {
  id: 'gasvol', theme: 'gas-rxn', name: '気体の反応と体積（体積比）',
  goal: '同温・同圧では体積比 = 係数比。反応後の気体の体積（余る気体・生じる気体）を、体積のまま求める',
  defaults: { eq: '2H2 + O2 -> 2H2O', water: 'l', cond: 'same', v0: '30', 'v0@u': 'mL', v1: '20', 'v1@u': 'mL', T1: '27', 'T1@u': 'C', P1: '1.0×10^5', 'P1@u': 'Pa', T2: '127', 'T2@u': 'C', P2: '1.0×10^5', 'P2@u': 'Pa' },
  inputs(v) {
    const r = readEquation(v.eq || '');
    const base = [{ key: 'eq', type: 'equation', label: '化学反応式' }];
    if (r.error) return base;
    const sp = [...r.eq.left, ...r.eq.right];
    const hasW = sp.some(x => x.formula === 'H2O');
    const out = [...base];
    if (hasW) out.push({ key: 'water', type: 'select', label: '反応後の水（H₂O）', options: [['l', '液体（常温に戻した）'], ['g', '気体（100 ℃ 以上など）']] });
    out.push({ key: 'cond', type: 'select', label: '反応前と反応後の条件', options: [['same', '同温・同圧で比べる'], ['change', '温度・圧力が変わる']] });
    sp.forEach((x, i) => { if (i < r.eq.left.length && (isGas(x.formula) || (x.formula === 'H2O' && v.water === 'g'))) out.push({ key: `v${i}`, type: 'qty', label: `反応前の ${x.formula} の体積`, ce: x.formula, units: ['mL', 'L'], optional: true }); });
    if (v.cond === 'change') out.push({ key: 'T1', type: 'qty', label: '反応前の温度', units: T_UNITS }, { key: 'P1', type: 'qty', label: '反応前の圧力', units: P_UNITS }, { key: 'T2', type: 'qty', label: '反応後の温度', units: T_UNITS }, { key: 'P2', type: 'qty', label: '反応後の圧力', units: P_UNITS });
    return out;
  },
  compute(v, ctx) {
    const R0 = readEquation(v.eq || ''); if (R0.error) return { ...fail(R0.error), fix: R0.fix };
    const eq = R0.eq, sp = [...eq.left.map(x => ({ ...x, side: 'L' })), ...eq.right.map(x => ({ ...x, side: 'R' }))];
    const water = v.water === 'g' ? 'g' : 'l';
    const gas = sp.map(x => isGas(x.formula) || (x.formula === 'H2O' && water === 'g'));
    if (!gas.some(Boolean)) return fail('この反応式には（標準状態で）気体の物質がありません');
    const given = [{ label: '反応式', tex: eqTeX(eq) }], steps = [], warnings = [];
    const V0 = [];
    let unit = null;
    sp.forEach((x, i) => {
      if (i >= eq.left.length || !gas[i] || blank(v, `v${i}`)) return;
      const a = q(v, `v${i}`, { label: `${x.formula} の体積`, dim: 'volume', unit: 'mL' });
      if (a.error) { V0[i] = a; return; }
      V0[i] = a; unit = unit || a.unit;
      given.push({ label: `反応前の ${x.formula}`, tex: qTeX(a.raw, a.rawSig, a.unit) });
    });
    const bad = V0.find(a => a && a.error); if (bad) return fail(bad.error);
    const gl = V0.map((a, i) => (a ? i : -1)).filter(i => i >= 0);
    if (!gl.length) return fail('反応前の気体の体積を、少なくとも 1 つ入れてください');
    unit = unit || 'mL';
    const vu = (i) => convert(V0[i].raw, V0[i].unit, unit);
    if (gl.some(i => V0[i].unit !== unit)) steps.push({ tex: gl.map(i => `V_{\\ce{${sp[i].formula}}}=${fmtMid(vu(i), V0[i].sig)}\\ ${uTeX(unit)}`).join(',\\ '), note: '体積の単位をそろえる', conv: true });
    const sig = sigFor(ctx, gl.map(i => V0[i]));
    // 体積で反応表：ξ = min(V/ν)
    const nu = sp.map(x => x.coef);
    const ratios = gl.map(i => ({ i, r: vu(i) / nu[i] })).sort((a, b) => a.r - b.r);
    const xi = ratios[0].r;
    const lim = gl.length > 1 && ratios[1].r - ratios[0].r > 1e-12 * ratios[1].r ? ratios[0].i : null;
    steps.push({ tex: `\\text{同温・同圧：}\\ ${sp.filter((_, i) => gas[i]).map(x => `V_{\\ce{${x.formula}}}`).join(':')}=${sp.filter((_, i) => gas[i]).map(x => x.coef).join(':')}`, note: 'アボガドロの法則：同温・同圧では、体積の比 = 物質量の比 = 係数の比。だから物質量に直さず、体積のまま計算できる' });
    if (gl.length > 1) steps.push({ tex: ratios.map(({ i, r }) => `\\dfrac{V_{\\ce{${sp[i].formula}}}}{${nu[i]}}=${fmtMid(r, sig)}`).join(',\\quad '), note: lim != null ? `係数で割った値が最も小さい ${sp[lim].formula} を使い切る（限定反応物）` : 'ちょうど過不足なく反応する',
      ask: { kind: 'choice', key: 'lim', label: '使い切る気体（限定反応物）は？', options: [...gl.map(i => `$\\ce{${sp[i].formula}}$`), 'ちょうど過不足なく反応する'], value: lim == null ? gl.length : gl.indexOf(lim), whyWrong: Object.fromEntries(gl.map((i, k) => [k, `体積（量）の大小ではなく、係数で割った値で比べる`])) } });
    const rows = sp.map((x, i) => {
      if (!gas[i]) return null;
      const change = nu[i] * xi;
      const before = x.side === 'L' ? (V0[i] ? vu(i) : null) : 0;
      const after = x.side === 'L' ? (before == null ? null : before - change) : change;
      return { formula: x.formula, side: x.side, before, change, after: after != null && Math.abs(after) < 1e-9 * Math.max(1, change) ? 0 : after };
    });
    const R = rows.filter(Boolean);
    const unknownReac = R.some(r => r.side === 'L' && r.before == null);
    steps.push({ tex: iceTeX(eq, R, sig, '\\text{十分}').replace(/\(\\mathrm\{mol\}\)$/, `(${uTeX(unit)})`), note: `気体だけの反応表（体積、単位 ${unitLabel(unit)}）。${sp.some((x, i) => !gas[i]) ? `${sp.filter((x, i) => !gas[i]).map(x => x.formula).join('・')} は気体でないので体積に入れない。` : ''}` });
    const before = R.filter(r => r.side === 'L').reduce((a, r) => a + (r.before ?? 0), 0);
    const after = R.reduce((a, r) => a + (r.after ?? 0), 0);
    const prodGas = R.filter(r => r.side === 'R');
    const ask = { key: 'Vafter', label: `反応後の気体の体積の合計（${unitLabel(unit)}）`, value: after, unit,
      alts: [
        ...(sp.some(x => x.formula === 'H2O') && water === 'l' ? [{ value: after + nu[sp.findIndex(x => x.formula === 'H2O')] * xi, why: '液体の水を気体として体積に入れた' }] : []),
        ...(lim != null ? [{ value: R.reduce((a, r) => a + (r.side === 'L' ? Math.max(0, (r.before ?? 0) - nu[sp.findIndex(x => x.formula === r.formula)] * ratios[ratios.length - 1].r) : nu[sp.findIndex(x => x.formula === r.formula)] * ratios[ratios.length - 1].r), 0), why: '多い方（過剰な気体）を基準に反応量を決めた' }] : []),
        { value: before, why: '反応しても体積は変わらないとした（係数の和が変わる反応では体積も変わる）' },
      ] };
    if (!unknownReac) steps.push({ tex: `V_{\\text{後}}=${R.filter(r => (r.after ?? 0) > 0).map(r => fmtMid(r.after, sig)).join('+') || '0'}=${fmtMid(after, sig)}\\ ${uTeX(unit)}`, note: `反応後に残る気体と生じた気体の和。反応前は ${fmt(before, sig)} ${unitLabel(unit)}`, ask });
    const result = [];
    if (lim != null) result.push({ label: '限定反応物', tex: `\\ce{${sp[lim].formula}}`, value: null });
    R.forEach(r => { if ((r.after ?? 0) > 0) result.push({ label: `${r.formula}（${r.side === 'L' ? '残る' : '生じる'}）`, tex: qTeX(r.after, sig, unit), value: r.after, unit, sig }); });
    if (!unknownReac) result.push({ label: '反応後の気体の合計', tex: `${qTeX(after, sig, unit)}\\ (\\text{反応前 }${fmt(before, sig)}\\ ${uTeX(unit)})`, value: after, unit, sig });
    else warnings.push('体積がわからない反応物がある（十分にあるとした）ので、反応後の気体の合計は出せません。');
    // 温度・圧力の変化
    let changeT = null;
    if (v.cond === 'change' && !unknownReac) {
      const T1 = TEMP(v, 'T1', '反応前の温度'), P1 = PRES(v, 'P1', '反応前の圧力'), T2 = TEMP(v, 'T2', '反応後の温度'), P2 = PRES(v, 'P2', '反応後の圧力');
      const e = [T1, P1, T2, P2].find(x => x.error); if (e) return fail(e.error);
      kelvinStep(steps, T1); kelvinStep(steps, T2);
      const V2 = after * (P1.value / P2.value) * (T2.value / T1.value);
      steps.push({ tex: `V_{\\text{後}}'=${fmtMid(after, sig)}\\times\\dfrac{${fmtMid(P1.value, sig)}}{${fmtMid(P2.value, sig)}}\\times\\dfrac{${fmtMid(T2.value, sig)}}{${fmtMid(T1.value, sig)}}=${fmtMid(V2, sig)}\\ ${uTeX(unit)}`, note: '体積比で求めた反応後の気体（反応前の温度・圧力での体積）を、ボイル・シャルルの法則で反応後の条件に直す。物質量は反応後の気体の全物質量で一定', ask: { key: 'V2', label: `反応後の条件での体積（${unitLabel(unit)}）`, value: V2, unit, alts: [{ value: after * (P1.value / P2.value) * (T2.raw / T1.raw), why: '温度を ℃ のまま比にした' }] } });
      result.push({ label: '反応後の条件での体積', tex: qTeX(V2, sig, unit), value: V2, unit, sig });
      changeT = { T1, T2 };
      if (water === 'l' && T2.value >= 373) warnings.push('反応後が 100 ℃ 以上なら、水は気体として数えるのがふつうです（「反応後の水」を気体にする）。');
      if (water === 'g' && T2.value < 373) warnings.push(`反応後の温度 ${fmt(T2.value - 273, 3)} ℃ では水の一部が凝縮します（水蒸気の分圧は飽和蒸気圧まで）。ここでは水をすべて気体として計算しています（発展：飽和蒸気圧で場合分け）。`);
    }
    if (water === 'g' && v.cond !== 'change' && sp.some(x => x.formula === 'H2O')) warnings.push('水を気体として数えるのは、比べる温度で水がすべて気体のとき（100 ℃ 以上、または水蒸気の分圧が飽和蒸気圧以下のとき）だけです。常温に戻すなら「液体」を選びます。');
    if (water === 'l' && sp.some(x => x.formula === 'H2O')) warnings.push('液体の水の体積は気体に比べて無視できる。ただし実際には、その温度の飽和蒸気圧の分だけ水蒸気が残る（発展。問題文に指定があればそれに従う）。');
    return report({
      given, target: '反応後に残る気体・生じる気体の体積と、気体の合計',
      laws: [{ name: '気体反応の法則（ゲイ＝リュサック。アボガドロの法則で説明される）', tex: 'V_{\\mathrm A}:V_{\\mathrm B}=a:b\\quad(\\text{同温・同圧})', law: 'gas-reaction' }, ...(v.cond === 'change' ? [{ name: 'ボイル・シャルルの法則', tex: '\\dfrac{P_1V_1}{T_1}=\\dfrac{P_2V_2}{T_2}', law: 'boyle-charles' }] : [])],
      conditions: ['体積比 = 係数比 は、反応に関わる気体を同温・同圧で比べたときだけ成り立つ。', '液体・固体（ここでは ' + (sp.filter((x, i) => !gas[i]).map(x => x.formula).join('・') || 'なし') + '）は体積に入れない。', '理想気体とみなす。温度・圧力が違えば、状態方程式（またはボイル・シャルルの法則）で直す。'],
      setup: [{ tex: 'V_{\\text{反応した}}=\\text{係数}\\times\\xi,\\quad \\xi=\\min\\dfrac{V_{\\text{反応前}}}{\\text{係数}}' }],
      why: '同温・同圧では、気体の体積は物質量に比例する（アボガドロの法則）。だから反応式の係数の比は、反応する気体の体積の比でもある。物質量に直してから計算しても同じ答えになるが、体積のまま進めれば 22.4 L/mol も状態方程式も要らない。',
      steps, units: `体積の単位（${unitLabel(unit)}）のまま計算できる（比だから）。温度・圧力が変わるときだけ K と同じ単位の圧力にそろえる。`,
      result,
      notes: ['検算：反応前の気体の合計から、係数の和の変化（気体の分だけ）× ξ を引くと、反応後の合計になる。', '燃焼の問題で「反応後に乾燥させた（水を除いた）」「常温に戻した」とあれば、水は気体に入れない。'],
      warnings,
      chart: { type: 'bars', unit: unitLabel(unit), rows: R.map(r => ({ name: r.formula, before: r.before ?? 0, after: r.after ?? 0, limiting: lim != null && sp[lim].formula === r.formula, side: r.side, afterText: r.after == null ? '十分' : `${Number(r.after.toPrecision(3))} ${unitLabel(unit)}` })) },
    });
  },
  practice: {
    levels: [2, 3, 4],
    gen(level, R) {
      if (level === 2) {
        const [a, b] = R.pick([['30', '20'], ['40', '10'], ['20', '20'], ['50', '30']]);
        return { vals: { eq: '2H2 + O2 -> 2H2O', water: 'l', cond: 'same', v0: a, 'v0@u': 'mL', v1: b, 'v1@u': 'mL' }, prompt: `水素 ${a} mL と酸素 ${b} mL を混ぜて点火し、反応後にもとの温度・圧力（常温）に戻した。使い切る気体を選び、反応後の気体の体積を求めよ。`, asks: ['lim', 'Vafter'] };
      }
      const [eqs, f, k] = R.pick([['CH4 + 2O2 -> CO2 + 2H2O', 'メタン', 2], ['C3H8 + 5O2 -> 3CO2 + 4H2O', 'プロパン', 5], ['2CO + O2 -> 2CO2', '一酸化炭素', 0.5], ['C2H4 + 3O2 -> 2CO2 + 2H2O', 'エチレン', 3]]);
      const a = R.pick([10, 20]), b = a * k * R.pick([1.5, 2, 3]);
      const vals = { eq: eqs, water: 'l', cond: 'same', v0: String(a), 'v0@u': 'mL', v1: String(b), 'v1@u': 'mL', T1: '27', 'T1@u': 'C', P1: '1.0×10^5', 'P1@u': 'Pa', T2: '127', 'T2@u': 'C', P2: '1.0×10^5', 'P2@u': 'Pa' };
      if (level === 3) return { vals, prompt: `${f} ${a} mL と酸素 ${b} mL を混ぜて完全燃焼させ、もとの温度・圧力（常温）に戻した。反応後の気体の体積の合計を求めよ（水は液体）。`, asks: ['lim', 'Vafter'] };
      return { vals: { ...vals, cond: 'change', water: 'g' }, prompt: `27 ℃・1.0×10⁵ Pa で ${f} ${a} mL と酸素 ${b} mL を混ぜて完全燃焼させたのち、127 ℃・1.0×10⁵ Pa にした（水はすべて気体）。反応後の気体の体積を、まず 27 ℃ のときの体積で求め、次に 127 ℃ に直せ。`, asks: ['lim', 'Vafter', 'V2'] };
    },
  },
};

export const TOOLS = [idealgas, gaslaw, partial, gasvol];
