// Phase 2：物質量・化学量論の計算ツール（画面を持たない。入力の文字列を受け取り、計算過程つきの結果を返す）
//   mole    質量・物質量・粒子数・気体の体積の換算
//   stoich  化学反応式と量的関係（限定反応物・過剰反応物・反応後の量・逆算）
//   yield   反応率・収率・純度
//   conc    濃度の換算（質量パーセント・モル濃度・質量モル濃度）
//   prep    溶液の調製（はかり取る質量。水和物も）
//   dilute  希釈・混合
//   mixture 混合物の組成（2成分の連立方程式）
import { readQty, report, fail, fmt, fmtMid, qTeX, sigOfInputs, CONST, uTeX, convTeX, rng, strSig, unitLabel, cleanFloat, parseNum } from './core.js';
import { molarMass, parseFormula, parseEquation, balanceCheck, balance, eqTeX, ceTeX } from './chem.js';

export const FILE_VERSION = '0.6.0';

// 標準状態で気体の物質（高校化学で出るもの）。これ以外で体積を求めたときは注意を出す
export const GASES = new Set(['H2', 'O2', 'N2', 'Cl2', 'F2', 'CO2', 'CO', 'NH3', 'CH4', 'C2H6', 'C3H8', 'C4H10', 'C2H4', 'C3H6', 'C2H2', 'HCl', 'HF', 'H2S', 'SO2', 'NO', 'NO2', 'N2O', 'He', 'Ne', 'Ar', 'Kr', 'O3', 'HCHO', 'CH3Cl']);
export const isGas = (f) => GASES.has(String(f).replace(/\s|\((g)\)/g, ''));

// 有効数字：設定（2・3）か、与えられた数値の桁数の最小（auto）
export function sigFor(ctx, given) {
  if (ctx && Number.isInteger(ctx.sig)) return ctx.sig;
  const s = given.filter(g => g && Number.isFinite(g.sig)).map(g => g.sig);
  return s.length ? sigOfInputs(...s) : 3;
}
// 「200」のように桁数があいまいな入力への注意。あいまいな入力が答えの桁数を決めているときだけ出す
export function ambiguousNote(given, ctx) {
  if (ctx && Number.isInteger(ctx.sig)) return null;
  const g = given.filter(x => x && Number.isFinite(x.sig));
  const amb = g.filter(x => x.ambiguous);
  if (!amb.length) return null;
  const all = sigOfInputs(...g.map(x => x.sig));
  const clear = g.filter(x => !x.ambiguous);
  if (clear.length && sigOfInputs(...clear.map(x => x.sig)) === all) return null;
  return `「${amb.map(x => `${x.raw}`).join('」「')}」は小数点がないので有効数字の桁数があいまいです（ここでは書いた数字をすべて有効として ${all} 桁で答えています）。問題文の指定があれば、上の「有効数字」で選んでください。`;
}
export const molar = (f, ctx) => {
  const r = molarMass(f, ctx.table);
  if (!r.ok) return { error: `化学式「${f}」：${r.error}` };
  return r;
};
// モル質量の計算の TeX（内訳）：M = 12 + 16×2 = 44
export function mTeX(r) {
  const terms = r.parts.map(p => (p.n === 1 ? `${p.m}` : `${p.m}\\times${p.n}`)).join('+');
  return `${terms}=${cleanFloat(r.M)}`;
}
export const approxNote = (r) => (r.approx && r.approx.length ? `${r.approx.join('・')} は高校の原子量の表にないので、図鑑の原子量を小数第1位で使いました。` : null);

// 量（質量・物質量・粒子数・標準状態の気体の体積）を物質量にする。{ n, tex, why }
export function toMol(q, M, formula) {
  const dim = q.dim;
  if (dim === 'amount') return { n: q.value, tex: null };
  if (dim === 'mass') return { n: q.value / M, tex: `n=\\dfrac{m}{M}=\\dfrac{${fmtMid(q.value, q.sig)}\\,\\mathrm g}{${cleanFloat(M)}\\,\\mathrm{g/mol}}`, law: 'mole-def' };
  if (dim === 'count') return { n: q.value / CONST.NA.v, tex: `n=\\dfrac{N}{N_{\\mathrm A}}=\\dfrac{${fmtMid(q.value, q.sig)}}{6.02\\times10^{23}\\,/\\mathrm{mol}}`, law: 'avogadro' };
  if (dim === 'volume') return { n: q.value / CONST.Vm.v, tex: `n=\\dfrac{V}{22.4\\,\\mathrm{L/mol}}=\\dfrac{${fmtMid(q.value, q.sig)}\\,\\mathrm L}{22.4\\,\\mathrm{L/mol}}`, law: 'molar-volume', gasOnly: !isGas(formula) };
  throw new Error('量の種類が違います');
}
const KIND_UNITS = { mass: ['g', 'mg', 'kg'], amount: ['mol', 'mmol'], count: ['個'], volume: ['L', 'mL'] };
const KIND_NAME = { mass: '質量', amount: '物質量', count: '粒子の数', volume: '気体の体積（標準状態）' };

// 単位の換算を計算過程に入れる（入力が mL なら L に直す一行）
export function convStep(steps, q, base) {
  if (!q || !q.unit || q.unit === base) return;
  const c = convTeX(q.raw, q.unit, base, q.rawSig ?? q.sig, q.sig);
  if (c) steps.push({ tex: c.tex, note: `単位をそろえる（${unitLabel(q.unit)} → ${unitLabel(base)}：$${c.note}$）`, conv: true });
}
export const BASE_OF = { mass: 'g', amount: 'mol', volume: 'L', count: '個', conc: 'mol/L', density: 'g/mL', ratio: 'frac', molal: 'mol/kg', pressure: 'Pa', temp: 'K', energy: 'J', specHeat: 'J/(g·K)', molarHeat: 'J/(mol·K)', heatCap: 'J/K', molarEnergy: 'kJ/mol', tempDiff: 'dK' };

// 入力を読む（qty）：vals[key] と vals[key+'@u']。dims を渡すと、単位から量の種類を決める
export function q(vals, key, spec) {
  const u = vals[key + '@u'] || spec.unit;
  const dim = spec.dims ? (spec.dims.find(d => KIND_UNITS[d] && KIND_UNITS[d].includes(u)) || spec.dims[0]) : spec.dim;
  const r = readQty(vals[key], u, { ...spec, dim });
  if (r.error) return r;
  return { ...r, dim, key };
}
export const blank = (vals, key) => !String(vals[key] ?? '').trim();

// =====================================================================================
// mole：質量・物質量・粒子数・気体の体積
// =====================================================================================
const mole = {
  id: 'mole', theme: 'mole', name: '質量・物質量・粒子数・気体の体積',
  goal: '1つの量から、物質量を通してほかの量を求める',
  defaults: { formula: 'CO2', kind: 'mass', q: '8.8', 'q@u': 'g' },
  inputs: (v) => [
    { key: 'formula', type: 'formula', label: '物質（化学式）', help: '例：H2O、CO2、CuSO4·5H2O、Ca(OH)2' },
    { key: 'kind', type: 'select', label: 'わかっている量', options: [...Object.entries(KIND_NAME), ['soln', '水溶液（モル濃度×体積）']], clears: ['q', 'c'] },
    ...(v.kind === 'soln'
      ? [{ key: 'c', type: 'qty', label: 'モル濃度', units: ['mol/L', 'mmol/L'] }, { key: 'q', type: 'qty', label: '水溶液の体積', units: ['mL', 'L'] }]
      : [{ key: 'q', type: 'qty', label: KIND_NAME[v.kind] || '量', units: KIND_UNITS[v.kind] || ['g'] }]),
  ],
  compute(v, ctx) {
    const M = molar(v.formula, ctx); if (M.error) return fail(M.error);
    const soln = v.kind === 'soln';   // v0.5.4（G1）：水溶液は n = cV
    const kind = soln ? 'amount' : v.kind in KIND_UNITS ? v.kind : 'mass';
    let g, Cs = null, Vs = null;
    if (soln) {
      Cs = q(v, 'c', { label: 'モル濃度', dim: 'conc', unit: 'mol/L' }); if (Cs.error) return fail(Cs.error);
      Vs = q(v, 'q', { label: '水溶液の体積', dim: 'volume', unit: 'mL' }); if (Vs.error) return fail(Vs.error);
      g = { dim: 'amount', value: Cs.value * Vs.value, sig: Math.min(Cs.sig, Vs.sig), raw: Cs.value * Vs.value, unit: 'mol' };
    } else { g = q(v, 'q', { label: KIND_NAME[kind], dims: [kind], unit: KIND_UNITS[kind][0] }); if (g.error) return fail(g.error); }
    const sig = sigFor(ctx, soln ? [Cs, Vs] : [g]);
    const steps = [];
    const f = v.formula.trim();
    steps.push({ tex: `M=${mTeX(M)}\\ \\mathrm{g/mol}`, note: '化学式の原子量の和がモル質量（g/mol）。1 mol あたりの質量', ask: { key: 'M', label: 'モル質量', value: M.M, unit: 'g/mol' } });
    if (soln) { convStep(steps, Vs, 'L'); convStep(steps, Cs, 'mol/L'); }
    else convStep(steps, g, BASE_OF[kind]);
    const c = soln ? { n: g.value, tex: `n=cV=${fmtMid(Cs.value, sig)}\\,\\mathrm{mol/L}\\times${fmtMid(Vs.value, sig)}\\,\\mathrm L` } : toMol(g, M.M, f);
    const n = c.n;
    if (c.tex) steps.push({ tex: `${c.tex}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, note: '物質量は、どの量からもまずここを通る', ask: { key: 'n', label: '物質量', value: n, unit: 'mol' } });
    const m = n * M.M, N = n * CONST.NA.v, V = n * CONST.Vm.v;
    if (kind !== 'mass') steps.push({ tex: `m=nM=${fmtMid(n, sig)}\\times${cleanFloat(M.M)}=${fmtMid(m, sig)}\\ \\mathrm g`, ask: { key: 'm', label: '質量', value: m, unit: 'g' } });
    if (kind !== 'count') steps.push({ tex: `N=nN_{\\mathrm A}=${fmtMid(n, sig)}\\times6.02\\times10^{23}=${fmtMid(N, sig)}\\ \\text{個}`, ask: { key: 'N', label: '粒子の数', value: N, unit: '個' } });
    if (kind !== 'volume') steps.push({ tex: `V=n\\times22.4=${fmtMid(n, sig)}\\times22.4=${fmtMid(V, sig)}\\ \\mathrm L`, note: isGas(f) ? '標準状態（0 ℃，1.013×10⁵ Pa）の気体' : '気体だとしたときの値（下の注意）', ask: isGas(f) ? { key: 'V', label: '標準状態での体積', value: V, unit: 'L' } : null });
    // 原子の数（化学式 1 個に含まれる原子の数 × 分子の数）
    const atoms = Object.entries(M.formula.atoms);
    const warnings = [ambiguousNote(soln ? [Cs, Vs] : [g], ctx), approxNote(M)].filter(Boolean);
    if (kind === 'volume' && c.gasOnly) warnings.push(`${f} は標準状態（0 ℃）で気体ではないので、22.4 L/mol は使えません（液体・固体の体積は密度から求めます）。ここでは仮に気体として計算しています。水溶液の体積なら、「わかっている量」で「水溶液（モル濃度×体積）」を選んでください。`);
    return report({
      given: [soln ? { label: '水溶液', tex: `${ceTeX(f)}\\ ${qTeX(Cs.raw, Cs.sig, Cs.unit)}\\times${qTeX(Vs.raw, Vs.sig, Vs.unit)}` } : { label: `${KIND_NAME[kind]}`, tex: `${ceTeX(f)}\\ ${qTeX(g.raw, g.sig, g.unit)}` }],
      target: `${ceTeX(f)} の物質量と、それを通して質量・粒子の数・気体の体積`,
      laws: [
        { name: '物質量の定義', tex: 'n=\\dfrac{m}{M}=\\dfrac{N}{N_{\\mathrm A}}', law: 'mole-def' },
        { name: 'アボガドロ定数', tex: 'N_{\\mathrm A}=6.02\\times10^{23}\\,/\\mathrm{mol}', law: 'avogadro', card: 'constants' },
        { name: '標準状態の気体のモル体積', tex: 'V=n\\times22.4\\,\\mathrm{L/mol}', law: 'molar-volume', card: 'constants' },
      ],
      why: '1 mol は粒子 $6.02\\times10^{23}$ 個の集まり。原子量は ${}^{12}\\mathrm C$ を 12 としたときの相対質量なので、1 mol の質量（g）は化学式の原子量の和に等しい。気体は種類によらず、同温・同圧・同体積に同数の分子を含む（アボガドロの法則）ので、標準状態では 1 mol が 22.4 L になる。',
      steps,
      units: '$\\mathrm g\\div\\mathrm{g/mol}=\\mathrm{mol}$、$\\mathrm{mol}\\times\\mathrm{/mol}=$ 個（数）、$\\mathrm{mol}\\times\\mathrm{L/mol}=\\mathrm L$。単位も分数のように約分できる。',
      result: [
        { label: '物質量', tex: qTeX(n, sig, 'mol'), value: n, unit: 'mol', sig },
        { label: '質量', tex: qTeX(m, sig, 'g'), value: m, unit: 'g', sig },
        { label: '粒子の数', tex: `${fmt(N, sig)}\\ \\text{個}`, value: N, unit: '個', sig },
        ...(isGas(f) || kind === 'volume' ? [{ label: '体積（標準状態）', tex: qTeX(V, sig, 'L'), value: V, unit: 'L', sig }] : []),
        ...(atoms.length > 1 || atoms[0][1] > 1 ? [{ label: '含まれる原子', tex: atoms.map(([el, k]) => `\\ce{${el}}\\ ${fmt(n * k, sig)}\\,\\mathrm{mol}`).join(',\\ '), value: null }] : []),
      ],
      notes: [
        `答えは有効数字 ${sig} 桁（${ctx && Number.isInteger(ctx.sig) ? '設定' : '与えられた数値の桁数の最小'}）。途中の値は 1 桁多く残して計算した。`,
        isGas(f) ? '22.4 L/mol は 0 ℃・1.013×10⁵ Pa（標準状態）のときだけ。温度・圧力が違えば、気体の状態方程式 $PV=nRT$ を使う。' : '体積を 22.4 L/mol で出せるのは気体だけ。',
        atoms.length > 1 || atoms[0][1] > 1 ? `化学式 1 個に原子が ${atoms.map(([el, k]) => `${el} ${k} 個`).join('・')} 含まれるので、原子の物質量は分子の物質量の その倍。` : null,
      ].filter(Boolean),
      warnings,
      chart: { type: 'line', x: { label: '物質量', unit: 'mol', min: 0 }, y: { label: '質量', unit: 'g', min: 0 },
        series: [{ name: `${f}（傾き = モル質量 ${cleanFloat(M.M)} g/mol）`, pts: [[0, 0], [Math.max(2 * n, 1e-9), Math.max(2 * n, 1e-9) * M.M]] }],
        marks: [{ x: n, y: m, label: `${fmt(n, sig).replace(/\\times10\^\{(-?\d+)\}/, 'e$1')} mol` }], aria: '物質量と質量の比例関係' },
      zukan: [...new Set(atoms.map(([el]) => el))].map(el => ({ href: `#zukan=elements/${el}`, label: `${el} の原子量・電子配置` })),
    });
  },
  practice: {
    levels: [0, 1, 2],
    gen(level, R) {
      if (level === 0) {
        const f = R.pick(['H2O', 'CO2', 'O2', 'NH3', 'CH4', 'NaCl', 'C6H12O6', 'CaCO3']);
        const n = R.pick([0.10, 0.20, 0.25, 0.50, 1.5, 2.0, 0.40]);
        const M = { H2O: 18, CO2: 44, O2: 32, NH3: 17, CH4: 16, NaCl: 58.5, C6H12O6: 180, CaCO3: 100 }[f];
        const mass = strSig(n * M, 2);
        return { vals: { formula: f, kind: 'mass', q: mass, 'q@u': 'g' }, prompt: `${f} ${mass} g について、モル質量・物質量・含まれる${['NaCl', 'CaCO3'].includes(f) ? '粒子（組成式 ' + f + ' を 1 個と数える）' : '分子'}の数を求めよ。`, asks: ['M', 'n', 'N'] };
      }
      if (level === 1) {
        const f = R.pick(['O2', 'CO2', 'NH3', 'N2', 'CH4', 'H2']);
        const mL = R.pick(['112', '224', '336', '560', '448', '896']);
        return { vals: { formula: f, kind: 'volume', q: mL, 'q@u': 'mL' }, prompt: `標準状態で ${mL} mL の ${f} の物質量と質量を求めよ（mL を L に直すところに注意）。`, asks: ['M', 'n', 'm'], sig: 3 };
      }
      const f = R.pick(['CO2', 'O2', 'NH3', 'SO2']);
      const k = R.pick(['3.0', '1.2', '9.0', '4.5', '1.5']);
      return { vals: { formula: f, kind: 'count', q: `${k}×10^23`, 'q@u': '個' }, prompt: `${f} 分子 ${k}×10²³ 個の物質量・質量・標準状態での体積を求めよ。`, asks: ['n', 'M', 'm', 'V'] };
    },
  },
};

// =====================================================================================
// stoich：化学反応式と量的関係
// =====================================================================================
// v0.5.4（G1）：物質ごとの「量の種類」。種類が単位の候補を決める（気体の体積と水溶液の体積は別の欄）
export const SP_KIND = { mass: '質量', amount: '物質量', gas: '気体の体積（標準状態）', soln: '水溶液（モル濃度×体積）' };
const SP_UNITS = { mass: ['g', 'mg', 'kg'], amount: ['mol', 'mmol'], gas: ['L', 'mL'], soln: ['mL', 'L'] };
const CONC_UNITS = ['mol/L', 'mmol/L'];
// 水溶液としてもよく出る気体（体積を気体として計算したときに、水溶液の可能性を知らせる）
const AQ_GASES = new Set(['HCl', 'NH3', 'HBr', 'HI', 'H2S']);
// 種類：a{i}k があればそれ。なければ単位から推定（v0.5.3 までの保存データ・入力との互換）
export function speciesKind(v, i) {
  const k = v[`a${i}k`];
  if (k in SP_KIND) return k;
  const u = v[`a${i}@u`];
  if (u === 'L' || u === 'mL') return null;   // 体積の意味（気体か水溶液か）は推定しない。選ぶまで計算しない（v0.5.4 の見直し）
  if (u === 'mol' || u === 'mmol') return 'amount';
  return 'mass';
}
const VOL_UNSET = ['L', 'mL'];
function speciesInputs(eq, v = {}) {
  return [...eq.left.map((x, i) => ({ x, i, side: 'L' })), ...eq.right.map((x, i) => ({ x, i: eq.left.length + i, side: 'R' }))]
    .flatMap(({ x, i, side }) => {
      const k = speciesKind(v, i);
      const who = `${side === 'L' ? '反応物' : '生成物'} ${x.formula}`;
      const help = side === 'L' ? '反応前の量（わかるものだけ）' : (eq.left.length ? '生じた量（実際に得た量を入れると収率を計算）' : '');
      const sel = { key: `a${i}k`, type: 'select', label: `${who}：量の種類`, options: Object.entries(SP_KIND), value: k, clears: [`a${i}`, `a${i}c`] };
      if (k == null) return [sel, { key: `a${i}`, type: 'qty', label: who, ce: x.formula, units: VOL_UNSET, optional: true, help: '体積の意味を選んでください：「気体の体積（標準状態）」か「水溶液（モル濃度×体積）」か。選ぶまで計算しません' }];
      if (k === 'soln') return [sel,
        { key: `a${i}c`, type: 'qty', label: `${who} のモル濃度`, ce: x.formula, units: CONC_UNITS, optional: true, help: '水溶液のモル濃度（体積とあわせて n = cV）' },
        { key: `a${i}`, type: 'qty', label: `${who} の水溶液の体積`, ce: x.formula, units: SP_UNITS.soln, optional: true, help }];
      return [sel, { key: `a${i}`, type: 'qty', label: who, ce: x.formula, units: SP_UNITS[k], optional: true, help }];
    });
}
// 物質 i の量を読む。{ g }（g は dim・value（mol に直す前の値）・sig・raw…）か { error }。空欄なら null
function readSpecies(v, i, x) {
  const k = speciesKind(v, i);
  if (k === 'soln') {
    const hasV = !blank(v, `a${i}`), hasC = !blank(v, `a${i}c`);
    if (!hasV && !hasC) return null;
    if (!hasV || !hasC) return { error: `${x.formula}：水溶液の量は、モル濃度と体積の両方を入れてください（濃度か体積を求める計算はまだありません）` };
    const C = q(v, `a${i}c`, { label: `${x.formula} のモル濃度`, dim: 'conc', unit: 'mol/L' }); if (C.error) return C;
    const V = q(v, `a${i}`, { label: `${x.formula} の水溶液の体積`, dim: 'volume', unit: 'mL' }); if (V.error) return V;
    if (!CONC_UNITS.includes(C.unit) || !SP_UNITS.soln.includes(V.unit)) return { error: `${x.formula}：水溶液の濃度と体積の単位を確かめてください` };
    const n = C.value * V.value;
    return { g: { dim: 'soln', value: n, sig: Math.min(C.sig, V.sig), raw: null, unit: 'mol', C, V, ambiguous: C.ambiguous || V.ambiguous, parts: [C, V] } };
  }
  if (blank(v, `a${i}`)) return null;
  if (k == null) return { error: `${x.formula}：体積 ${v[`a${i}`]} ${unitLabel(v[`a${i}@u`])} が気体の体積（標準状態）か水溶液の体積かを、量の種類で選んでください（気体なら 22.4 L/mol、水溶液ならモル濃度 × 体積で物質量にします）` };
  const u = v[`a${i}@u`] || SP_UNITS[k][0];
  if (!SP_UNITS[k].includes(u)) return { error: `${x.formula}：単位 ${unitLabel(u)} は「${SP_KIND[k]}」の単位ではありません` };
  const g = q(v, `a${i}`, { label: x.formula, dim: k === 'gas' ? 'volume' : k, unit: u, allowZero: x.side === 'L' });
  return g.error ? g : { g };
}
// 反応式の欄の共通処理：読めない・つり合わないときはエラー（係数の候補つき）
export function readEquation(text) {
  const eq = parseEquation(text);
  if (!eq.ok) return { error: `反応式：${eq.error}` };
  const bc = balanceCheck(eq);
  if (!bc.ok) {
    const b = balance(eq);
    const why = Object.entries(bc.diff).map(([el, d]) => `${el} が${d > 0 ? '右辺' : '左辺'}に ${Math.abs(d)} 個多い`).concat(bc.charge ? [`電荷が${bc.charge > 0 ? '右辺' : '左辺'}で ${Math.abs(bc.charge)} 多い`] : []).join('、');
    return { error: `反応式がつり合っていません（${why}）。${b.ok ? '係数を求めると下のようになります。' : b.error}`, fix: b.ok ? eqTeX(eq, b.coefs).replace(/^\\ce\{|\}$/g, '') : null };
  }
  return { eq };
}
// 反応表（反応前・変化量・反応後）の TeX
export function iceTeX(eq, rows, sig, unknownText = '\\text{十分}') {
  const head = rows.map(r => `\\ce{${r.formula}}`).join(' & ');
  const cell = (v) => (v == null ? unknownText : fmtMid(v, sig));
  const ch = rows.map(r => (r.change == null ? '' : `${r.side === 'L' ? '-' : '+'}${fmtMid(Math.abs(r.change), sig)}`)).join(' & ');
  return `\\begin{array}{l|${'c'.repeat(rows.length)}} & ${head}\\\\ \\hline \\text{反応前} & ${rows.map(r => cell(r.before)).join(' & ')}\\\\ \\text{変化量} & ${ch}\\\\ \\text{反応後} & ${rows.map(r => cell(r.after)).join(' & ')} \\end{array}\\ (\\mathrm{mol})`;
}

const stoich = {
  id: 'stoich', theme: 'stoich', name: '化学反応式と量的関係',
  goal: '反応する量・生じる量・残る量を、係数の比から求める',
  defaults: { eq: '2H2 + O2 -> 2H2O', a0: '4.0', 'a0@u': 'g', a1: '16', 'a1@u': 'g', yield: '' },
  inputs(v) {
    const r = readEquation(v.eq || '');
    const base = [{ key: 'eq', type: 'equation', label: '化学反応式', help: '例：2H2 + O2 -> 2H2O（係数がわからなければ係数なしで書く。つり合う係数の候補を出します）' }];
    if (r.error) return base;
    return [...base, ...speciesInputs(r.eq, v), { key: 'yield', type: 'qty', label: '収率（わかっていれば）', units: ['%'], optional: true, help: '空欄なら 100 %（反応が完全に進む）' }];
  },
  compute(v, ctx) {
    const R0 = readEquation(v.eq || '');
    if (R0.error) return { ...fail(R0.error), fix: R0.fix };
    const eq = R0.eq;
    const sp = [...eq.left.map(x => ({ ...x, side: 'L' })), ...eq.right.map(x => ({ ...x, side: 'R' }))];
    const Ms = [];
    for (const x of sp) {
      if (x.electron) return fail('電子 e⁻ を含む式（半反応式）は、このツールでは扱いません。酸化還元のツール（準備中）を使ってください');
      const r = molar(x.formula, ctx); if (r.error) return fail(r.error); Ms.push(r);
    }
    const given = [], errors = [];
    sp.forEach((x, i) => {
      const r = readSpecies(v, i, x);
      if (!r) return;
      if (r.error) errors.push(r.error); else given[i] = r.g;
    });
    let Y = null;
    if (!blank(v, 'yield')) {
      const y = readQty(v.yield, '%', { label: '収率', dim: 'ratio', max: 1, maxMsg: '収率は 100 % 以下です（100 % をこえたら、生成物が乾いていない・不純物を含むなどの実験の誤り）' });
      if (y.error) errors.push(y.error); else Y = y;
    }
    if (errors.length) return fail(errors);
    const gl = given.map((g, i) => (g ? i : -1)).filter(i => i >= 0);
    if (!gl.length) return fail('少なくとも1つの物質の量を入れてください');
    const sigIn = given.filter(Boolean).flatMap(g => g.parts || [g]);   // 水溶液は濃度と体積の両方の桁数
    const sig = sigFor(ctx, [...sigIn, Y]);
    const steps = [];
    const warnings = [ambiguousNote([...sigIn, Y], ctx), ...Ms.map(approxNote)].filter(Boolean);
    // 1. わかっている量を物質量に
    const n0 = [];
    for (const i of gl) {
      const g = given[i], x = sp[i];
      if (g.dim === 'soln') {   // G1：水溶液は n = cV
        convStep(steps, g.V, 'L'); convStep(steps, g.C, 'mol/L');
        n0[i] = g.value;
        steps.push({ tex: `\\ce{${x.formula}}:\\ n=cV=${fmtMid(g.C.value, sig)}\\,\\mathrm{mol/L}\\times${fmtMid(g.V.value, sig)}\\,\\mathrm L=${fmtMid(g.value, sig)}\\ \\mathrm{mol}`, note: '水溶液の溶質の物質量は、モル濃度 × 溶液の体積（L）。体積は L に直してからかける', law: 'molarity',
          ask: { key: `n${i}`, label: `${x.formula} の物質量`, value: g.value, unit: 'mol', alts: [{ value: g.C.value * g.V.value * 1000, why: '体積を mL のままかけた（L に直していない）' }, { value: g.value / 22.4, why: '溶液の体積を気体の体積として 22.4 L/mol で割った' }] } });
        continue;
      }
      convStep(steps, g, BASE_OF[g.dim]);
      const c = toMol(g, Ms[i].M, x.formula);
      n0[i] = c.n;
      if (g.dim === 'mass') steps.push({ tex: `\\ce{${x.formula}}:\\ M=${cleanFloat(Ms[i].M)}\\,\\mathrm{g/mol},\\ ${c.tex}=${fmtMid(c.n, sig)}\\ \\mathrm{mol}`, note: '質量・体積は、まず物質量に直す（係数の比は物質量の比）', ask: { key: `n${i}`, label: `${x.formula} の物質量`, value: c.n, unit: 'mol', alts: [{ value: g.value, why: '質量（g）をそのまま物質量として使った（モル質量で割っていない）' }, { value: g.value * Ms[i].M, why: 'モル質量で割るところをかけた' }] } });
      else if (g.dim === 'volume') {
        steps.push({ tex: `\\ce{${x.formula}}:\\ ${c.tex}=${fmtMid(c.n, sig)}\\ \\mathrm{mol}`, ask: { key: `n${i}`, label: `${x.formula} の物質量`, value: c.n, unit: 'mol' } });
        if (c.gasOnly) warnings.push(`${x.formula} は標準状態で気体ではないので、体積から物質量は求められません（仮に気体として計算）。水溶液の体積なら、量の種類で「水溶液（モル濃度×体積）」を選んでください。`);
        else if (AQ_GASES.has(x.formula)) warnings.push(`${x.formula} の体積を、標準状態の気体の体積として 22.4 L/mol で計算しました。${x.formula === 'HCl' ? '塩酸' : x.formula === 'NH3' ? 'アンモニア水' : '水溶液'}の体積なら、量の種類で「水溶液（モル濃度×体積）」を選んでください。`);
      }
    }
    const reactGiven = gl.filter(i => sp[i].side === 'L');
    const prodGiven = gl.filter(i => sp[i].side === 'R');
    const nu = sp.map(x => x.coef);
    let xi, limiting = null, mode, actual = null;
    if (reactGiven.length) {
      mode = 'forward';
      // 2. 係数で割って比べる（反応式 1 組分の物質量 ξ）
      const ratios = reactGiven.map(i => ({ i, r: n0[i] / nu[i] }));
      ratios.sort((a, b) => a.r - b.r);
      xi = ratios[0].r;
      if (reactGiven.length > 1) {
        limiting = ratios[0].i;
        if (Math.abs(ratios[0].r - ratios[ratios.length - 1].r) / Math.max(ratios[ratios.length - 1].r, 1e-300) < 1e-9) limiting = null;
        const exact = limiting == null;
        // 質量で比べたときに「使い切る」ように見える物質（考えられる誤り）
        const byMass = reactGiven.map(i => ({ i, m: n0[i] * Ms[i].M })).sort((a, b) => a.m - b.m)[0].i;
        const byMol = reactGiven.map(i => ({ i, n: n0[i] })).sort((a, b) => a.n - b.n)[0].i;
        steps.push({ tex: ratios.map(({ i, r }) => `\\dfrac{n_{\\ce{${sp[i].formula}}}}{${nu[i]}}=${fmtMid(r, sig)}`).join(',\\quad '), note: exact ? '係数で割った値がすべて等しいので、ちょうど過不足なく反応する。' : `係数で割った値が最も小さい ${sp[ratios[0].i].formula} が先になくなる（限定反応物）。ほかは余る（過剰反応物）。`,
          ask: { kind: 'choice', key: 'lim', label: '使い切る物質（限定反応物）は？', options: [...reactGiven.map(i => `$\\ce{${sp[i].formula}}$`), 'ちょうど過不足なく反応する'], value: exact ? reactGiven.length : reactGiven.indexOf(ratios[0].i),
            whyWrong: Object.fromEntries(reactGiven.map((i, k) => [k, i === byMass && i !== byMol ? '考えられる原因：質量（g）の小さい方を選んだ。比べるのは「物質量 ÷ 係数」' : i === byMol ? '考えられる原因：物質量の小さい方を選んだ。係数で割ってから比べる' : '「物質量 ÷ 係数」がいちばん小さい物質を選ぶ'])) } });
      } else {
        steps.push({ tex: `\\dfrac{n_{\\ce{${sp[reactGiven[0]].formula}}}}{${nu[reactGiven[0]]}}=${fmtMid(xi, sig)}\\ \\mathrm{mol}`, note: 'ほかの反応物は十分にあるとして、この物質がすべて反応する' });
      }
      if (prodGiven.length) actual = prodGiven[0];
    } else {
      mode = 'backward';
      const i = prodGiven[0];
      const yv = Y ? Y.value : 1;
      xi = n0[i] / nu[i] / yv;
      steps.push({ tex: `\\dfrac{n_{\\ce{${sp[i].formula}}}}{${nu[i]}}${Y ? `\\div${fmtMid(yv, sig)}` : ''}=${fmtMid(xi, sig)}\\ \\mathrm{mol}`, note: `生じた ${sp[i].formula} から逆算する${Y ? '（収率で割る：実際に得た量は理論量 × 収率）' : ''}` });
    }
    const yv = mode === 'forward' && Y ? Y.value : 1;
    // 3. 反応表
    const rows = sp.map((x, i) => {
      const change = nu[i] * xi * (x.side === 'R' ? yv : 1);
      let before = x.side === 'L' ? (n0[i] ?? null) : 0;
      if (mode === 'backward' && x.side === 'L') before = change;   // 逆算：必要な量
      const after = x.side === 'L' ? (before == null ? null : before - change) : change;
      return { formula: x.formula, side: x.side, before, change, after: after != null && Math.abs(after) < 1e-12 * Math.max(1, change) ? 0 : after, M: Ms[i].M };
    });
    if (mode === 'forward' && Y && Y.value < 1) warnings.push('収率が 100 % 未満のとき、反応物の減り方は「生成物にならなかった分」の行方（副反応・回収の損失）によるので、ここでは反応物は理論どおり減るとしています。');
    steps.push({ tex: iceTeX(eq, rows, sig), note: `係数の比 ${nu.join(' : ')} = 変化量の比。反応物は減り（−）、生成物は増える（+）${mode === 'backward' ? '。逆算では、反応前の反応物はちょうど必要な量' : ''}` });
    // 4. 生成物・残る物質の質量
    const result = [];
    rows.forEach((r, i) => {
      if (r.side === 'R') {
        const m = r.after * r.M;
        const base = reactGiven.length ? (limiting ?? reactGiven[0]) : null;
        const ex = reactGiven.length > 1 ? reactGiven.find(j => j !== base) : null;
        const alts = base == null ? [] : [{ value: n0[base] * nu[base] / nu[i] * yv, why: `係数の比を逆にした（${sp[base].formula} : ${r.formula} = ${nu[base]} : ${nu[i]}）` }, ...(ex != null && limiting != null ? [{ value: n0[ex] * nu[i] / nu[ex] * yv, why: '余る方（過剰反応物）から生成物を計算した' }] : [])];
        const ask = mode === 'forward' ? { key: `p${i}`, label: `${r.formula} の生じる物質量`, value: r.after, unit: 'mol', alts } : null;
        steps.push({ tex: `\\ce{${r.formula}}:\\ ${fmtMid(r.after, sig)}\\,\\mathrm{mol}\\times${cleanFloat(r.M)}\\,\\mathrm{g/mol}=${fmtMid(m, sig)}\\ \\mathrm g${isGas(r.formula) ? `,\\quad ${fmtMid(r.after, sig)}\\times22.4=${fmtMid(r.after * 22.4, sig)}\\ \\mathrm L` : ''}`, ask: ask && i !== actual ? ask : null });
        if (mode === 'forward' && i !== actual) result.push({ label: `${r.formula}（生じる）`, tex: `${qTeX(r.after, sig, 'mol')} = ${qTeX(m, sig, 'g')}${isGas(r.formula) ? ` = ${qTeX(r.after * 22.4, sig, 'L')}（標準状態）` : ''}`, value: m, unit: 'g', sig });
      } else if (mode === 'forward' && r.before != null && i !== limiting && reactGiven.length > 1 && r.after > 0) {
        steps.push({ tex: `\\ce{${r.formula}}:\\ ${fmtMid(r.after, sig)}\\,\\mathrm{mol}\\times${cleanFloat(r.M)}=${fmtMid(r.after * r.M, sig)}\\ \\mathrm g`, note: '過剰反応物の残り', ask: { key: `r${i}`, label: `残る ${r.formula} の物質量`, value: r.after, unit: 'mol' } });
        result.push({ label: `${r.formula}（残る）`, tex: `${qTeX(r.after, sig, 'mol')} = ${qTeX(r.after * r.M, sig, 'g')}`, value: r.after * r.M, unit: 'g', sig });
      } else if (mode === 'backward' && r.side === 'L') {
        steps.push({ tex: `\\ce{${r.formula}}:\\ ${fmtMid(r.before, sig)}\\,\\mathrm{mol}\\times${cleanFloat(r.M)}=${fmtMid(r.before * r.M, sig)}\\ \\mathrm g`, note: '必要な反応物', ask: { key: `q${i}`, label: `必要な ${r.formula} の質量`, value: r.before * r.M, unit: 'g' } });
        result.push({ label: `${r.formula}（必要）`, tex: `${qTeX(r.before, sig, 'mol')} = ${qTeX(r.before * r.M, sig, 'g')}`, value: r.before * r.M, unit: 'g', sig });
      }
    });
    // v0.5.4（G2）：「必要量」と「実際に反応する量」を分ける
    //   量を与えていない反応物 → 必要量（与えた反応物がすべて反応するのに必要な量。問い d{i}）
    //   量を与えた反応物     → 実際に反応する量（はじめ − 反応 = 残り。問い c{i}）
    //   反応物を 2 つ与えて過不足があるとき → 過剰分（= 残る量）と、不足分（過不足なく反応させるのにあと必要な量。問い s{i}）
    if (mode === 'forward') {
      const exact = reactGiven.length > 1 && limiting == null;
      const givenNames = reactGiven.map(j => sp[j].formula).join('・');
      rows.forEach((r, i) => {
        if (r.side !== 'L') return;
        if (r.before == null) {
          steps.push({ tex: `\\ce{${r.formula}}:\\ \\text{必要量}=${nu[i]}\\times${fmtMid(xi, sig)}=${fmtMid(r.change, sig)}\\ \\mathrm{mol}`,
            note: `${r.formula} は量を入れていない。${limiting != null ? `限定反応物 ${sp[limiting].formula}` : givenNames} がすべて反応するのに必要な量（実際に加えた量ではない）`,
            ask: { key: `d${i}`, label: `必要な ${r.formula} の物質量`, value: r.change, unit: 'mol', alts: [{ value: r.change / nu[i] / nu[i], why: '係数でかけるところを割った' }] } });
          result.push({ label: `${r.formula}（必要量）`, value: r.change, unit: 'mol', sig,
            tex: `${qTeX(r.change, sig, 'mol')} = ${qTeX(r.change * r.M, sig, 'g')}（${givenNames} がすべて反応するのに必要な量）` });
          return;
        }
        const role = reactGiven.length === 1 ? 'すべて反応する（ほかの反応物は十分にあるとして）' : exact ? '過不足なし' : i === limiting ? '不足（使い切る）' : '過剰（残る）';
        steps.push({ tex: `\\ce{${r.formula}}:\\ \\text{反応する量}=${nu[i]}\\times${fmtMid(xi, sig)}=${fmtMid(r.change, sig)}\\ \\mathrm{mol},\\quad ${fmtMid(r.before, sig)}-${fmtMid(r.change, sig)}=${fmtMid(r.after, sig)}\\ \\mathrm{mol}\\ \\text{残る}`,
          note: `はじめの量 − 実際に反応する量 = 残る量（${role}）`,
          ask: { key: `c${i}`, label: `実際に反応する ${r.formula} の物質量`, value: r.change, unit: 'mol', alts: [{ value: r.before, why: 'はじめの量をそのまま反応した量とした（過剰な物質はすべては反応しない）' }].filter(a => Math.abs(a.value - r.change) > 1e-12 * Math.max(1, r.change)) } });
        result.push({ label: `${r.formula}（反応量）`, value: r.change, unit: 'mol', sig,
          tex: `はじめ ${qTeX(r.before, sig, 'mol')} − 反応 ${qTeX(r.change, sig, 'mol')} = 残り ${qTeX(r.after, sig, 'mol')}（${role}）` });
      });
      if (reactGiven.length === 2 && limiting != null) {
        const ex = reactGiven.find(j => j !== limiting);
        const need = n0[ex] / nu[ex] * nu[limiting], short = need - n0[limiting];
        steps.push({ tex: `\\ce{${sp[limiting].formula}}\\ \\text{の不足分}=\\dfrac{${fmtMid(n0[ex], sig)}}{${nu[ex]}}\\times${nu[limiting]}-${fmtMid(n0[limiting], sig)}=${fmtMid(short, sig)}\\ \\mathrm{mol}`,
          note: `過剰な ${sp[ex].formula} がすべて反応するには、${sp[limiting].formula} があと ${fmt(short, sig)} mol 必要（過剰分は ${sp[ex].formula} の残る量）`,
          ask: { key: `s${limiting}`, label: `${sp[limiting].formula} の不足分`, value: short, unit: 'mol' } });
        result.push({ label: `${sp[limiting].formula}（不足分）`, value: short, unit: 'mol', sig, tex: `${qTeX(short, sig, 'mol')}（過不足なく反応させるのに、あと必要な量）` });
        result.push({ label: `${sp[ex].formula}（過剰分）`, value: rows[ex].after, unit: 'mol', sig, tex: `${qTeX(rows[ex].after, sig, 'mol')}（反応せずに残る量）` });
      }
    }
    if (limiting != null) result.unshift({ label: '限定反応物', tex: `\\ce{${sp[limiting].formula}}`, value: null });
    // 実際に得た生成物の量から収率
    if (actual != null) {
      const theo = rows[actual].after / yv;
      const yy = n0[actual] / theo;
      steps.push({ tex: `\\text{収率}=\\dfrac{\\text{実際に得た量}}{\\text{理論量}}\\times100=\\dfrac{${fmtMid(n0[actual], sig)}}{${fmtMid(theo, sig)}}\\times100=${fmtMid(yy * 100, sig)}\\ \\%`, note: '理論量：限定反応物がすべて反応したときに生じる量', ask: { key: 'Y', label: '収率', value: yy * 100, unit: '%' } });
      result.push({ label: '収率', tex: `${fmt(yy * 100, sig)}\\ \\%`, value: yy * 100, unit: '%', sig });
      if (yy > 1.0005) return fail(`得た ${sp[actual].formula} が理論量（${fmt(theo, 3)} mol）より多く、収率が 100 % をこえます。量か反応式を確かめてください`);
      if (Y) warnings.push('収率を入れ、生成物の量も入れたので、生成物の量から収率を計算し直しました（入れた収率は使っていません）。');
    }
    const notes = [
      '化学反応式の係数の比は、反応する（生じる）物質量の比。質量の比ではない。',
      limiting != null ? `${sp[limiting].formula} を使い切った時点で反応は止まる。生成物の量は、限定反応物から計算する（多い方から計算すると、ないはずの反応物まで使ったことになる）。` : null,
      rows.some(r => r.side === 'R' && isGas(r.formula)) ? '気体の体積は標準状態（0 ℃・1.013×10⁵ Pa）での値。' : null,
      eq.reversible ? '可逆反応は完全には進まない。ここでは完全に進んだとしたときの量（化学平衡のツールで、どこまで進むかを扱う予定）。' : null,
    ].filter(Boolean);
    return report({
      given: [{ label: '反応式', tex: eqTeX(eq) }, ...gl.map(i => ({ label: sp[i].side === 'L' ? '反応物' : '生成物', tex: `\\ce{${sp[i].formula}}\\ ${given[i].dim === 'soln' ? `${qTeX(given[i].C.raw, given[i].C.sig, given[i].C.unit)}\\times${qTeX(given[i].V.raw, given[i].V.sig, given[i].V.unit)}` : qTeX(given[i].raw, given[i].sig, given[i].unit)}` })), ...(Y ? [{ label: '収率', tex: `${fmt(Y.raw, Y.sig)}\\,\\%` }] : [])],
      target: mode === 'forward' ? `反応後に${limiting != null ? '残る物質・' : ''}生じる物質の量${actual != null ? 'と収率' : ''}` : '生成物を得るのに必要な反応物の量',
      laws: [
        { name: '化学反応式の量的関係', tex: 'n_{\\mathrm A}:n_{\\mathrm B}=a:b\\quad(a\\mathrm A+b\\mathrm B\\to\\cdots)', law: 'mass-conservation' },
        { name: '物質量の定義', tex: 'n=\\dfrac{m}{M}', law: 'mole-def' },
        ...(gl.some(i => given[i].dim === 'soln') ? [{ name: 'モル濃度', tex: 'n=cV', law: 'molarity' }] : []),
        ...(gl.some(i => given[i].dim === 'volume') || rows.some(r => r.side === 'R' && isGas(r.formula)) ? [{ name: '標準状態の気体のモル体積', tex: '22.4\\,\\mathrm{L/mol}', law: 'molar-volume' }] : []),
      ],
      why: '反応式は「粒子が何個ずつ組みかわるか」を表す。係数 2 : 1 : 2 は、粒子の数の比、つまり物質量の比。原子は生じも消えもしない（質量保存の法則）ので、反応物の質量の合計と生成物の質量の合計は等しくなる。',
      steps,
      units: '比べるのはいつも物質量（mol）。質量（g）どうしを係数の比で比べてはいけない。最後に $\\mathrm{mol}\\times\\mathrm{g/mol}=\\mathrm g$ で質量に戻す。',
      result, notes, warnings,
      chart: { type: 'bars', rows: rows.map((r) => ({ name: r.formula, before: r.before ?? 0, after: r.after ?? 0, limiting: limiting != null && sp[limiting].formula === r.formula, side: r.side, afterText: r.after == null ? '十分' : `${Number(r.after.toPrecision(3))} mol${limiting != null && sp[limiting].formula === r.formula ? '（使い切る）' : ''}` })) },
      massCheck: (() => {
        if (mode !== 'forward' || reactGiven.length < eq.left.length) return null;   // 反応物がすべてわかるときだけ質量保存を確かめる
        const mb = rows.filter(r => r.side === 'L').reduce((a, r) => a + (r.before ?? 0) * r.M, 0);
        const ma = rows.reduce((a, r) => a + (r.after ?? 0) * r.M, 0);
        return { before: mb, after: ma };
      })(),
    });
  },
  practice: {
    levels: [0, 1, 2, 3, 4],
    genGas(eqs, ri, n, Mof) {
      const eq = parseEquation(eqs);
      const sp = [...eq.left, ...eq.right];
      const vals = { eq: eqs, yield: '' };
      sp.forEach((_, i) => { vals[`a${i}`] = ''; vals[`a${i}@u`] = 'g'; });
      vals[`a${ri}`] = strSig(n * Mof(sp[ri].formula), 2);
      const gp = sp.findIndex((x, i) => i >= eq.left.length && isGas(x.formula));
      return { vals, prompt: `${eqs.replace('->', '→')} で、${sp[ri].formula} ${vals[`a${ri}`]} g が完全に反応したとき、生じる ${sp[gp].formula} の物質量を求めよ（標準状態での体積も確かめよう）。`, asks: [`n${ri}`, `p${gp}`] };
    },
    gen(level, R) {
      const set = [
        ['2H2 + O2 -> 2H2O', 0, 2, [0.5, 1.0, 2.0, 0.25]],
        ['CH4 + 2O2 -> CO2 + 2H2O', 0, 2, [0.10, 0.20, 0.50]],
        ['2Mg + O2 -> 2MgO', 0, 2, [0.10, 0.20, 0.30]],
        ['CaCO3 -> CaO + CO2', 0, 1, [0.10, 0.20, 0.050]],
        ['Zn + 2HCl -> ZnCl2 + H2', 0, 3, [0.10, 0.20, 0.050]],
        ['2NaHCO3 -> Na2CO3 + H2O + CO2', 0, 3, [0.10, 0.20]],
      ];
      const [eqs, ri, pi, ns] = R.pick(set);
      const eq = parseEquation(eqs);
      const sp = [...eq.left, ...eq.right];
      const Mof = (f) => ({ H2: 2, O2: 32, H2O: 18, CH4: 16, CO2: 44, Mg: 24, MgO: 40, CaCO3: 100, CaO: 56, Zn: 65, HCl: 36.5, ZnCl2: 136, NaHCO3: 84, Na2CO3: 106 }[f]);
      const n = R.pick(ns);
      const vals = { eq: eqs, yield: '' };
      sp.forEach((_, i) => { vals[`a${i}`] = ''; vals[`a${i}@u`] = 'g'; });
      if (level === 0) {
        vals[`a${ri}`] = strSig(n * Mof(sp[ri].formula), 2);
        return { vals, prompt: `${eqs.replace('->', '→')} で、${sp[ri].formula} ${vals[`a${ri}`]} g が完全に反応すると、${sp[pi].formula} は何 mol・何 g 生じるか。`, asks: [`n${ri}`, `p${pi}`] };
      }
      if (level === 1) {
        // 気体が生じる反応だけ
        const gset = set.filter(x => parseEquation(x[0]).right.some(y => isGas(y.formula)));
        const [e1, r1, , ns1] = R.pick(gset);
        return this.genGas(e1, r1, R.pick(ns1), Mof);
      }
      if (level === 3) {
        // 3：逆算（ほしい生成物の量と収率から、必要な原料）
        const [e3, ri3, pi3, Mp, Mr] = R.pick([['CaCO3 -> CaO + CO2', 0, 1, 56, 100], ['2NaHCO3 -> Na2CO3 + H2O + CO2', 0, 1, 106, 84], ['2Mg + O2 -> 2MgO', 0, 2, 40, 24]]);
        const e = parseEquation(e3), s3 = [...e.left, ...e.right];
        const v3 = { eq: e3 };
        s3.forEach((_, i) => { v3[`a${i}`] = ''; v3[`a${i}@u`] = 'g'; });
        const np = R.pick([0.10, 0.20, 0.50]), yp = R.pick(['80', '90', '75']);
        v3[`a${pi3}`] = strSig(np * Mp, 2); v3.yield = yp;
        return { vals: v3, prompt: `${e3.replace('->', '→')} で、${s3[pi3].formula} を ${v3[`a${pi3}`]} g 得たい。収率が ${yp} % のとき、必要な ${s3[ri3].formula} は何 g か（収率で割るのか、かけるのかを考えよう）。`, asks: [`n${pi3}`, `q${ri3}`] };
      }
      if (level === 4) {
        // 4：過不足 + 実際に得た量から収率（複数の条件）
        const [e4, Ms4] = R.pick([['2H2 + O2 -> 2H2O', [2, 32, 18]], ['2Mg + O2 -> 2MgO', [24, 32, 40]], ['Zn + 2HCl -> ZnCl2 + H2', [65, 36.5, 136, 2]]]);
        const e = parseEquation(e4), s4 = [...e.left, ...e.right];
        const v4 = { eq: e4, yield: '' };
        s4.forEach((_, i) => { v4[`a${i}`] = ''; v4[`a${i}@u`] = 'g'; });
        const nA = R.pick([0.20, 0.40]), ratio = R.pick([0.5, 0.75, 1.5]);
        const nB = nA * e.left[1].coef / e.left[0].coef * ratio;
        v4.a0 = strSig(nA * Ms4[0], 2); v4.a1 = strSig(nB * Ms4[1], 2);
        const xi = Math.min(nA / e.left[0].coef, nB / e.left[1].coef);
        const pi = e.left.length, yy = R.pick([0.80, 0.90]);
        v4[`a${pi}`] = strSig(xi * e.right[0].coef * yy * Ms4[2], 2);
        return { vals: v4, prompt: `${e4.replace('->', '→')} で、${s4[0].formula} ${v4.a0} g と ${s4[1].formula} ${v4.a1} g を反応させたところ、${s4[pi].formula} が ${v4[`a${pi}`]} g 得られた。限定反応物を決め、収率を求めよ。`, asks: ['n0', 'n1', 'lim', 'Y'] };
      }
      // 2：過不足（2 種類の反応物）
      const two = R.pick([['2H2 + O2 -> 2H2O', [2, 32]], ['CH4 + 2O2 -> CO2 + 2H2O', [16, 32]], ['2Mg + O2 -> 2MgO', [24, 32]], ['Zn + 2HCl -> ZnCl2 + H2', [65, 36.5]]]);
      const e2 = parseEquation(two[0]);
      const v2 = { eq: two[0], yield: '' };
      [...e2.left, ...e2.right].forEach((_, i) => { v2[`a${i}`] = ''; v2[`a${i}@u`] = 'g'; });
      const nA = R.pick([0.20, 0.30, 0.40, 0.50]), ratio = R.pick([0.6, 0.8, 1.5, 2.0]);
      const nB = nA * e2.left[1].coef / e2.left[0].coef * ratio;
      v2.a0 = strSig(nA * two[1][0], 2); v2.a1 = strSig(nB * two[1][1], 2);
      const lim = ratio < 1 ? 1 : 0;
      return { vals: v2, prompt: `${two[0].replace('->', '→')} で、${e2.left[0].formula} ${v2.a0} g と ${e2.left[1].formula} ${v2.a1} g を反応させた。どちらが余るか考え、余る物質の物質量と、生じる ${e2.right[0].formula} の物質量を求めよ。`, asks: ['n0', 'n1', 'lim', `r${1 - lim}`, `p${e2.left.length}`] };
    },
  },
};

// =====================================================================================
// yield：反応率・収率・純度
// =====================================================================================
const TARGETS = { yield: '収率', purity: '純度', product: '生成物の質量' };
const yieldTool = {
  id: 'yield', theme: 'yield', name: '収率・純度',
  goal: '不純物を含む原料・完全には進まない反応での、実際の量を求める',
  defaults: { eq: 'CaCO3 -> CaO + CO2', target: 'purity', r: '0', p: '2', sample: '12.5', purity: '', yield: '', actual: '5.0' },
  inputs(v) {
    const r = readEquation(v.eq || '');
    const base = [{ key: 'eq', type: 'equation', label: '化学反応式' }, { key: 'target', type: 'select', label: '求める量', options: Object.entries(TARGETS) }];
    if (r.error) return base;
    const L = r.eq.left.map((x, i) => [String(i), x.formula]), Rr = r.eq.right.map((x, i) => [String(r.eq.left.length + i), x.formula]);
    return [...base,
      { key: 'r', type: 'select', label: '原料（反応物）', options: L },
      { key: 'sample', type: 'qty', label: '原料の試料の質量', units: ['g', 'kg', 'mg'] },
      ...(v.target !== 'purity' ? [{ key: 'purity', type: 'qty', label: '原料の純度', units: ['%'], optional: true, help: '空欄なら 100 %' }] : []),
      { key: 'p', type: 'select', label: '生成物', options: Rr },
      ...(v.target === 'product' ? [{ key: 'yield', type: 'qty', label: '収率', units: ['%'], optional: true, help: '空欄なら 100 %' }] : [{ key: 'actual', type: 'qty', label: '実際に得た生成物の質量', units: ['g', 'kg', 'mg'] }]),
    ];
  },
  compute(v, ctx) {
    const R0 = readEquation(v.eq || ''); if (R0.error) return { ...fail(R0.error), fix: R0.fix };
    const eq = R0.eq, sp = [...eq.left, ...eq.right];
    const ri = Number(v.r ?? 0), pi = Number(v.p ?? eq.left.length);
    if (!(ri >= 0 && ri < eq.left.length) || !(pi >= eq.left.length && pi < sp.length)) return fail('原料と生成物を選んでください');
    const target = v.target in TARGETS ? v.target : 'yield';
    const Mr = molar(sp[ri].formula, ctx); if (Mr.error) return fail(Mr.error);
    const Mp = molar(sp[pi].formula, ctx); if (Mp.error) return fail(Mp.error);
    const S = q(v, 'sample', { label: '試料の質量', dim: 'mass', unit: 'g' }); if (S.error) return fail(S.error);
    const pct = (key, label) => (blank(v, key) ? { value: 1, def: true } : readQty(v[key], '%', { label, dim: 'ratio', max: 1, maxMsg: `${label}は 100 % 以下です` }));
    const steps = [];
    const nr = sp[ri].coef, np = sp[pi].coef;
    const result = [], warnings = [];
    let P = null, Y = null, A = null;
    if (target !== 'purity') { P = pct('purity', '純度'); if (P.error) return fail(P.error); }
    if (target === 'product') { Y = pct('yield', '収率'); if (Y.error) return fail(Y.error); }
    else { A = q(v, 'actual', { label: '得た生成物の質量', dim: 'mass', unit: 'g' }); if (A.error) return fail(A.error); }
    const sig = sigFor(ctx, [S, P && !P.def ? P : null, Y && !Y.def ? Y : null, A]);
    warnings.push(...[ambiguousNote([S, A], ctx), approxNote(Mr), approxNote(Mp)].filter(Boolean));
    convStep(steps, S, 'g');
    if (A) convStep(steps, A, 'g');
    const ratioTeX = `\\dfrac{${np}}{${nr}}`;
    if (target === 'purity') {
      const nP = A.value / Mp.M;
      const nR = nP * nr / np;
      const mR = nR * Mr.M;
      const pur = mR / S.value;
      steps.push({ tex: `n_{\\ce{${sp[pi].formula}}}=\\dfrac{${fmtMid(A.value, sig)}}{${cleanFloat(Mp.M)}}=${fmtMid(nP, sig)}\\ \\mathrm{mol}`, ask: { key: 'nP', label: `${sp[pi].formula} の物質量`, value: nP, unit: 'mol' } });
      steps.push({ tex: `n_{\\ce{${sp[ri].formula}}}=${fmtMid(nP, sig)}\\times\\dfrac{${nr}}{${np}}=${fmtMid(nR, sig)}\\ \\mathrm{mol}`, note: '係数の比で、反応した原料の物質量に戻す（反応は完全に進んだとする）', ask: { key: 'nR', label: `反応した ${sp[ri].formula} の物質量`, value: nR, unit: 'mol' } });
      steps.push({ tex: `m_{\\ce{${sp[ri].formula}}}=${fmtMid(nR, sig)}\\times${cleanFloat(Mr.M)}=${fmtMid(mR, sig)}\\ \\mathrm g`, ask: { key: 'mR', label: `純粋な ${sp[ri].formula} の質量`, value: mR, unit: 'g' } });
      steps.push({ tex: `\\text{純度}=\\dfrac{${fmtMid(mR, sig)}}{${fmtMid(S.value, sig)}}\\times100=${fmtMid(pur * 100, sig)}\\ \\%`, ask: { key: 'pur', label: '純度', value: pur * 100, unit: '%' } });
      if (pur > 1.0005) return fail(`計算した純度が 100 % をこえます（${fmt(pur * 100, 3)} %）。生成物の質量か、原料の質量を確かめてください`);
      result.push({ label: '純度', tex: `${fmt(pur * 100, sig)}\\ \\%`, value: pur * 100, unit: '%', sig }, { label: `試料中の ${sp[ri].formula}`, tex: qTeX(mR, sig, 'g'), value: mR, unit: 'g', sig });
      warnings.push('純度を生成物から求めるときは、不純物が反応しない（同じ生成物を出さない）こと、反応が完全に進むことを仮定しています。');
    } else {
      const pure = S.value * P.value;
      const nR = pure / Mr.M, nTheo = nR * np / nr, mTheo = nTheo * Mp.M;
      if (!P.def) steps.push({ tex: `${fmtMid(S.value, sig)}\\times\\dfrac{${fmtMid(P.value * 100, sig)}}{100}=${fmtMid(pure, sig)}\\ \\mathrm g`, note: '原料のうち、反応する物質の質量（純度をかける）', ask: { key: 'pure', label: `純粋な ${sp[ri].formula} の質量`, value: pure, unit: 'g' } });
      steps.push({ tex: `n_{\\ce{${sp[ri].formula}}}=\\dfrac{${fmtMid(pure, sig)}}{${cleanFloat(Mr.M)}}=${fmtMid(nR, sig)}\\ \\mathrm{mol}`, ask: { key: 'nR', label: `${sp[ri].formula} の物質量`, value: nR, unit: 'mol' } });
      steps.push({ tex: `n_{\\ce{${sp[pi].formula}},\\,\\text{理論}}=${fmtMid(nR, sig)}\\times${ratioTeX}=${fmtMid(nTheo, sig)}\\ \\mathrm{mol}\\ \\to\\ ${fmtMid(mTheo, sig)}\\ \\mathrm g`, note: '理論量：原料がすべて反応したときに生じる量', ask: { key: 'mTheo', label: `${sp[pi].formula} の理論量（質量）`, value: mTheo, unit: 'g' } });
      if (target === 'yield') {
        const yy = A.value / mTheo;
        steps.push({ tex: `\\text{収率}=\\dfrac{${fmtMid(A.value, sig)}}{${fmtMid(mTheo, sig)}}\\times100=${fmtMid(yy * 100, sig)}\\ \\%`, ask: { key: 'Y', label: '収率', value: yy * 100, unit: '%' } });
        if (yy > 1.0005) return fail(`得た生成物が理論量 ${fmt(mTheo, 3)} g より多く、収率が 100 % をこえます。生成物が湿っている・不純物を含むなど、実験か数値を確かめてください`);
        result.push({ label: '収率', tex: `${fmt(yy * 100, sig)}\\ \\%`, value: yy * 100, unit: '%', sig }, { label: '理論量', tex: qTeX(mTheo, sig, 'g'), value: mTheo, unit: 'g', sig });
      } else {
        const m = mTheo * Y.value;
        if (!Y.def) steps.push({ tex: `${fmtMid(mTheo, sig)}\\times\\dfrac{${fmtMid(Y.value * 100, sig)}}{100}=${fmtMid(m, sig)}\\ \\mathrm g`, note: '実際に得られる量 = 理論量 × 収率', ask: { key: 'm', label: `得られる ${sp[pi].formula} の質量`, value: m, unit: 'g' } });
        result.push({ label: `得られる ${sp[pi].formula}`, tex: qTeX(m, sig, 'g'), value: m, unit: 'g', sig });
      }
    }
    return report({
      given: [{ label: '反応式', tex: eqTeX(eq) }, { label: '原料の試料', tex: `${qTeX(S.raw, S.sig, S.unit)}` },
        ...(P && !P.def ? [{ label: '純度', tex: `${fmt(P.raw, P.sig)}\\,\\%` }] : []), ...(Y && !Y.def ? [{ label: '収率', tex: `${fmt(Y.raw, Y.sig)}\\,\\%` }] : []),
        ...(A ? [{ label: `得た ${sp[pi].formula}`, tex: qTeX(A.raw, A.sig, A.unit) }] : [])],
      target: TARGETS[target],
      laws: [
        { name: '純度', tex: '\\text{純度}=\\dfrac{\\text{目的の物質の質量}}{\\text{試料の質量}}\\times100' },
        { name: '収率', tex: '\\text{収率}=\\dfrac{\\text{実際に得た量}}{\\text{理論量}}\\times100' },
        { name: '化学反応式の量的関係', tex: 'n_{\\text{生成物}}=n_{\\text{原料}}\\times\\dfrac{\\text{生成物の係数}}{\\text{原料の係数}}', law: 'mass-conservation' },
      ],
      why: '反応式の係数の比が使えるのは、実際に反応する物質だけ。不純物は反応しないので、まず純度をかけて「反応する分」を取り出す。理論量は「すべて反応し、すべて回収できた」ときの量で、実際の量との比が収率。反応率（ある反応物のうち反応した割合）は、反応物の側から見た割合で、収率とは別のもの。',
      steps,
      units: '純度・収率は質量（または物質量）の比なので単位はない（%）。比を取る2つの量の単位をそろえる。',
      result,
      notes: [
        '純度は原料（入口）、収率は生成物（出口）の割合。どちらの量にかけるかを取り違えない。',
        target === 'product' ? '得られる量 = 試料の質量 × 純度 → 物質量 → 係数の比 → 理論量 × 収率。かける順番は変えても同じ。' : null,
      ].filter(Boolean),
      warnings,
    });
  },
  practice: {
    levels: [1, 2],
    gen(level, R) {
      if (level === 1) {
        const p = R.pick(['80', '90', '75', '60']);
        const s = R.pick(['10.0', '20.0', '25.0', '50.0']);
        return { vals: { eq: 'CaCO3 -> CaO + CO2', target: 'product', r: '0', p: '2', sample: s, purity: p, yield: '', actual: '' }, prompt: `純度 ${p} % の石灰石（CaCO₃）${s} g を完全に熱分解すると、CO₂ は何 g 生じるか（不純物は分解しない）。`, asks: ['pure', 'nR', 'mTheo'] };
      }
      const s = R.pick(['9.2', '4.6', '13.8']);
      const yy = R.pick([0.60, 0.75, 0.80]);
      const actual = strSig(Number(s) / 46 * 88 * yy, 2);
      return { vals: { eq: 'C2H5OH + CH3COOH -> CH3COOC2H5 + H2O', target: 'yield', r: '0', p: '2', sample: s, purity: '', yield: '', actual }, prompt: `エタノール ${s} g と十分な酢酸からエステル化を行い、酢酸エチル ${actual} g を得た。収率を求めよ。`, asks: ['nR', 'mTheo', 'Y'] };
    },
  },
};

// =====================================================================================
// conc：濃度の換算
// =====================================================================================
const CONC = { pct: '質量パーセント濃度', molar: 'モル濃度', molal: '質量モル濃度' };
const conc = {
  id: 'conc', theme: 'conc', name: '濃度の換算',
  goal: '質量パーセント濃度・モル濃度・質量モル濃度を、密度を使って換算する',
  defaults: { formula: 'H2SO4', from: 'pct', c: '98', 'c@u': '%', d: '1.84', 'd@u': 'g/cm3' },
  inputs: (v) => [
    { key: 'formula', type: 'formula', label: '溶質（化学式）' },
    { key: 'from', type: 'select', label: 'わかっている濃度', options: Object.entries(CONC) },
    { key: 'c', type: 'qty', label: CONC[v.from] || '濃度', units: v.from === 'molar' ? ['mol/L', 'mmol/L'] : v.from === 'molal' ? ['mol/kg'] : ['%'] },
    { key: 'd', type: 'qty', label: '溶液の密度', units: ['g/cm3', 'g/mL'], optional: true, help: 'モル濃度との換算に必要（質量パーセント ↔ 質量モル濃度だけなら不要）' },
  ],
  compute(v, ctx) {
    const M = molar(v.formula, ctx); if (M.error) return fail(M.error);
    const from = v.from in CONC ? v.from : 'pct';
    const unit = v['c@u'] || { pct: '%', molar: 'mol/L', molal: 'mol/kg' }[from];
    const dim = { pct: 'ratio', molar: 'conc', molal: 'molal' }[from];
    const C = readQty(v.c, unit, { label: CONC[from], dim, max: from === 'pct' ? 1 : null, maxMsg: '質量パーセント濃度は 100 % 未満です' });
    if (C.error) return fail(C.error);
    if (from === 'pct' && C.value >= 1) return fail('質量パーセント濃度は 100 % 未満です');
    let D = null;
    if (!blank(v, 'd')) { D = readQty(v.d, v['d@u'] || 'g/cm3', { label: '密度', dim: 'density', max: 25, maxMsg: '密度が大きすぎます（水溶液はふつう 1〜2 g/cm³）' }); if (D.error) return fail(D.error); }
    if (from === 'molar' && !D) return fail('モル濃度から換算するには、溶液の密度が必要です');
    const sig = sigFor(ctx, [C, D]);
    const steps = [], result = [], warnings = [ambiguousNote([C, D], ctx), approxNote(M)].filter(Boolean);
    const Mv = cleanFloat(M.M);
    steps.push({ tex: `M_{\\ce{${v.formula.trim()}}}=${mTeX(M)}\\ \\mathrm{g/mol}`, ask: { key: 'M', label: 'モル質量', value: M.M, unit: 'g/mol' } });
    let solute, solution, solvent, n, vol = null, basis;
    if (from === 'pct') {
      const p = C.value;
      if (D) {
        basis = '溶液 1 L（= 1000 mL）を考える';
        solution = 1000 * D.value; solute = solution * p; n = solute / M.M; vol = 1;
        steps.push({ tex: `\\text{溶液の質量}=1000\\,\\mathrm{mL}\\times${fmtMid(D.value, sig)}\\,\\mathrm{g/mL}=${fmtMid(solution, sig)}\\ \\mathrm g`, note: basis });
        steps.push({ tex: `\\text{溶質の質量}=${fmtMid(solution, sig)}\\times\\dfrac{${fmtMid(p * 100, sig)}}{100}=${fmtMid(solute, sig)}\\ \\mathrm g`, ask: { key: 'solute', label: '溶液 1 L 中の溶質の質量', value: solute, unit: 'g' } });
      } else {
        basis = '溶液 100 g を考える';
        solution = 100; solute = 100 * p; n = solute / M.M;
        steps.push({ tex: `\\text{溶質}=${fmtMid(solute, sig)}\\ \\mathrm g,\\ \\text{溶媒}=${fmtMid(100 - solute, sig)}\\ \\mathrm g`, note: basis });
      }
      steps.push({ tex: `n=\\dfrac{${fmtMid(solute, sig)}}{${Mv}}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: '溶質の物質量', value: n, unit: 'mol' } });
    } else if (from === 'molar') {
      basis = '溶液 1 L を考える';
      n = C.value; vol = 1; solute = n * M.M; solution = 1000 * D.value;
      steps.push({ tex: `n=${fmtMid(n, sig)}\\ \\mathrm{mol},\\quad \\text{溶質}=${fmtMid(n, sig)}\\times${Mv}=${fmtMid(solute, sig)}\\ \\mathrm g`, note: basis, ask: { key: 'solute', label: '溶液 1 L 中の溶質の質量', value: solute, unit: 'g' } });
      steps.push({ tex: `\\text{溶液の質量}=1000\\times${fmtMid(D.value, sig)}=${fmtMid(solution, sig)}\\ \\mathrm g`, ask: { key: 'solution', label: '溶液 1 L の質量', value: solution, unit: 'g' } });
      if (solute >= solution) return fail(`溶質の質量（${fmt(solute, 3)} g）が溶液の質量（${fmt(solution, 3)} g）以上になります。濃度と密度の組み合わせを確かめてください`);
    } else {
      basis = '溶媒 1 kg（= 1000 g）を考える';
      n = C.value; solute = n * M.M; solution = 1000 + solute;
      steps.push({ tex: `n=${fmtMid(n, sig)}\\ \\mathrm{mol},\\quad \\text{溶質}=${fmtMid(n, sig)}\\times${Mv}=${fmtMid(solute, sig)}\\ \\mathrm g`, note: basis, ask: { key: 'solute', label: '溶媒 1 kg あたりの溶質の質量', value: solute, unit: 'g' } });
      steps.push({ tex: `\\text{溶液の質量}=1000+${fmtMid(solute, sig)}=${fmtMid(solution, sig)}\\ \\mathrm g` });
      if (D) { vol = solution / D.value / 1000; steps.push({ tex: `\\text{溶液の体積}=\\dfrac{${fmtMid(solution, sig)}\\,\\mathrm g}{${fmtMid(D.value, sig)}\\,\\mathrm{g/mL}}=${fmtMid(vol * 1000, sig)}\\ \\mathrm{mL}`, note: '体積は密度で割って求める（溶媒 1 L ではない）' }); }
    }
    solvent = solution - solute;
    const pct = solute / solution, molarC = vol ? n / vol : null, molal = n / (solvent / 1000);
    if (from !== 'pct') { steps.push({ tex: `\\text{質量パーセント濃度}=\\dfrac{${fmtMid(solute, sig)}}{${fmtMid(solution, sig)}}\\times100=${fmtMid(pct * 100, sig)}\\ \\%`, ask: { key: 'pct', label: '質量パーセント濃度', value: pct * 100, unit: '%' } }); }
    if (from !== 'molar' && molarC != null) steps.push({ tex: `\\text{モル濃度}=\\dfrac{${fmtMid(n, sig)}\\,\\mathrm{mol}}{${fmtMid(vol, sig)}\\,\\mathrm L}=${fmtMid(molarC, sig)}\\ \\mathrm{mol/L}`, ask: { key: 'molar', label: 'モル濃度', value: molarC, unit: 'mol/L' } });
    if (from !== 'molal') steps.push({ tex: `\\text{質量モル濃度}=\\dfrac{${fmtMid(n, sig)}\\,\\mathrm{mol}}{(${fmtMid(solution, sig)}-${fmtMid(solute, sig)})\\times10^{-3}\\,\\mathrm{kg}}=${fmtMid(molal, sig)}\\ \\mathrm{mol/kg}`, note: '分母は溶液ではなく溶媒の質量（kg）', ask: { key: 'molal', label: '質量モル濃度', value: molal, unit: 'mol/kg' } });
    result.push({ label: '質量パーセント濃度', tex: `${fmt(pct * 100, sig)}\\ \\%`, value: pct * 100, unit: '%', sig });
    if (molarC != null) result.push({ label: 'モル濃度', tex: qTeX(molarC, sig, 'mol/L'), value: molarC, unit: 'mol/L', sig });
    else warnings.push('密度がないので、モル濃度には換算できません（溶液の体積がわからない）。');
    result.push({ label: '質量モル濃度', tex: qTeX(molal, sig, 'mol/kg'), value: molal, unit: 'mol/kg', sig });
    if (D && (D.value < 0.6 || D.value > 2.5)) warnings.push(`密度 ${D.raw} ${unitLabel(D.unit)} は水溶液としては珍しい値です（ふつう 0.8〜2 g/cm³）。単位（g/L と g/cm³）を確かめてください。`);
    const chart = D ? { type: 'line', x: { label: '質量パーセント濃度', unit: '%', min: 0 }, y: { label: 'モル濃度', unit: 'mol/L', min: 0 },
      series: [{ name: `密度 ${D.raw} g/cm³ が一定とした場合（c = 10dp / M）`, pts: [0, 0.25, 0.5, 0.75, 1].map(t => [t * Math.min(99, pct * 200), 10 * D.value * t * Math.min(99, pct * 200) / M.M]) }],
      marks: [{ x: pct * 100, y: molarC ?? 10 * D.value * pct * 100 / M.M, label: '今の溶液' }],
      aria: '質量パーセント濃度とモル濃度の関係' } : null;
    return report({
      given: [{ label: '溶質', tex: ceTeX(v.formula.trim()) }, { label: CONC[from], tex: from === 'pct' ? `${fmt(C.raw, C.sig)}\\,\\%` : qTeX(C.raw, C.sig, C.unit) }, ...(D ? [{ label: '密度', tex: qTeX(D.raw, D.sig, D.unit) }] : [])],
      target: '3 つの濃度（質量パーセント・モル濃度・質量モル濃度）',
      laws: [
        { name: '質量パーセント濃度', tex: '\\dfrac{\\text{溶質の質量}}{\\text{溶液の質量}}\\times100' },
        { name: 'モル濃度', tex: '\\dfrac{\\text{溶質の物質量（mol）}}{\\text{溶液の体積（L）}}', law: 'molarity' },
        { name: '質量モル濃度', tex: '\\dfrac{\\text{溶質の物質量（mol）}}{\\text{溶媒の質量（kg）}}', law: 'molality' },
      ],
      why: '3 つの濃度は、分子（溶質を質量で数えるか物質量で数えるか）と分母（溶液の質量・溶液の体積・溶媒の質量）が違うだけ。溶液の量を 1 つ決めて（' + basis + '）、溶質・溶液・溶媒の質量と体積を全部出せば、どの濃度にも直せる。質量と体積をつなぐのが密度。',
      steps,
      units: '密度 g/cm³ = g/mL なので、1 L = 1000 mL をかけると 1 L の質量（g）。質量モル濃度の分母は kg に直す（g のまま割ると 1000 倍ずれる）。',
      result,
      notes: [
        `基準の量（${basis}）は、どれを選んでも同じ答えになる。計算が楽になるものを選ぶのがコツ。`,
        '薄い水溶液では、モル濃度と質量モル濃度はほぼ等しい（溶液 1 L ≒ 水 1 kg）。濃い溶液では大きく違う。',
      ],
      warnings, chart,
    });
  },
  practice: {
    levels: [1, 2],
    gen(level, R) {
      if (level === 1) {
        const [f, p, d] = R.pick([['NaOH', '10', '1.1'], ['HCl', '36', '1.18'], ['H2SO4', '98', '1.84'], ['HNO3', '63', '1.4']]);
        return { vals: { formula: f, from: 'pct', c: p, 'c@u': '%', d, 'd@u': 'g/cm3' }, prompt: `${p} % の ${f} 水溶液（密度 ${d} g/cm³）のモル濃度を求めよ。`, asks: ['M', 'solute', 'n', 'molar'] };
      }
      const [f, c, d] = R.pick([['NaOH', '2.0', '1.08'], ['H2SO4', '1.0', '1.06'], ['NaCl', '1.5', '1.06']]);
      return { vals: { formula: f, from: 'molar', c, 'c@u': 'mol/L', d, 'd@u': 'g/cm3' }, prompt: `${c} mol/L の ${f} 水溶液（密度 ${d} g/cm³）の質量パーセント濃度と質量モル濃度を求めよ。`, asks: ['solute', 'solution', 'pct', 'molal'] };
    },
  },
};

// =====================================================================================
// prep：溶液の調製
// =====================================================================================
const prep = {
  id: 'prep', theme: 'conc', name: '溶液の調製（はかり取る質量）',
  goal: '決まった濃度・体積の溶液をつくるのに、試薬を何 g はかり取るか',
  defaults: { formula: 'CuSO4·5H2O', c: '0.10', 'c@u': 'mol/L', V: '250', 'V@u': 'mL' },
  inputs: () => [
    { key: 'formula', type: 'formula', label: 'はかり取る試薬（水和物はそのまま書く）', help: '例：NaOH、CuSO4·5H2O、Na2CO3·10H2O' },
    { key: 'c', type: 'qty', label: 'つくる溶液のモル濃度', units: ['mol/L', 'mmol/L'] },
    { key: 'V', type: 'qty', label: 'つくる溶液の体積', units: ['mL', 'L'] },
  ],
  compute(v, ctx) {
    const M = molar(v.formula, ctx); if (M.error) return fail(M.error);
    const C = q(v, 'c', { label: 'モル濃度', dim: 'conc', unit: 'mol/L' }); if (C.error) return fail(C.error);
    const V = q(v, 'V', { label: '体積', dim: 'volume', unit: 'mL' }); if (V.error) return fail(V.error);
    const sig = sigFor(ctx, [C, V]);
    const steps = [];
    convStep(steps, V, 'L'); convStep(steps, C, 'mol/L');
    const n = C.value * V.value, m = n * M.M;
    const parts = String(v.formula).split(/[·・•*]|\.(?=[\d/]*[A-Z(])/);
    const hydrate = parts.length > 1;
    const anhydrous = hydrate ? molarMass(parts[0], ctx.table) : null;
    steps.push({ tex: `n=cV=${fmtMid(C.value, sig)}\\,\\mathrm{mol/L}\\times${fmtMid(V.value, sig)}\\,\\mathrm L=${fmtMid(n, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: '必要な溶質の物質量', value: n, unit: 'mol' } });
    steps.push({ tex: `M=${mTeX(M)}\\ \\mathrm{g/mol}`, note: hydrate ? `水和物は、結晶水まで含めたモル質量を使う（1 mol の ${v.formula} に ${parts[0]} が 1 mol 含まれる）` : null, ask: { key: 'M', label: 'モル質量', value: M.M, unit: 'g/mol' } });
    steps.push({ tex: `m=nM=${fmtMid(n, sig)}\\times${cleanFloat(M.M)}=${fmtMid(m, sig)}\\ \\mathrm g`, ask: { key: 'm', label: 'はかり取る質量', value: m, unit: 'g' } });
    return report({
      given: [{ label: '試薬', tex: ceTeX(v.formula.trim()) }, { label: 'モル濃度', tex: qTeX(C.raw, C.sig, C.unit) }, { label: '体積', tex: qTeX(V.raw, V.sig, V.unit) }],
      target: 'はかり取る試薬の質量',
      laws: [{ name: 'モル濃度', tex: 'n=cV', law: 'molarity' }, { name: '物質量の定義', tex: 'm=nM', law: 'mole-def' }],
      why: 'モル濃度は「溶液 1 L あたりの溶質の物質量」なので、つくる溶液の体積（L）をかけると、必要な溶質の物質量になる。',
      steps,
      units: '$\\mathrm{mol/L}\\times\\mathrm L=\\mathrm{mol}$。体積は L に直してからかける（mL のままだと 1000 倍になる）。',
      result: [{ label: 'はかり取る質量', tex: qTeX(m, sig, 'g'), value: m, unit: 'g', sig }, ...(hydrate && anhydrous.ok ? [{ label: `（無水物 ${parts[0]} なら）`, tex: qTeX(n * anhydrous.M, sig, 'g'), value: n * anhydrous.M, unit: 'g', sig }] : [])],
      notes: [
        `はかり取った試薬を少量の水に溶かし、${V.unit === 'mL' ? `${V.raw} mL の` : ''}メスフラスコに移して、標線まで水を加える（「水 ${fmt(V.value * 1000, 3)} mL に溶かす」のではない。それでは溶液の体積が変わる）。`,
        hydrate ? '結晶水は溶かすと溶媒（水）の一部になる。溶質の物質量は無水物と同じだが、はかり取る質量は結晶水の分だけ大きい。' : null,
      ].filter(Boolean),
      warnings: [ambiguousNote([C, V], ctx), approxNote(M)].filter(Boolean),
    });
  },
  practice: {
    levels: [0, 1],
    gen(level, R) {
      if (level === 0) {
        const [f, c, V] = R.pick([['NaOH', '0.10', '500'], ['NaCl', '0.20', '250'], ['NaOH', '0.50', '200'], ['C6H12O6', '0.10', '100']]);
        return { vals: { formula: f, c, 'c@u': 'mol/L', V, 'V@u': 'mL' }, prompt: `${c} mol/L の ${f} 水溶液を ${V} mL つくるには、${f} を何 g はかり取ればよいか。`, asks: ['n', 'M', 'm'] };
      }
      const [f, c, V] = R.pick([['CuSO4·5H2O', '0.10', '250'], ['Na2CO3·10H2O', '0.050', '500'], ['(COOH)2·2H2O', '0.050', '100']]);
      return { vals: { formula: f, c, 'c@u': 'mol/L', V, 'V@u': 'mL' }, prompt: `${f} を使って ${c} mol/L の水溶液を ${V} mL つくる。はかり取る質量を求めよ（結晶水に注意）。`, asks: ['n', 'M', 'm'] };
    },
  },
};

// =====================================================================================
// dilute：希釈・混合
// =====================================================================================
// v0.5.4（H2）：希釈・混合のツールは溶質の濃度だけを計算し、水の電離を含まない。
// 濃度が 1.0×10⁻⁶ mol/L 以下では、酸・塩基の水溶液の [H⁺]・[OH⁻] は水の電離（1.0×10⁻⁷ mol/L）を無視できない（1 % 以上ずれる）
export const LOW_CONC = 1.0e-6;
export const lowConcNote = (c) => (Number.isFinite(c) && c <= LOW_CONC ? `濃度が $${fmt(c, 2)}$ mol/L と、水の電離で生じる H⁺・OH⁻（25 ℃ で 1.0×10⁻⁷ mol/L）に近いか下回ります。溶質の濃度としてはこの値でよいが、酸・塩基の水溶液では [H⁺] や pH をこの濃度から求めてはいけません（強酸・強塩基では水の電離を無視できず、酸をいくら薄めても pH は 7 をこえない）。このツールは溶質の種類を知らないので、弱酸・弱塩基かどうかは判定しません（弱酸・弱塩基では生じる H⁺・OH⁻ が濃度よりずっと少ないので、もっと濃いところから水の電離が効きます）。` : null);
const DMODE = { dilute: '希釈（水で薄める）', mix: '混合（同じ溶質の 2 つの溶液）', target: '混ぜて目的の濃度にする（体積を求める）', mixpct: '混合（質量パーセント濃度）' };
const dilute = {
  id: 'dilute', theme: 'dilute', name: '希釈・混合',
  goal: '薄めたり混ぜたりした後の濃度・必要な体積を、溶質の量が変わらないことから求める',
  defaults: { mode: 'dilute', c1: '6.0', 'c1@u': 'mol/L', v1: '50', 'v1@u': 'mL', know: 'v2', v2: '300', 'v2@u': 'mL', c2: '', 'c2@u': 'mol/L' },
  inputs(v) {
    const m = v.mode in DMODE ? v.mode : 'dilute';
    const base = [{ key: 'mode', type: 'select', label: '操作', options: Object.entries(DMODE) }];
    if (m === 'dilute') return [...base,
      { key: 'c1', type: 'qty', label: 'もとの溶液の濃度', units: ['mol/L', 'mmol/L'] },
      { key: 'v1', type: 'qty', label: 'とった体積', units: ['mL', 'L'] },
      { key: 'know', type: 'select', label: 'わかっているもの', options: [['v2', '薄めた後の全体積'], ['c2', '薄めた後の濃度（目標）']] },
      v.know === 'c2' ? { key: 'c2', type: 'qty', label: '薄めた後の濃度', units: ['mol/L', 'mmol/L'] } : { key: 'v2', type: 'qty', label: '薄めた後の全体積', units: ['mL', 'L'] }];
    if (m === 'target') return [...base,
      { key: 'c1', type: 'qty', label: '溶液 1 の濃度', units: ['mol/L', 'mmol/L'] }, { key: 'v1', type: 'qty', label: '溶液 1 の体積', units: ['mL', 'L'] },
      { key: 'c2', type: 'qty', label: '溶液 2 の濃度', units: ['mol/L', 'mmol/L'] }, { key: 'ct', type: 'qty', label: '目的の濃度', units: ['mol/L', 'mmol/L'] }];
    if (m === 'mix') return [...base,
      { key: 'c1', type: 'qty', label: '溶液 1 の濃度', units: ['mol/L', 'mmol/L'] }, { key: 'v1', type: 'qty', label: '溶液 1 の体積', units: ['mL', 'L'] },
      { key: 'c2', type: 'qty', label: '溶液 2 の濃度', units: ['mol/L', 'mmol/L'] }, { key: 'v2', type: 'qty', label: '溶液 2 の体積', units: ['mL', 'L'] }];
    return [...base,
      { key: 'p1', type: 'qty', label: '溶液 1 の質量パーセント濃度', units: ['%'] }, { key: 'w1', type: 'qty', label: '溶液 1 の質量', units: ['g', 'kg'] },
      { key: 'p2', type: 'qty', label: '溶液 2 の質量パーセント濃度（水なら 0）', units: ['%'], allowZero: true }, { key: 'w2', type: 'qty', label: '溶液 2 の質量', units: ['g', 'kg'] }];
  },
  compute(v, ctx) {
    const mode = v.mode in DMODE ? v.mode : 'dilute';
    const steps = [];
    if (mode === 'mixpct') {
      const P1 = readQty(v.p1, '%', { label: '溶液 1 の濃度', dim: 'ratio', max: 1, allowZero: true }); if (P1.error) return fail(P1.error);
      const W1 = q(v, 'w1', { label: '溶液 1 の質量', dim: 'mass', unit: 'g' }); if (W1.error) return fail(W1.error);
      const P2 = readQty(v.p2, '%', { label: '溶液 2 の濃度', dim: 'ratio', max: 1, allowZero: true }); if (P2.error) return fail(P2.error);
      const W2 = q(v, 'w2', { label: '溶液 2 の質量', dim: 'mass', unit: 'g' }); if (W2.error) return fail(W2.error);
      const sig = sigFor(ctx, [P1, W1, P2, W2]);
      const s1 = W1.value * P1.value, s2 = W2.value * P2.value, p = (s1 + s2) / (W1.value + W2.value);
      steps.push({ tex: `\\text{溶質}=${fmtMid(W1.value, sig)}\\times\\dfrac{${fmtMid(P1.value * 100, sig)}}{100}+${fmtMid(W2.value, sig)}\\times\\dfrac{${fmtMid(P2.value * 100, sig)}}{100}=${fmtMid(s1 + s2, sig)}\\ \\mathrm g`, note: '溶質の質量は混ぜても変わらない', ask: { key: 's', label: '溶質の質量の合計', value: s1 + s2, unit: 'g' } });
      steps.push({ tex: `\\dfrac{${fmtMid(s1 + s2, sig)}}{${fmtMid(W1.value, sig)}+${fmtMid(W2.value, sig)}}\\times100=${fmtMid(p * 100, sig)}\\ \\%`, note: '溶液の質量も足し算でよい（質量保存）', ask: { key: 'p', label: '混合後の質量パーセント濃度', value: p * 100, unit: '%' } });
      return report({
        given: [{ label: '溶液 1', tex: `${fmt(P1.raw, P1.sig)}\\,\\%,\\ ${qTeX(W1.raw, W1.sig, W1.unit)}` }, { label: '溶液 2', tex: `${fmt(P2.raw, Math.max(1, P2.sig))}\\,\\%,\\ ${qTeX(W2.raw, W2.sig, W2.unit)}` }],
        target: '混合後の質量パーセント濃度',
        laws: [{ name: '溶質の質量の保存', tex: 'p_1w_1+p_2w_2=p(w_1+w_2)', law: 'mass-conservation' }],
        why: '混ぜても、溶質の質量も溶液の質量も足し算になる（質量は保存される）。体積と違って、質量どうしの混合は近似なしで正確。',
        steps, units: '濃度（%）× 溶液の質量（g）= 溶質の質量（g）。',
        result: [{ label: '混合後の濃度', tex: `${fmt(p * 100, sig)}\\ \\%`, value: p * 100, unit: '%', sig }],
        notes: ['混合後の濃度は、2 つの濃度の間の値になる（溶液の質量で重みをつけた平均）。'],
        warnings: [ambiguousNote([P1, W1, P2, W2], ctx)].filter(Boolean),
        chart: { type: 'line', x: { label: '溶液 2 の質量', unit: 'g', min: 0 }, y: { label: '混合後の濃度', unit: '%', min: 0 },
          series: [{ name: '溶液 2 を加える量を変えたとき', pts: Array.from({ length: 21 }, (_, k) => { const w = W2.value * 2 * k / 20; return [w, (s1 + w * P2.value) / (W1.value + w) * 100]; }) }],
          hlines: [{ y: P1.value * 100, label: '溶液 1' }, { y: P2.value * 100, label: '溶液 2' }], marks: [{ x: W2.value, y: p * 100 }] },
      });
    }
    const C1 = q(v, 'c1', { label: mode !== 'dilute' ? '溶液 1 の濃度' : 'もとの濃度', dim: 'conc', unit: 'mol/L' }); if (C1.error) return fail(C1.error);
    const V1 = q(v, 'v1', { label: mode !== 'dilute' ? '溶液 1 の体積' : 'とった体積', dim: 'volume', unit: 'mL' }); if (V1.error) return fail(V1.error);
    convStep(steps, V1, 'L'); convStep(steps, C1, 'mol/L');
    const n1 = C1.value * V1.value;
    if (mode === 'target') {   // v0.6.0（G3）：c₁V₁ + c₂V₂ = c(V₁ + V₂) を V₂ について解く
      const C2 = q(v, 'c2', { label: '溶液 2 の濃度', dim: 'conc', unit: 'mol/L' }); if (C2.error) return fail(C2.error);
      const CT = q(v, 'ct', { label: '目的の濃度', dim: 'conc', unit: 'mol/L' }); if (CT.error) return fail(CT.error);
      convStep(steps, C2, 'mol/L'); convStep(steps, CT, 'mol/L');
      const lo = Math.min(C1.value, C2.value), hi = Math.max(C1.value, C2.value), c = CT.value;
      if (lo === hi) return fail('2 つの溶液の濃度が同じなので、混ぜても濃度は変わりません');
      if (c <= lo || c >= hi) return fail(`混合後の濃度は、2 つの濃度 ${fmt(lo, 3)} と ${fmt(hi, 3)} mol/L の間にしかなりません（目的の濃度 ${fmt(c, 3)} mol/L）`);
      const sig = sigFor(ctx, [C1, V1, C2, CT]);
      const d1 = Math.abs(C1.value - c), d2 = Math.abs(c - C2.value), V2 = V1.value * d1 / d2;
      steps.push({ tex: `\\begin{aligned} |c_1-c|&=${fmtMid(d1, sig)}\\\\ |c-c_2|&=${fmtMid(d2, sig)} \\end{aligned}`, note: '目的の濃度までの差。体積の比は、この差の逆の比になる' });
      steps.push({ tex: `V_2=V_1\\times\\dfrac{|c_1-c|}{|c-c_2|}=${fmtMid(V1.value, sig)}\\times\\dfrac{${fmtMid(d1, sig)}}{${fmtMid(d2, sig)}}=${fmtMid(V2, sig)}\\ \\mathrm L=${fmtMid(V2 * 1e3, sig)}\\ \\mathrm{mL}`, ask: { key: 'vt', label: '溶液 2 の体積（mL）', value: V2 * 1e3, unit: 'mL', alts: [{ value: V1.value * d2 / d1 * 1e3, why: '差の比を逆にしている' }] } });
      const back = (n1 + C2.value * V2) / (V1.value + V2);
      steps.push({ tex: `\\dfrac{${fmtMid(n1, sig)}+${fmtMid(C2.value * V2, sig)}}{${fmtMid(V1.value, sig)}+${fmtMid(V2, sig)}}=${fmtMid(back, sig)}\\ \\mathrm{mol/L}`, note: '検算：溶質の合計 ÷ 体積の合計が、目的の濃度に戻る' });
      return report({
        given: [{ label: '溶液 1', tex: `${qTeX(C1.raw, C1.sig, C1.unit)},\\ ${qTeX(V1.raw, V1.sig, V1.unit)}` }, { label: '溶液 2', tex: qTeX(C2.raw, C2.sig, C2.unit) }, { label: '目的の濃度', tex: qTeX(CT.raw, CT.sig, CT.unit) }],
        target: '混ぜる溶液 2 の体積',
        laws: [{ name: '溶質の物質量の保存', tex: 'c_1V_1+c_2V_2=c(V_1+V_2)', law: 'molarity' }],
        conditions: ['混合後の体積を、2 つの体積の和とみなす（近似）。', '同じ溶質で、混ぜても反応しない。'],
        why: '式を整理すると $(c_1-c)V_1=(c-c_2)V_2$。濃い方が失う分と、うすい方が受け取る分が等しい。だから体積の比は、目的の濃度までの差の逆の比になる。',
        steps, units: '濃度の差どうしの比には単位がないので、$V_2$ の単位は $V_1$ と同じになる。',
        result: [{ label: '溶液 2 の体積', tex: qTeX(V2 * 1e3, sig, 'mL'), value: V2 * 1e3, unit: 'mL', sig }, { label: '混合後の全体積', tex: qTeX((V1.value + V2) * 1e3, sig, 'mL'), value: (V1.value + V2) * 1e3, unit: 'mL', sig }],
        notes: ['目的の濃度に近い方の溶液を、多く混ぜることになる。'],
        warnings: ['体積は正確には足し算にならない。正確な濃度が必要なら、メスフラスコで全体の体積を合わせる。', ambiguousNote([C1, V1, C2, CT], ctx), lowConcNote(c)].filter(Boolean),
        chart: { type: 'line', x: { label: '溶液 2 の体積', unit: 'mL', min: 0 }, y: { label: '混合後の濃度', unit: 'mol/L', min: 0 },
          series: [{ name: '溶液 2 を加える量を変えたとき', pts: Array.from({ length: 41 }, (_, k) => { const w = V2 * 2 * k / 40; return [w * 1000, (n1 + C2.value * w) / (V1.value + w)]; }) }],
          hlines: [{ y: c, label: '目的の濃度' }], marks: [{ x: V2 * 1e3, y: c }] },
      });
    }
    if (mode === 'mix') {
      const C2 = q(v, 'c2', { label: '溶液 2 の濃度', dim: 'conc', unit: 'mol/L' }); if (C2.error) return fail(C2.error);
      const V2 = q(v, 'v2', { label: '溶液 2 の体積', dim: 'volume', unit: 'mL' }); if (V2.error) return fail(V2.error);
      convStep(steps, V2, 'L'); convStep(steps, C2, 'mol/L');
      const sig = sigFor(ctx, [C1, V1, C2, V2]);
      const n2 = C2.value * V2.value, c = (n1 + n2) / (V1.value + V2.value);
      steps.push({ tex: `n=${fmtMid(C1.value, sig)}\\times${fmtMid(V1.value, sig)}+${fmtMid(C2.value, sig)}\\times${fmtMid(V2.value, sig)}=${fmtMid(n1 + n2, sig)}\\ \\mathrm{mol}`, ask: { key: 'n', label: '溶質の物質量の合計', value: n1 + n2, unit: 'mol' } });
      steps.push({ tex: `c=\\dfrac{${fmtMid(n1 + n2, sig)}}{${fmtMid(V1.value, sig)}+${fmtMid(V2.value, sig)}}=${fmtMid(c, sig)}\\ \\mathrm{mol/L}`, note: '混合後の体積を、2 つの体積の和とみなす（近似）', ask: { key: 'c', label: '混合後のモル濃度', value: c, unit: 'mol/L' } });
      return report({
        given: [{ label: '溶液 1', tex: `${qTeX(C1.raw, C1.sig, C1.unit)},\\ ${qTeX(V1.raw, V1.sig, V1.unit)}` }, { label: '溶液 2', tex: `${qTeX(C2.raw, C2.sig, C2.unit)},\\ ${qTeX(V2.raw, V2.sig, V2.unit)}` }],
        target: '混合後のモル濃度',
        laws: [{ name: '溶質の物質量の保存', tex: 'c_1V_1+c_2V_2=c(V_1+V_2)', law: 'molarity' }],
        why: '混ぜても溶質の物質量は足し算になる（反応しない場合）。濃度そのものは足し算にならない。',
        steps, units: '$\\mathrm{mol/L}\\times\\mathrm L=\\mathrm{mol}$。体積は L にそろえる。',
        result: [{ label: '混合後の濃度', tex: qTeX(c, sig, 'mol/L'), value: c, unit: 'mol/L', sig }],
        notes: ['溶質どうし・溶質と相手が反応するとき（酸と塩基など）は、このツールではなく反応の量的関係で考える。'],
        warnings: ['体積は正確には足し算にならない（水とエタノールを混ぜると体積は減る）。薄い水溶液どうしでは、高校化学では足し算で近似するのがふつう。', ambiguousNote([C1, V1, C2, V2], ctx), lowConcNote(c)].filter(Boolean),
        chart: { type: 'line', x: { label: '溶液 2 の体積', unit: 'mL', min: 0 }, y: { label: '混合後の濃度', unit: 'mol/L', min: 0 },
          series: [{ name: '溶液 2 を加える量を変えたとき', pts: Array.from({ length: 21 }, (_, k) => { const w = V2.value * 2 * k / 20; return [w * 1000, (n1 + C2.value * w) / (V1.value + w)]; }) }],
          hlines: [{ y: C1.value, label: '溶液 1' }, { y: C2.value, label: '溶液 2' }], marks: [{ x: V2.value * 1000, y: c }] },
      });
    }
    const know = v.know === 'c2' ? 'c2' : 'v2';
    let C2, V2;
    if (know === 'v2') { V2 = q(v, 'v2', { label: '薄めた後の体積', dim: 'volume', unit: 'mL' }); if (V2.error) return fail(V2.error); convStep(steps, V2, 'L'); }
    else { C2 = q(v, 'c2', { label: '薄めた後の濃度', dim: 'conc', unit: 'mol/L' }); if (C2.error) return fail(C2.error); convStep(steps, C2, 'mol/L'); }
    const sig = sigFor(ctx, [C1, V1, V2, C2]);
    steps.push({ tex: `n=c_1V_1=${fmtMid(C1.value, sig)}\\times${fmtMid(V1.value, sig)}=${fmtMid(n1, sig)}\\ \\mathrm{mol}`, note: '水を加えても溶質の物質量は変わらない', ask: { key: 'n', label: '溶質の物質量', value: n1, unit: 'mol' } });
    let c2, v2;
    if (know === 'v2') {
      v2 = V2.value;
      if (v2 < V1.value) return fail(`薄めた後の体積（${fmt(v2 * 1000, 3)} mL）が、とった体積（${fmt(V1.value * 1000, 3)} mL）より小さくなっています。希釈では体積は増えます`);
      c2 = n1 / v2;
      steps.push({ tex: `c_2=\\dfrac{n}{V_2}=\\dfrac{${fmtMid(n1, sig)}}{${fmtMid(v2, sig)}}=${fmtMid(c2, sig)}\\ \\mathrm{mol/L}`, ask: { key: 'c2', label: '薄めた後の濃度', value: c2, unit: 'mol/L' } });
    } else {
      c2 = C2.value;
      if (c2 > C1.value) return fail('薄めた後の濃度が、もとの濃度より大きくなっています。水を加えて濃くすることはできません');
      v2 = n1 / c2;
      steps.push({ tex: `V_2=\\dfrac{n}{c_2}=\\dfrac{${fmtMid(n1, sig)}}{${fmtMid(c2, sig)}}=${fmtMid(v2, sig)}\\ \\mathrm L=${fmtMid(v2 * 1000, sig)}\\ \\mathrm{mL}`, ask: { key: 'v2', label: '薄めた後の全体積（mL）', value: v2 * 1000, unit: 'mL' } });
    }
    const factor = C1.value / c2;
    steps.push({ tex: `\\dfrac{c_1}{c_2}=\\dfrac{V_2}{V_1}=${fmtMid(factor, sig)}\\ \\text{倍に希釈}`, note: '濃度の比と体積の比は逆数の関係' });
    return report({
      given: [{ label: 'もとの溶液', tex: `${qTeX(C1.raw, C1.sig, C1.unit)},\\ ${qTeX(V1.raw, V1.sig, V1.unit)}` }, know === 'v2' ? { label: '薄めた後の全体積', tex: qTeX(V2.raw, V2.sig, V2.unit) } : { label: '薄めた後の濃度', tex: qTeX(C2.raw, C2.sig, C2.unit) }],
      target: know === 'v2' ? '薄めた後の濃度' : '薄めた後の全体積（加える水の量の目安）',
      laws: [{ name: '希釈の関係', tex: 'c_1V_1=c_2V_2', law: 'molarity' }],
      why: '水を加えても溶質の粒子は増えも減りもしない。溶質の物質量 $n=cV$ が希釈の前後で等しいことから、$c_1V_1=c_2V_2$。',
      steps,
      units: '両辺の V の単位がそろっていれば、mL のままでも比は正しい（$c_1V_1=c_2V_2$ は両辺に同じ単位が入る）。物質量そのものを出すときだけ L に直す。',
      result: [
        { label: '薄めた後の濃度', tex: qTeX(c2, sig, 'mol/L'), value: c2, unit: 'mol/L', sig },
        { label: '薄めた後の全体積', tex: qTeX(v2 * 1000, sig, 'mL'), value: v2 * 1000, unit: 'mL', sig },
        { label: '希釈の倍率', tex: `${fmt(factor, sig)}\\ \\text{倍}`, value: factor, unit: '', sig },
      ],
      notes: [
        `実験では、もとの溶液をホールピペットで ${fmt(V1.value * 1000, 3)} mL とり、${fmt(v2 * 1000, 3)} mL のメスフラスコに入れて標線まで水を加える。`,
        `加える水はおよそ ${fmt((v2 - V1.value) * 1000, 2)} mL だが、体積は正確には足し算にならないので「水を何 mL 加える」ではなく「全体を何 mL にする」で考える。`,
      ],
      warnings: [ambiguousNote([C1, V1, V2, C2], ctx), lowConcNote(c2)].filter(Boolean),
      chart: { type: 'line', x: { label: '薄めた後の全体積', unit: 'mL', min: 0 }, y: { label: 'モル濃度', unit: 'mol/L', min: 0 },
        series: [{ name: `溶質 ${Number(n1.toPrecision(3))} mol を含む溶液（c = n / V）`, pts: Array.from({ length: 40 }, (_, k) => { const vv = V1.value * (1 + k * (Math.max(3, 1.5 * factor) - 1) / 39); return [vv * 1000, n1 / vv]; }) }],
        marks: [{ x: V1.value * 1000, y: C1.value, label: '希釈前' }, { x: v2 * 1000, y: c2, label: '希釈後' }],
        aria: '希釈したときの体積と濃度（反比例）' },
    });
  },
  practice: {
    levels: [0, 1, 2],
    gen(level, R) {
      if (level === 0) {
        const [c1, v1, v2] = R.pick([['1.0', '10', '100'], ['0.50', '20', '100'], ['2.0', '25', '250'], ['6.0', '50', '300']]);
        return { vals: { mode: 'dilute', c1, 'c1@u': 'mol/L', v1, 'v1@u': 'mL', know: 'v2', v2, 'v2@u': 'mL', c2: '', 'c2@u': 'mol/L' }, prompt: `${c1} mol/L の溶液 ${v1} mL に水を加えて ${v2} mL にした。濃度は何 mol/L か。`, asks: ['n', 'c2'] };
      }
      if (level === 1) {
        const [c1, c2, v1] = R.pick([['6.0', '0.10', '10'], ['12', '1.0', '20'], ['18', '3.0', '10']]);
        return { vals: { mode: 'dilute', c1, 'c1@u': 'mol/L', v1, 'v1@u': 'mL', know: 'c2', c2, 'c2@u': 'mol/L', v2: '', 'v2@u': 'mL' }, prompt: `${c1} mol/L の溶液 ${v1} mL を薄めて ${c2} mol/L にしたい。全体を何 mL にすればよいか。`, asks: ['n', 'v2'] };
      }
      const [c1, v1, c2, v2] = R.pick([['0.10', '200', '0.40', '100'], ['1.0', '50', '0.20', '150'], ['0.50', '300', '0.10', '200']]);
      return { vals: { mode: 'mix', c1, 'c1@u': 'mol/L', v1, 'v1@u': 'mL', c2, 'c2@u': 'mol/L', v2, 'v2@u': 'mL' }, prompt: `${c1} mol/L の NaCl 水溶液 ${v1} mL と ${c2} mol/L の NaCl 水溶液 ${v2} mL を混ぜた。混合後の濃度を求めよ（体積は足し算できるとする）。`, asks: ['n', 'c'] };
    },
  },
};

// =====================================================================================
// mixture：混合物の組成
// =====================================================================================
const XMODE = { mol: '全体の質量と物質量', gas: '気体の全質量と標準状態の体積', product: '全体の質量と、生じた物質の量' };
const mixture = {
  id: 'mixture', theme: 'mixture', name: '混合物の組成',
  goal: '2 成分の混合物の各成分の量を、2 つの条件から連立方程式で求める',
  defaults: { A: 'CO', B: 'CO2', mode: 'gas', m: '7.2', 'm@u': 'g', n: '4.48', 'n@u': 'L', kA: '1', kB: '1' },
  inputs: (v) => [
    { key: 'A', type: 'formula', label: '成分 A' }, { key: 'B', type: 'formula', label: '成分 B' },
    { key: 'mode', type: 'select', label: 'わかっている条件', options: Object.entries(XMODE) },
    { key: 'm', type: 'qty', label: '混合物の全質量', units: ['g', 'mg', 'kg'] },
    v.mode === 'gas' ? { key: 'n', type: 'qty', label: '混合気体の体積（標準状態）', units: ['L', 'mL'] }
      : v.mode === 'product' ? { key: 'n', type: 'qty', label: '生じた物質の量', units: ['mol', 'L', 'mL', 'mmol'], help: '気体なら標準状態の体積でもよい' }
        : { key: 'n', type: 'qty', label: '全体の物質量', units: ['mol', 'mmol'] },
    ...(v.mode === 'product' ? [
      { key: 'kA', type: 'number', label: 'A 1 mol から生じる量（mol）', help: '反応式の係数の比。例：Mg + 2HCl → MgCl₂ + H₂ なら 1' },
      { key: 'kB', type: 'number', label: 'B 1 mol から生じる量（mol）', help: '例：2Al + 6HCl → 2AlCl₃ + 3H₂ なら 1.5' }] : []),
  ],
  compute(v, ctx) {
    const MA = molar(v.A, ctx); if (MA.error) return fail(MA.error);
    const MB = molar(v.B, ctx); if (MB.error) return fail(MB.error);
    const mode = v.mode in XMODE ? v.mode : 'mol';
    const Mt = q(v, 'm', { label: '全質量', dim: 'mass', unit: 'g' }); if (Mt.error) return fail(Mt.error);
    const Nt = q(v, 'n', { label: mode === 'gas' ? '体積' : '物質量', dims: mode === 'gas' ? ['volume'] : ['amount', 'volume'], unit: mode === 'gas' ? 'L' : 'mol' }); if (Nt.error) return fail(Nt.error);
    let kA = 1, kB = 1;
    if (mode === 'product') {
      const a = parseNum(v.kA), b = parseNum(v.kB);
      if (!a.ok || !b.ok || a.value < 0 || b.value < 0) return fail('A・B 1 mol から生じる量を 0 以上の数で入れてください（係数の比）');
      kA = a.value; kB = b.value;
    }
    const sig = sigFor(ctx, [Mt, Nt]);
    const steps = [];
    convStep(steps, Mt, 'g'); convStep(steps, Nt, Nt.dim === 'volume' ? 'L' : 'mol');
    const nt = Nt.dim === 'volume' ? Nt.value / 22.4 : Nt.value;
    if (Nt.dim === 'volume') steps.push({ tex: `\\dfrac{${fmtMid(Nt.value, sig)}}{22.4}=${fmtMid(nt, sig)}\\ \\mathrm{mol}`, ask: { key: 'nt', label: mode === 'gas' ? '混合気体の物質量' : '生じた気体の物質量', value: nt, unit: 'mol' } });
    const a1 = cleanFloat(MA.M), b1 = cleanFloat(MB.M);
    const det = a1 * kB - b1 * kA;
    if (Math.abs(det) < 1e-12) return fail('この 2 つの条件では A と B を区別できません（モル質量と生じる量の比が同じ）。別の条件が必要です');
    const x = (Mt.value * kB - b1 * nt) / det, y = (a1 * nt - Mt.value * kA) / det;
    steps.push({ tex: `\\begin{cases} ${a1}x+${b1}y=${fmtMid(Mt.value, sig)} & (\\text{質量})\\\\ ${kA === 1 ? '' : fmtMid(kA, 4)}x+${kB === 1 ? '' : fmtMid(kB, 4)}y=${fmtMid(nt, sig)} & (${mode === 'product' ? '\\text{生じた量}' : '\\text{物質量}'}) \\end{cases}`, note: `A を x mol、B を y mol とおく` });
    if (x < -1e-9 || y < -1e-9) return fail(`解くと ${x < 0 ? 'A' : 'B'} の物質量が負になります（x = ${fmt(x, 3)}, y = ${fmt(y, 3)}）。この質量と${mode === 'gas' ? '体積' : '量'}の組み合わせは、A と B の混合物ではありえません。数値か物質を確かめてください`);
    steps.push({ tex: `x=${fmtMid(x, sig)}\\ \\mathrm{mol},\\quad y=${fmtMid(y, sig)}\\ \\mathrm{mol}`, ask: { key: 'x', label: `${v.A} の物質量`, value: x, unit: 'mol' } });
    steps.push({ tex: `m_{\\mathrm A}=${fmtMid(x, sig)}\\times${a1}=${fmtMid(x * a1, sig)}\\ \\mathrm g,\\quad m_{\\mathrm B}=${fmtMid(y * b1, sig)}\\ \\mathrm g`, ask: { key: 'mA', label: `${v.A} の質量`, value: x * a1, unit: 'g' } });
    const wA = x * a1 / Mt.value, xA = x / (x + y);
    const result = [
      { label: `${v.A}`, tex: `${qTeX(x, sig, 'mol')} = ${qTeX(x * a1, sig, 'g')}`, value: x * a1, unit: 'g', sig },
      { label: `${v.B}`, tex: `${qTeX(y, sig, 'mol')} = ${qTeX(y * b1, sig, 'g')}`, value: y * b1, unit: 'g', sig },
      { label: '質量の割合（A）', tex: `${fmt(wA * 100, sig)}\\ \\%`, value: wA * 100, unit: '%', sig },
      { label: '物質量の割合（A）', tex: `${fmt(xA * 100, sig)}\\ \\%`, value: xA * 100, unit: '%', sig },
    ];
    const avg = mode !== 'product' ? Mt.value / nt : null;
    if (avg) {
      steps.push({ tex: `\\bar M=\\dfrac{${fmtMid(Mt.value, sig)}}{${fmtMid(nt, sig)}}=${fmtMid(avg, sig)}\\ \\mathrm{g/mol}`, note: '平均分子量。A と B のモル質量の間にあるはず' });
      result.push({ label: '平均モル質量', tex: qTeX(avg, sig, 'g/mol'), value: avg, unit: 'g/mol', sig });
    }
    return report({
      given: [{ label: '成分', tex: `${ceTeX(v.A)},\\ ${ceTeX(v.B)}` }, { label: '全質量', tex: qTeX(Mt.raw, Mt.sig, Mt.unit) }, { label: XMODE[mode].split('と').pop(), tex: qTeX(Nt.raw, Nt.sig, Nt.unit) }],
      target: '各成分の物質量・質量と割合',
      laws: [{ name: '物質量の定義', tex: 'm=nM', law: 'mole-def' }, ...(mode === 'product' ? [{ name: '化学反応式の量的関係', tex: 'n_{\\text{生成物}}=k_{\\mathrm A}x+k_{\\mathrm B}y', law: 'mass-conservation' }] : []), ...(Nt.dim === 'volume' ? [{ name: '標準状態の気体のモル体積', tex: '22.4\\,\\mathrm{L/mol}', law: 'molar-volume' }] : [])],
      why: '未知数は A と B の物質量の 2 つなので、独立な条件が 2 つあれば決まる。質量はモル質量で、生じる量は反応式の係数の比で、それぞれ物質量の 1 次式になる。',
      steps,
      units: '質量の式は g、もう一方の式は mol でそろえる（体積は 22.4 L/mol で mol に直してから）。',
      result,
      notes: [
        avg ? `平均モル質量 ${fmt(avg, 3)} は、${v.A}（${a1}）と ${v.B}（${b1}）の間の値になる。範囲の外なら、データか物質がまちがっている。` : '一方だけが反応する（k = 0）ときは、生じた量から直接その成分の量が決まる。',
        '別解：平均モル質量からの「てんびん（内分）」でも物質量の比が出る：$x:y=(\\bar M-M_{\\mathrm B}):(M_{\\mathrm A}-\\bar M)$。',
      ],
      warnings: [ambiguousNote([Mt, Nt], ctx), approxNote(MA), approxNote(MB)].filter(Boolean),
      chart: avg ? { type: 'line', x: { label: `${v.A} の物質量の割合`, unit: '%', min: 0, max: 100 }, y: { label: '平均モル質量', unit: 'g/mol' },
        series: [{ name: '割合を変えたときの平均モル質量', pts: [[0, b1], [100, a1]] }], marks: [{ x: xA * 100, y: avg, label: '今の混合物' }], hlines: [{ y: a1, label: v.A }, { y: b1, label: v.B }] } : null,
    });
  },
  practice: {
    levels: [2, 3],
    gen(level, R) {
      if (level === 2) {
        const [A, B, nA, nB] = R.pick([['CO', 'CO2', 0.10, 0.10], ['CH4', 'C2H6', 0.20, 0.10], ['N2', 'O2', 0.40, 0.10], ['H2', 'CO2', 0.30, 0.20]]);
        const MM = { CO: 28, CO2: 44, CH4: 16, C2H6: 30, N2: 28, O2: 32, H2: 2 };
        const m = strSig(nA * MM[A] + nB * MM[B], 2), V = strSig((nA + nB) * 22.4, 3);
        return { vals: { A, B, mode: 'gas', m, 'm@u': 'g', n: V, 'n@u': 'L', kA: '1', kB: '1' }, prompt: `${A} と ${B} の混合気体は、標準状態で ${V} L、質量 ${m} g であった。${A} の物質量と質量を求めよ。`, asks: ['nt', 'x', 'mA'] };
      }
      const [nA, nB] = R.pick([[0.10, 0.10], [0.050, 0.10], [0.20, 0.10]]);
      const m = strSig(nA * 24 + nB * 27, 2), V = strSig((nA + 1.5 * nB) * 22.4, 3);
      return { vals: { A: 'Mg', B: 'Al', mode: 'product', m, 'm@u': 'g', n: V, 'n@u': 'L', kA: '1', kB: '1.5' }, prompt: `Mg と Al の混合物 ${m} g に十分な塩酸を加えると、H₂ が標準状態で ${V} L 発生した。Mg の物質量と質量を求めよ。`, asks: ['nt', 'x', 'mA'] };
    },
  },
};

export const TOOLS = [mole, stoich, yieldTool, conc, prep, dilute, mixture];
