// 計算トレーニング（v0.8.5。Lemma v0.70 の js/drill.js の仕組みを化学に移植）
//   テンプレートから化学の計算問題をその場で作り、入力した数値を自動採点する（有効数字の桁で判定：js/answer.js の「約」）。
//   同じテンプレート ID と乱数の種からは同じ問題ができる（記録 state.drill.log には ID と種だけを残す）。
import { parseSpec, checkField, numOf, sciTeX, roundSig } from './answer.js';
import { addDrillLog } from './store.js';
import { LEVELS } from './catalog.js';

export const FILE_VERSION = '0.8.5';

// ---------------------------------------------------------------- 乱数
// テンプレートの中の乱数は rand を通す（makeFromTemplate が種から作った乱数に差し替える）。Math.random を直接呼ばないこと
let rand = () => Math.random();
export function rngFrom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ri = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
// a〜b の範囲で step 刻みの値（小数の誤差を消す）
const rs = (a, b, step) => { const n = Math.round((b - a) / step); return +(a + step * ri(0, n)).toFixed(6); };

// 数値の書き方：有効数字 sig 桁の TeX（0.001〜9999 は小数、ほかは ×10^n）
const N = (v, sig) => sciTeX(v, sig);
// 問題文で与える数値（有効数字の桁をそろえて書く）
const G = (v, sig) => `$${N(v, sig)}$`;
// 単位は数式の外に書く（$…$ の直後に続けると $$ になるため）。細いすきまを入れる
const U = (u) => '\u2009' + u.replace('^\\circ C', '℃').replace('cm^3', 'cm³');

// 物質（化学式の TeX・モル質量）。原子量は H=1.0, C=12, N=14, O=16, Na=23, Mg=24, Al=27, S=32, Cl=35.5, K=39, Ca=40, Fe=56, Cu=64, Zn=65, Ag=108
const AW = { H: 1.0, C: 12, N: 14, O: 16, Na: 23, Mg: 24, Al: 27, S: 32, Cl: 35.5, K: 39, Ca: 40, Fe: 56, Cu: 64, Zn: 65, Ag: 108 };
const awText = (els) => els.map(e => `${e}=${e === 'H' ? '1.0' : AW[e]}`).join(',\\ ');
const SUB = {
  H2O: { ce: 'H2O', M: 18, el: ['H', 'O'], name: '水' },
  CO2: { ce: 'CO2', M: 44, el: ['C', 'O'], name: '二酸化炭素', gas: true },
  CH4: { ce: 'CH4', M: 16, el: ['H', 'C'], name: 'メタン', gas: true, H: 4 },
  NH3: { ce: 'NH3', M: 17, el: ['H', 'N'], name: 'アンモニア', gas: true, H: 3 },
  O2: { ce: 'O2', M: 32, el: ['O'], name: '酸素', gas: true },
  N2: { ce: 'N2', M: 28, el: ['N'], name: '窒素', gas: true },
  NaCl: { ce: 'NaCl', M: 58.5, el: ['Na', 'Cl'], name: '塩化ナトリウム' },
  NaOH: { ce: 'NaOH', M: 40, el: ['H', 'O', 'Na'], name: '水酸化ナトリウム' },
  C6H12O6: { ce: 'C6H12O6', M: 180, el: ['H', 'C', 'O'], name: 'グルコース', H: 12 },
  CaCO3: { ce: 'CaCO3', M: 100, el: ['C', 'O', 'Ca'], name: '炭酸カルシウム' },
  H2SO4: { ce: 'H2SO4', M: 98, el: ['H', 'O', 'S'], name: '硫酸' },
  KCl: { ce: 'KCl', M: 74.5, el: ['Cl', 'K'], name: '塩化カリウム' },
  C2H5OH: { ce: 'C2H5OH', M: 46, el: ['H', 'C', 'O'], name: 'エタノール', H: 6 },
  C12H22O11: { ce: 'C12H22O11', M: 342, el: ['H', 'C', 'O'], name: 'スクロース' },
  urea: { ce: 'CO(NH2)2', M: 60, el: ['H', 'C', 'N', 'O'], name: '尿素' },
};
// 与える値（テンプレートでは「原子量 H=1.0,\\ O=16,\\ 定数の名前\\ 値」の形の TeX で書く）→ 「ただし、原子量 $…$、定数の名前 $値$ とする。」の HTML
export function givenHTML(g) {
  if (!g) return '';
  const items = String(g).split(',\\ ').map(x => x.trim()).filter(Boolean);
  const atoms = [], rest = [];
  for (const it of items) {
    if (/^[A-Z][a-z]?=[\d.]+$/.test(it)) { atoms.push(it); continue; }
    const k = it.indexOf('\\ ');
    if (k < 0) { rest.push(it); continue; }
    const label = it.slice(0, k), m = it.slice(k + 2).match(/^(.*?)((?:（[^）]*）)?)$/);
    rest.push(`${label} $${m[1]}$${m[2]}`);
  }
  const parts = [...(atoms.length ? [`原子量 $\\mathrm{${atoms.join(',\\ ')}}$`] : []), ...rest];
  return `ただし、${parts.join('、')}とする。`;
}
const ce = (k) => `$\\ce{${SUB[k].ce}}$`;
const NA = 6.0e23, VM = 22.4, R = 8.3e3, F = 9.65e4;

// ---------------------------------------------------------------- テンプレート
// T(id, level, sec, gen)
//   id    ：「分野.名前」。一度出した ID は変えない・消さない（記録が ID で問題を作り直すため）
//   level ：難しさ（0 基礎・1 標準・2 入試基礎・3 入試標準。js/catalog.js の LEVELS）
//   sec   ：目安の秒数
//   gen   ：() → { q: 問題文（$…$ の数式・\ce を含む HTML）, ask: 問い方, v: 正解の値, sig: 有効数字の桁, unit: 単位（[ ] の中）,
//               exact?: true（整数・pH など、桁で丸めずに「値そのもの」で採点）,
//               look: ヒント1 着眼点, how: ヒント2 使う関係, step: ヒント3 立式 }
const T = (id, level, sec, gen) => ({ id, level, sec, gen });

const GEN = {
  // ---------------------------------------------------------------- 物質量
  mol: [
    T('mol.mass-to-mol', 0, 20, () => {
      const k = pick(['H2O', 'CO2', 'NaCl', 'CH4', 'NaOH', 'C6H12O6', 'NH3', 'CaCO3', 'H2SO4']), s = SUB[k];
      const m = rs(1.0, 9.9, 0.1) * pick([1, 10]);
      return { q: `${s.name} ${ce(k)} ${G(m, 3)}${U('g')} の物質量`, ask: 'を求めよ', v: m / s.M, sig: 3, unit: 'mol',
        given: awText(s.el), look: 'モル質量（1 mol あたりの質量）で割る', how: '$n=\\dfrac{m}{M}$', step: `$M=${s.M}\\,\\mathrm{g/mol}$ なので $n=\\dfrac{${N(m, 3)}}{${s.M}}$` };
    }),
    T('mol.mol-to-mass', 0, 20, () => {
      const k = pick(['H2O', 'CO2', 'NaCl', 'CH4', 'NaOH', 'NH3', 'CaCO3', 'H2SO4', 'KCl']), s = SUB[k];
      const n = rs(0.10, 0.95, 0.05) * pick([1, 10]);
      return { q: `${s.name} ${ce(k)} ${G(n, 2)}${U('mol')} の質量`, ask: 'を求めよ', v: n * s.M, sig: 2, unit: 'g',
        given: awText(s.el), look: '物質量にモル質量をかける', how: '$m=nM$', step: `$m=${N(n, 2)}\\times${s.M}$` };
    }),
    T('mol.particles', 0, 25, () => {
      const k = pick(['H2O', 'CO2', 'CH4', 'NH3', 'O2', 'N2']), s = SUB[k];
      const m = rs(1.0, 9.0, 0.5) * pick([1, 10]);
      return { q: `${s.name} ${ce(k)} ${G(m, 2)}${U('g')} に含まれる分子の数`, ask: 'を求めよ', v: m / s.M * NA, sig: 2, unit: '個',
        given: `${awText(s.el)},\\ アボガドロ定数\\ 6.0\\times10^{23}\\,/\\mathrm{mol}`, look: 'まず物質量を求め、1 mol の粒子の数をかける', how: '$N=\\dfrac{m}{M}\\times N_\\mathrm{A}$', step: `$\\dfrac{${N(m, 2)}}{${s.M}}\\times6.0\\times10^{23}$` };
    }),
    T('mol.gas-volume', 0, 20, () => {
      const k = pick(['CO2', 'CH4', 'NH3', 'O2', 'N2']), s = SUB[k];
      const m = rs(1.0, 9.9, 0.1) * pick([1, 10]);
      return { q: `${s.name} ${ce(k)} ${G(m, 3)}${U('g')} が標準状態で占める体積`, ask: 'を求めよ', v: m / s.M * VM, sig: 3, unit: 'L',
        given: `${awText(s.el)},\\ 標準状態の気体のモル体積\\ 22.4\\,\\mathrm{L/mol}`, look: '物質量を求め、1 mol の体積 22.4 L をかける', how: '$V=\\dfrac{m}{M}\\times22.4$', step: `$\\dfrac{${N(m, 3)}}{${s.M}}\\times22.4$` };
    }),
    T('mol.atoms-in', 1, 40, () => {
      const k = pick(['CH4', 'NH3', 'H2O', 'C2H5OH', 'C6H12O6']), s = SUB[k], h = s.H || 2;
      const m = rs(1.0, 9.0, 0.5) * pick([1, 10]);
      return { q: `${s.name} ${ce(k)} ${G(m, 2)}${U('g')} に含まれる水素原子の数`, ask: 'を求めよ', v: m / s.M * h * NA, sig: 2, unit: '個',
        given: `${awText(s.el)},\\ アボガドロ定数\\ 6.0\\times10^{23}\\,/\\mathrm{mol}`, look: '分子の数に、1分子に含まれる水素原子の数をかける', how: `1分子に H が ${h} 個`, step: `$\\dfrac{${N(m, 2)}}{${s.M}}\\times${h}\\times6.0\\times10^{23}$` };
    }),
    T('mol.molar-mass-gas', 1, 40, () => {
      const k = pick(['CO2', 'CH4', 'NH3', 'O2', 'N2']), s = SUB[k];
      const V = rs(1.12, 8.96, 0.56), m = roundSig(V / VM * s.M, 3);
      return { q: `ある気体 ${G(m, 3)}${U('g')} は、標準状態で ${G(V, 3)}${U('L')} を占めた。この気体のモル質量`, ask: 'を求めよ', v: m / (V / VM), sig: 3, unit: 'g/mol',
        given: '標準状態の気体のモル体積\\ 22.4\\,\\mathrm{L/mol}', look: '体積から物質量を出し、質量を物質量で割る', how: '$M=\\dfrac{m}{n},\\ n=\\dfrac{V}{22.4}$', step: `$n=\\dfrac{${N(V, 3)}}{22.4}$ を使って $M=\\dfrac{${N(m, 3)}}{n}$` };
    }),
    T('mol.hydrate', 2, 70, () => {
      const x = pick([2, 5, 6, 7, 10]), salt = x === 5 ? { ce: 'CuSO4', M: 160, el: 'Cu=64,\\ S=32,\\ O=16,\\ H=1.0' } : x === 10 ? { ce: 'Na2CO3', M: 106, el: 'Na=23,\\ C=12,\\ O=16,\\ H=1.0' } : x === 7 ? { ce: 'MgSO4', M: 120, el: 'Mg=24,\\ S=32,\\ O=16,\\ H=1.0' } : x === 6 ? { ce: 'CoCl2', M: 130, el: 'Co=59,\\ Cl=35.5,\\ O=16,\\ H=1.0' } : { ce: 'CaSO4', M: 136, el: 'Ca=40,\\ S=32,\\ O=16,\\ H=1.0' };
      const n = rs(0.0100, 0.0400, 0.0050), m = roundSig(n * (salt.M + 18 * x), 3), m2 = roundSig(n * salt.M, 3);
      return { q: `$\\ce{${salt.ce}}\\cdot x\\ce{H2O}$ の結晶 ${G(m, 3)}${U('g')} を加熱して水和水をすべて除くと、${G(m2, 3)}${U('g')} になった。$x$`, ask: 'を求めよ（整数）', v: x, sig: 1, unit: '', exact: true,
        given: `${salt.el}`, look: '無水塩の物質量と、失われた水の物質量を比べる', how: `$\\ce{${salt.ce}}$ 1 mol あたり水 $x$ mol`, step: `無水塩 $\\dfrac{${N(m2, 3)}}{${salt.M}}$ mol、水 $\\dfrac{${N(m - m2, 3)}}{18}$ mol の比が $1:x$` };
    }),
  ],
  // ---------------------------------------------------------------- 濃度
  conc: [
    T('conc.molarity', 0, 25, () => {
      const k = pick(['NaCl', 'NaOH', 'C6H12O6', 'KCl', 'urea']), s = SUB[k];
      const m = rs(1.0, 9.9, 0.1) * pick([1, 10]), V = pick([100, 200, 250, 500]);
      return { q: `${s.name} ${ce(k)} ${G(m, 3)}${U('g')} を水に溶かして ${V}${U('mL')} にした溶液のモル濃度`, ask: 'を求めよ', v: m / s.M / (V / 1000), sig: 3, unit: 'mol/L',
        given: awText(s.el), look: '溶質の物質量を、溶液の体積（L）で割る', how: '$c=\\dfrac{n}{V}$（体積は L にする）', step: `$\\dfrac{${N(m, 3)}/${s.M}}{${V / 1000}}$` };
    }),
    T('conc.mass-needed', 0, 25, () => {
      const k = pick(['NaCl', 'NaOH', 'C6H12O6', 'KCl', 'CaCO3']), s = SUB[k];
      const c = rs(0.10, 0.50, 0.05), V = pick([100, 200, 250, 500]);
      return { q: `${G(c, 2)}${U('mol/L')} の${s.name}水溶液を ${V}${U('mL')} つくるのに必要な ${ce(k)} の質量`, ask: 'を求めよ', v: c * V / 1000 * s.M, sig: 2, unit: 'g',
        given: awText(s.el), look: '必要な物質量を求め、質量に直す', how: '$n=cV,\\ m=nM$', step: `$${N(c, 2)}\\times\\dfrac{${V}}{1000}\\times${s.M}$` };
    }),
    T('conc.dilution', 0, 25, () => {
      const c1 = rs(0.50, 2.00, 0.10), V1 = pick([10.0, 20.0, 25.0, 50.0]), V2 = pick([100, 200, 250, 500]);
      return { q: `${G(c1, 2)}${U('mol/L')} の塩酸 ${G(V1, 3)}${U('mL')} に水を加えて ${V2}${U('mL')} にした。この塩酸のモル濃度`, ask: 'を求めよ', v: c1 * V1 / V2, sig: 2, unit: 'mol/L',
        given: '', look: '薄めても溶質の物質量は変わらない', how: '$c_1V_1=c_2V_2$', step: `$c_2=\\dfrac{${N(c1, 2)}\\times${N(V1, 3)}}{${V2}}$` };
    }),
    T('conc.mix', 1, 45, () => {
      const c1 = rs(0.10, 0.90, 0.10), c2 = rs(0.10, 0.90, 0.10), V1 = pick([100, 200, 300]), V2 = pick([100, 200, 300]);
      return { q: `${G(c1, 2)}${U('mol/L')} の塩化ナトリウム水溶液 ${V1}${U('mL')} と、${G(c2, 2)}${U('mol/L')} の塩化ナトリウム水溶液 ${V2}${U('mL')} を混ぜた。混合後のモル濃度`, ask: 'を求めよ（体積は足し算できるとする）', v: (c1 * V1 + c2 * V2) / (V1 + V2), sig: 2, unit: 'mol/L',
        given: '', look: '溶質の物質量の合計を、体積の合計で割る', how: '$c=\\dfrac{c_1V_1+c_2V_2}{V_1+V_2}$', step: `$\\dfrac{${N(c1, 2)}\\times${V1}+${N(c2, 2)}\\times${V2}}{${V1 + V2}}$` };
    }),
    T('conc.molality', 1, 40, () => {
      const k = pick(['C6H12O6', 'urea', 'C12H22O11', 'NaCl']), s = SUB[k];
      const m = rs(1.0, 9.0, 0.5) * pick([1, 10]), W = pick([100, 200, 250, 500]);
      return { q: `${s.name} ${ce(k)} ${G(m, 2)}${U('g')} を水 ${W}${U('g')} に溶かした溶液の質量モル濃度`, ask: 'を求めよ', v: m / s.M / (W / 1000), sig: 2, unit: 'mol/kg',
        given: awText(s.el), look: '溶媒の質量（kg）あたりの溶質の物質量', how: '$m=\\dfrac{n}{W}$（W は溶媒の kg）', step: `$\\dfrac{${N(m, 2)}/${s.M}}{${W / 1000}}$` };
    }),
    T('conc.percent-to-molarity', 3, 70, () => {
      const p = pick([{ k: 'H2SO4', w: 98.0, d: 1.84 }, { k: 'H2SO4', w: 20.0, d: 1.14 }, { k: 'NaOH', w: 10.0, d: 1.11 }, { k: 'NaCl', w: 10.0, d: 1.07 }, { k: 'NaOH', w: 20.0, d: 1.22 }]), s = SUB[p.k];
      return { q: `質量パーセント濃度 ${G(p.w, 3)}%、密度 ${G(p.d, 3)}${U('g/cm^3')} の${s.name}水溶液のモル濃度`, ask: 'を求めよ', v: 1000 * p.d * p.w / 100 / s.M, sig: 3, unit: 'mol/L',
        given: awText(s.el), look: '溶液 1 L（1000 cm³）で考える', how: '溶液 1 L の質量 → 溶質の質量 → 物質量', step: `$\\dfrac{1000\\times${N(p.d, 3)}\\times\\dfrac{${N(p.w, 3)}}{100}}{${s.M}}$` };
    }),
  ],
  // ---------------------------------------------------------------- 化学反応の量的関係
  stoich: [
    T('stoich.combustion', 1, 45, () => {
      const f = pick([{ k: 'CH4', eq: 'CH4 + 2O2 -> CO2 + 2H2O', c: 1 }, { k: 'C2H5OH', eq: 'C2H5OH + 3O2 -> 2CO2 + 3H2O', c: 2 }, { k: 'C3H8', eq: 'C3H8 + 5O2 -> 3CO2 + 4H2O', c: 3, M: 44, name: 'プロパン' }]);
      const M = f.M || SUB[f.k].M, name = f.name || SUB[f.k].name;
      const m = rs(1.0, 9.0, 0.5) * pick([1, 10]);
      return { q: `${name}を完全燃焼させる。$\\ce{${f.eq}}$　${name} ${G(m, 2)}${U('g')} から生じる二酸化炭素の質量`, ask: 'を求めよ', v: m / M * f.c * 44, sig: 2, unit: 'g',
        given: 'H=1.0,\\ C=12,\\ O=16', look: '係数の比＝物質量の比', how: `燃料 1 mol から $\\ce{CO2}$ ${f.c} mol`, step: `$\\dfrac{${N(m, 2)}}{${M}}\\times${f.c}\\times44$` };
    }),
    T('stoich.hydrogen', 1, 45, () => {
      const mt = pick([{ el: 'Zn', M: 65, r: 1, eq: 'Zn + 2HCl -> ZnCl2 + H2', name: '亜鉛' }, { el: 'Mg', M: 24, r: 1, eq: 'Mg + 2HCl -> MgCl2 + H2', name: 'マグネシウム' }, { el: 'Al', M: 27, r: 1.5, eq: '2Al + 6HCl -> 2AlCl3 + 3H2', name: 'アルミニウム' }, { el: 'Fe', M: 56, r: 1, eq: 'Fe + 2HCl -> FeCl2 + H2', name: '鉄' }]);
      const m = rs(0.50, 5.00, 0.10);
      return { q: `${mt.name} ${G(m, 2)}${U('g')} に十分な量の塩酸を加えた。$\\ce{${mt.eq}}$　発生する水素の体積（標準状態）`, ask: 'を求めよ', v: m / mt.M * mt.r * VM, sig: 2, unit: 'L',
        given: `${mt.el}=${mt.M},\\ 標準状態の気体のモル体積\\ 22.4\\,\\mathrm{L/mol}`, look: '金属の物質量 → 係数の比で水素の物質量', how: `金属 1 mol から $\\ce{H2}$ ${mt.r} mol`, step: `$\\dfrac{${N(m, 2)}}{${mt.M}}\\times${mt.r}\\times22.4$` };
    }),
    T('stoich.limiting', 2, 80, () => {
      const nh = rs(0.10, 1.00, 0.10), no = rs(0.10, 1.00, 0.10), w = Math.min(nh, 2 * no) * 18;
      return { q: `水素 ${G(nh, 2)}${U('mol')} と酸素 ${G(no, 2)}${U('mol')} を反応させる。$\\ce{2H2 + O2 -> 2H2O}$　生じる水の質量`, ask: 'を求めよ', v: w, sig: 2, unit: 'g',
        given: 'H=1.0,\\ O=16', look: 'どちらが先になくなるか（過不足）を決める', how: '$\\ce{H2}:\\ce{O2}=2:1$ で反応する', step: `酸素 ${N(no, 2)} mol と反応する水素は ${N(2 * no, 2)} mol。足りない方の量で水の物質量が決まる` };
    }),
    T('stoich.yield', 2, 70, () => {
      const m = rs(2.0, 9.0, 0.5) * 10, yl0 = rs(0.60, 0.95, 0.05), prod = roundSig(m / 100 * 56 * yl0, 2), yl = prod / (m / 100 * 56);
      return { q: `炭酸カルシウム ${G(m, 2)}${U('g')} を加熱して酸化カルシウムをつくったところ、${G(prod, 2)}${U('g')} 得られた。$\\ce{CaCO3 -> CaO + CO2}$　収率（%）`, ask: 'を求めよ', v: yl * 100, sig: 2, unit: '%',
        given: 'C=12,\\ O=16,\\ Ca=40', look: 'すべて反応したときの量（理論量）と比べる', how: '収率 $=\\dfrac{\\text{実際の量}}{\\text{理論量}}\\times100$', step: `理論量は $\\dfrac{${N(m, 2)}}{100}\\times56$ g` };
    }),
    T('stoich.precipitate', 1, 50, () => {
      const c = rs(0.10, 0.50, 0.05), V = pick([20.0, 25.0, 40.0, 50.0]);
      return { q: `${G(c, 2)}${U('mol/L')} の塩化ナトリウム水溶液 ${G(V, 3)}${U('mL')} に、十分な量の硝酸銀水溶液を加えた。生じる塩化銀の質量`, ask: 'を求めよ', v: c * V / 1000 * 143.5, sig: 2, unit: 'g',
        given: 'Cl=35.5,\\ Ag=108', look: '$\\ce{Cl-}$ の物質量＝$\\ce{AgCl}$ の物質量', how: '$\\ce{Ag+ + Cl- -> AgCl}$、$\\ce{AgCl}=143.5$', step: `$${N(c, 2)}\\times\\dfrac{${N(V, 3)}}{1000}\\times143.5$` };
    }),
    T('stoich.alloy', 3, 150, () => {
      const x0 = rs(0.010, 0.060, 0.005), y0 = rs(0.010, 0.060, 0.005), m = roundSig(24 * x0 + 27 * y0, 3), Vh = roundSig((x0 + 1.5 * y0) * VM, 3), nH = Vh / VM;
      const y = (24 * nH - m) / 9, x = nH - 1.5 * y;
      return { q: `マグネシウムとアルミニウムの合金 ${G(m, 3)}${U('g')} に十分な量の塩酸を加えると、水素が標準状態で ${G(Vh, 3)}${U('L')} 発生した。合金中のマグネシウムの質量パーセント`, ask: 'を求めよ', v: 24 * x / m * 100, sig: 2, unit: '%',
        given: 'Mg=24,\\ Al=27,\\ 標準状態の気体のモル体積\\ 22.4\\,\\mathrm{L/mol}', look: '2つの金属の物質量を文字で置き、質量と水素の量で連立する', how: '$\\ce{Mg}$ 1 mol → $\\ce{H2}$ 1 mol、$\\ce{Al}$ 1 mol → $\\ce{H2}$ $\\frac32$ mol', step: `$24x+27y=${N(m, 3)},\\ x+\\dfrac32y=\\dfrac{${N(Vh, 3)}}{22.4}$` };
    }),
  ],
  // ---------------------------------------------------------------- 気体
  gas: [
    T('gas.pv-nrt', 1, 40, () => {
      const n = rs(0.10, 0.90, 0.10), V = pick([2.0, 5.0, 10, 20]), t = pick([0, 27, 77, 127, 227]), T0 = t + 273;
      return { q: `${G(n, 2)}${U('mol')} の気体を ${t}${U('^\\circ C')} で ${G(V, 2)}${U('L')} の容器に入れた。圧力`, ask: 'を求めよ', v: n * R * T0 / V, sig: 2, unit: 'Pa',
        given: '気体定数\\ R=8.3\\times10^3\\,\\mathrm{Pa\\cdot L/(K\\cdot mol)}', look: '気体の状態方程式。温度は K に直す', how: '$PV=nRT$', step: `$P=\\dfrac{${N(n, 2)}\\times8.3\\times10^3\\times${T0}}{${N(V, 2)}}$` };
    }),
    T('gas.boyle-charles', 1, 40, () => {
      const P1 = rs(1.0, 3.0, 0.5) * 1e5, V1 = rs(2.0, 9.0, 1.0), t1 = pick([27, 0, 57]), t2 = pick([127, 227, 327]), P2 = rs(1.0, 3.0, 0.5) * 1e5;
      const V2 = P1 * V1 / (t1 + 273) * (t2 + 273) / P2;
      return { q: `${t1}${U('^\\circ C')}、${G(P1, 2)}${U('Pa')} で ${G(V1, 2)}${U('L')} の気体を、${t2}${U('^\\circ C')}、${G(P2, 2)}${U('Pa')} にしたときの体積`, ask: 'を求めよ', v: V2, sig: 2, unit: 'L',
        given: '', look: '物質量が一定なら $\\dfrac{PV}{T}$ が一定', how: '$\\dfrac{P_1V_1}{T_1}=\\dfrac{P_2V_2}{T_2}$', step: `$V_2=\\dfrac{${N(P1, 2)}\\times${N(V1, 2)}}{${t1 + 273}}\\times\\dfrac{${t2 + 273}}{${N(P2, 2)}}$` };
    }),
    T('gas.molar-mass', 2, 70, () => {
      const M = pick([46, 58, 60, 74, 78, 32]), V = pick([0.50, 1.0]), t = pick([87, 97, 127]), T0 = t + 273, P = 1.0e5, m = roundSig(P * V / (R * T0) * M, 2);
      return { q: `ある液体を蒸発させると、${t}${U('^\\circ C')}、${G(P, 2)}${U('Pa')} で体積 ${G(V, 2)}${U('L')} の気体 ${G(m, 2)}${U('g')} になった。この物質の分子量`, ask: 'を求めよ', v: m * R * T0 / (P * V), sig: 2, unit: '',
        given: '気体定数\\ R=8.3\\times10^3\\,\\mathrm{Pa\\cdot L/(K\\cdot mol)}', look: '状態方程式に $n=\\dfrac{m}{M}$ を入れる', how: '$M=\\dfrac{mRT}{PV}$', step: `$\\dfrac{${N(m, 2)}\\times8.3\\times10^3\\times${T0}}{${N(P, 2)}\\times${N(V, 2)}}$` };
    }),
    T('gas.partial', 2, 60, () => {
      const a = rs(0.10, 0.90, 0.10), b = rs(0.10, 0.90, 0.10), P = rs(1.0, 5.0, 0.5) * 1e5;
      return { q: `窒素 ${G(a, 2)}${U('mol')} と酸素 ${G(b, 2)}${U('mol')} の混合気体の全圧が ${G(P, 2)}${U('Pa')} のとき、酸素の分圧`, ask: 'を求めよ', v: P * b / (a + b), sig: 2, unit: 'Pa',
        given: '', look: '分圧＝全圧×モル分率', how: '$p_{\\ce{O2}}=P\\times\\dfrac{n_{\\ce{O2}}}{n_{\\ce{N2}}+n_{\\ce{O2}}}$', step: `$${N(P, 2)}\\times\\dfrac{${N(b, 2)}}{${N(a + b, 2)}}$` };
    }),
    T('gas.average-mass', 1, 45, () => {
      const x = pick([0.20, 0.25, 0.40, 0.50, 0.60, 0.75]);
      return { q: `酸素と二酸化炭素を物質量の比 ${N(1 - x, 2)}:${N(x, 2)} で混ぜた気体の平均分子量`, ask: 'を求めよ', v: 32 * (1 - x) + 44 * x, sig: 3, unit: '',
        given: 'C=12,\\ O=16', look: '成分の分子量を、モル分率で重みをつけて平均する', how: '$\\overline{M}=\\sum x_iM_i$', step: `$32\\times${N(1 - x, 2)}+44\\times${N(x, 2)}$` };
    }),
  ],
  // ---------------------------------------------------------------- 酸・塩基
  acid: [
    T('acid.ph-strong', 0, 25, () => {
      const k = ri(1, 4);
      return { q: `$${N(10 ** -k, 2)}\\,\\mathrm{mol/L}$ の塩酸の pH`, ask: 'を求めよ（電離度 1）', v: k, sig: 1, unit: '', exact: true,
        given: '', look: '強酸は完全に電離するので $[\\ce{H+}]$＝酸の濃度', how: '$\\mathrm{pH}=-\\log_{10}[\\ce{H+}]$', step: `$[\\ce{H+}]=1.0\\times10^{-${k}}\\,\\mathrm{mol/L}$` };
    }),
    T('acid.ph-base', 1, 40, () => {
      const k = ri(1, 4);
      return { q: `$${N(10 ** -k, 2)}\\,\\mathrm{mol/L}$ の水酸化ナトリウム水溶液の pH`, ask: 'を求めよ（電離度 1、水のイオン積 $1.0\\times10^{-14}\\,\\mathrm{(mol/L)^2}$）', v: 14 - k, sig: 2, unit: '', exact: true,
        given: '', look: 'まず $[\\ce{OH-}]$、次に水のイオン積で $[\\ce{H+}]$', how: '$[\\ce{H+}][\\ce{OH-}]=1.0\\times10^{-14}$', step: `$[\\ce{H+}]=\\dfrac{1.0\\times10^{-14}}{1.0\\times10^{-${k}}}$` };
    }),
    T('acid.titration', 1, 45, () => {
      const acid = pick([{ n: '硫酸', ce: 'H2SO4', v: 2 }, { n: '塩酸', ce: 'HCl', v: 1 }, { n: 'シュウ酸水溶液', ce: '(COOH)2', v: 2 }]);
      const c1 = rs(0.050, 0.200, 0.010), V1 = pick([10.0, 20.0, 25.0]), c2 = rs(0.080, 0.200, 0.010), V2 = roundSig(acid.v * c1 * V1 / c2, 3);
      return { q: `濃度のわからない${acid.n} ${G(V1, 3)}${U('mL')} を ${G(c2, 3)}${U('mol/L')} の水酸化ナトリウム水溶液で滴定すると、${G(V2, 3)}${U('mL')} で中和した。${acid.n}のモル濃度`, ask: 'を求めよ', v: c2 * V2 / (acid.v * V1), sig: 3, unit: 'mol/L',
        given: '', look: '酸の出す $\\ce{H+}$ の物質量＝塩基の出す $\\ce{OH-}$ の物質量', how: `$\\ce{${acid.ce}}$ は ${acid.v} 価の酸：$${acid.v}\\times c_1V_1=1\\times c_2V_2$`, step: `$c_1=\\dfrac{${N(c2, 3)}\\times${N(V2, 3)}}{${acid.v}\\times${N(V1, 3)}}$` };
    }),
    T('acid.weak-h', 2, 70, () => {
      const c = pick([0.10, 0.010, 0.050, 0.20]), Ka = 2.7e-5;
      return { q: `${G(c, 2)}${U('mol/L')} の酢酸水溶液の水素イオン濃度 $[\\ce{H+}]$`, ask: 'を求めよ（電離定数 $K_\\mathrm{a}=2.7\\times10^{-5}\\,\\mathrm{mol/L}$、電離度は 1 より十分小さい）', v: Math.sqrt(c * Ka), sig: 2, unit: 'mol/L',
        given: '', look: '電離度 $\\alpha$ が小さいので $1-\\alpha\\fallingdotseq1$', how: '$K_\\mathrm{a}=c\\alpha^2,\\ [\\ce{H+}]=c\\alpha=\\sqrt{cK_\\mathrm{a}}$', step: `$\\sqrt{${N(c, 2)}\\times2.7\\times10^{-5}}$` };
    }),
    T('acid.mix-ph', 3, 80, () => {
      const d = pick([{ va: 55, vb: 45, ph: 2 }, { va: 50.5, vb: 49.5, ph: 3 }, { va: 45, vb: 55, ph: 12 }, { va: 49.5, vb: 50.5, ph: 11 }]);
      return { q: `$0.10\\,\\mathrm{mol/L}$ の塩酸 ${G(d.va, 3)}${U('mL')} と $0.10\\,\\mathrm{mol/L}$ の水酸化ナトリウム水溶液 ${G(d.vb, 3)}${U('mL')} を混ぜた水溶液の pH`, ask: 'を求めよ（水のイオン積 $1.0\\times10^{-14}\\,\\mathrm{(mol/L)^2}$）', v: d.ph, sig: 2, unit: '', exact: true,
        given: '', look: '中和して余った方の物質量を、混合後の体積で割る', how: '余りが $\\ce{H+}$ なら pH を直接、$\\ce{OH-}$ ならイオン積を使う', step: `余りは $0.10\\times\\dfrac{${Math.abs(d.va - d.vb)}}{1000}$ mol、体積は 100 mL` };
    }),
  ],
  // ---------------------------------------------------------------- 熱化学
  thermo: [
    T('thermo.q-mct', 0, 30, () => {
      const m = pick([100, 200, 250, 500]), dT = rs(2.0, 20.0, 0.5);
      return { q: `水 ${m}${U('g')} の温度が ${G(dT, 3)}${U('K')} 上がったときに水が得た熱量`, ask: 'を kJ で求めよ', v: 4.2 * m * dT / 1000, sig: 2, unit: 'kJ',
        given: '水の比熱\\ 4.2\\,\\mathrm{J/(g\\cdot K)}', look: '熱量＝質量×比熱×温度変化', how: '$Q=mc\\Delta T$（J を kJ に直す）', step: `$${m}\\times4.2\\times${N(dT, 3)}\\ \\mathrm{J}$` };
    }),
    T('thermo.combustion-heat', 1, 45, () => {
      const f = pick([{ k: 'CH4', Q: 890 }, { k: 'C2H5OH', Q: 1368 }, { k: 'C6H12O6', Q: 2803 }]), s = SUB[f.k];
      const m = rs(1.0, 9.0, 0.5) * pick([1, 10]);
      return { q: `${s.name} ${ce(f.k)} の燃焼エンタルピーは $-${f.Q}\\,\\mathrm{kJ/mol}$ である。${s.name} ${G(m, 2)}${U('g')} を完全燃焼させたときに発生する熱量`, ask: 'を求めよ', v: m / s.M * f.Q, sig: 2, unit: 'kJ',
        given: awText(s.el), look: '物質量に 1 mol あたりの熱量をかける', how: '$Q=n\\times|\\Delta H|$', step: `$\\dfrac{${N(m, 2)}}{${s.M}}\\times${f.Q}$` };
    }),
    T('thermo.hess', 3, 80, () => {
      const qc = ri(390, 396), qh = ri(284, 288), qm = ri(888, 892), dH = -(qc + 2 * qh - qm);
      return { q: `黒鉛・水素・メタンの燃焼エンタルピーはそれぞれ $-${qc}$、$-${qh}$、$-${qm}\\,\\mathrm{kJ/mol}$ である（生じる水は液体）。メタンの生成エンタルピー（黒鉛と水素からメタン 1 mol ができる反応 $\\ce{C + 2H2 -> CH4}$ の反応エンタルピー）`, ask: 'を kJ/mol で求めよ（符号をつけて）', v: dH, sig: 2, unit: 'kJ/mol', exact: true,
        given: '', look: 'ヘスの法則：反応物の燃焼エンタルピーの和 − 生成物の燃焼エンタルピーの和', how: '$\\Delta H=\\sum\\Delta H_\\mathrm{c}(\\text{反応物})-\\sum\\Delta H_\\mathrm{c}(\\text{生成物})$', step: `$(-${qc})+2\\times(-${qh})-(-${qm})$` };
    }),
    T('thermo.bond', 2, 80, () => {
      const r = pick([{ eq: 'H2 + Cl2 -> 2HCl', q: '塩化水素 1 mol', E: 'H{-}H\\ 436,\\ Cl{-}Cl\\ 243,\\ H{-}Cl\\ 432', v: (436 + 243 - 2 * 432) / 2 },
        { eq: 'N2 + 3H2 -> 2NH3', q: 'アンモニア 1 mol', E: 'N{\\equiv}N\\ 945,\\ H{-}H\\ 436,\\ N{-}H\\ 391', v: (945 + 3 * 436 - 6 * 391) / 2 },
        { eq: 'H2 + Br2 -> 2HBr', q: '臭化水素 1 mol', E: 'H{-}H\\ 436,\\ Br{-}Br\\ 193,\\ H{-}Br\\ 366', v: (436 + 193 - 2 * 366) / 2 }]);
      return { q: `結合エネルギー（kJ/mol）：$\\mathrm{${r.E}}$　反応 $\\ce{${r.eq}}$ で、${r.q} が生成するときの反応エンタルピー`, ask: 'を kJ/mol で求めよ（符号をつけて）', v: r.v, sig: 3, unit: 'kJ/mol',
        given: '', look: '切る結合のエネルギーの和 − できる結合のエネルギーの和', how: '$\\Delta H=\\sum E(\\text{切る結合})-\\sum E(\\text{できる結合})$', step: '反応式どおりに計算してから、生成物 1 mol あたりに直す（2 で割る）' };
    }),
    T('thermo.neutralization', 1, 50, () => {
      const c = pick([0.50, 1.0]), V = pick([50, 100]), dT = c * V / 1000 * 56e3 / (2 * V * 4.2);
      return { q: `${G(c, 2)}${U('mol/L')} の塩酸 ${V}${U('mL')} と ${G(c, 2)}${U('mol/L')} の水酸化ナトリウム水溶液 ${V}${U('mL')} を混ぜたときの温度上昇`, ask: 'を求めよ', v: dT, sig: 2, unit: 'K',
        given: '中和エンタルピー\\ -56\\,\\mathrm{kJ/mol},\\ 溶液の密度\\ 1.0\\,\\mathrm{g/cm^3},\\ 比熱\\ 4.2\\,\\mathrm{J/(g\\cdot K)}（熱は逃げない）', look: '発生した熱が、混合液全体の温度を上げる', how: '$Q=n\\times56\\times10^3\\ \\mathrm{J}=mc\\Delta T$', step: `$n=${N(c, 2)}\\times\\dfrac{${V}}{1000}$、$m=${2 * V}\\,\\mathrm{g}$` };
    }),
  ],
  // ---------------------------------------------------------------- 酸化還元・電気分解
  redox: [
    T('redox.kmno4', 2, 80, () => {
      const c1 = rs(0.0500, 0.100, 0.0050), V1 = pick([10.0, 20.0]), V2 = rs(10.0, 20.0, 0.5), c2 = 2 * c1 * V1 / (5 * V2);
      return { q: `${G(c1, 3)}${U('mol/L')} のシュウ酸水溶液 ${G(V1, 3)}${U('mL')} を硫酸酸性にし、過マンガン酸カリウム水溶液で滴定すると ${G(V2, 3)}${U('mL')} で終点になった。過マンガン酸カリウム水溶液のモル濃度`, ask: 'を求めよ', v: c2, sig: 3, unit: 'mol/L',
        given: '', look: 'やりとりした電子の物質量が等しい', how: '$\\ce{MnO4-}$ は 5 個、$\\ce{(COOH)2}$ は 2 個の電子をやりとりする', step: `$5\\times c\\times${N(V2, 3)}=2\\times${N(c1, 3)}\\times${N(V1, 3)}$` };
    }),
    T('redox.h2o2', 2, 80, () => {
      const c1 = rs(0.0100, 0.0500, 0.0050), V1 = rs(10.0, 20.0, 0.5), V2 = pick([10.0, 20.0]), c2 = 5 * c1 * V1 / (2 * V2);
      return { q: `過酸化水素水 ${G(V2, 3)}${U('mL')} を硫酸酸性にして、${G(c1, 3)}${U('mol/L')} の過マンガン酸カリウム水溶液で滴定すると ${G(V1, 3)}${U('mL')} で終点になった。過酸化水素のモル濃度`, ask: 'を求めよ', v: c2, sig: 3, unit: 'mol/L',
        given: '', look: 'やりとりした電子の物質量が等しい（$\\ce{H2O2}$ はここでは還元剤）', how: '$\\ce{MnO4-}$ は 5 個、$\\ce{H2O2}$ は 2 個の電子をやりとりする', step: `$2\\times c\\times${N(V2, 3)}=5\\times${N(c1, 3)}\\times${N(V1, 3)}$` };
    }),
    T('redox.faraday-mass', 1, 45, () => {
      const mt = pick([{ n: '硫酸銅(II)', el: 'Cu', M: 64, z: 2 }, { n: '硝酸銀', el: 'Ag', M: 108, z: 1 }]);
      const I = rs(0.50, 2.00, 0.10), min = pick([16, 32, 48, 64, 80]) + 5 * ri(0, 1) / 5, t = min * 60 + 20;
      return { q: `${mt.n}水溶液を、白金電極を用いて ${G(I, 2)}${U('A')} の電流で ${Math.floor(t / 60)} 分 ${t % 60} 秒 電気分解した。陰極に析出する ${mt.el === 'Cu' ? '銅' : '銀'} の質量`, ask: 'を求めよ', v: I * t / F / mt.z * mt.M, sig: 2, unit: 'g',
        given: `${mt.el}=${mt.M},\\ ファラデー定数\\ 9.65\\times10^4\\,\\mathrm{C/mol}`, look: '流れた電気量 → 電子の物質量 → 析出量', how: `$Q=It$、$\\ce{${mt.el}^{${mt.z === 1 ? '' : mt.z}+}}$ 1 mol の析出に電子 ${mt.z} mol`, step: `電子 $\\dfrac{${N(I, 2)}\\times${t}}{9.65\\times10^4}$ mol を ${mt.z} で割って ${mt.M} をかける` };
    }),
    T('redox.faraday-gas', 2, 70, () => {
      const I = rs(1.0, 5.0, 0.5), t = pick([1930, 3860, 965, 2895]);
      return { q: `水酸化ナトリウム水溶液を白金電極で ${G(I, 2)}${U('A')} の電流で ${t} 秒間電気分解した。陽極で発生する酸素の体積（標準状態）`, ask: 'を求めよ', v: I * t / F / 4 * VM, sig: 2, unit: 'L',
        given: 'ファラデー定数\\ 9.65\\times10^4\\,\\mathrm{C/mol},\\ 標準状態の気体のモル体積\\ 22.4\\,\\mathrm{L/mol}', look: '陽極では $\\ce{4OH- -> O2 + 2H2O + 4e-}$', how: '電子 4 mol で $\\ce{O2}$ 1 mol', step: `$\\dfrac{${N(I, 2)}\\times${t}}{9.65\\times10^4}\\times\\dfrac14\\times22.4$` };
    }),
    T('redox.daniell', 2, 70, () => {
      const I = rs(0.20, 1.00, 0.10), t = pick([9650, 4825, 19300, 3860]);
      return { q: `ダニエル電池を ${G(I, 2)}${U('A')} の電流で ${t} 秒間放電させた。負極の亜鉛板の質量の減少量`, ask: 'を求めよ', v: I * t / F / 2 * 65, sig: 2, unit: 'g',
        given: 'Zn=65,\\ ファラデー定数\\ 9.65\\times10^4\\,\\mathrm{C/mol}', look: '負極で $\\ce{Zn -> Zn^2+ + 2e-}$', how: '電子 2 mol で亜鉛 1 mol が溶ける', step: `$\\dfrac{${N(I, 2)}\\times${t}}{9.65\\times10^4}\\times\\dfrac12\\times65$` };
    }),
  ],
  // ---------------------------------------------------------------- 溶液の性質
  sol: [
    T('sol.bp', 1, 45, () => {
      const k = pick(['C6H12O6', 'urea', 'C12H22O11']), s = SUB[k], m = rs(1.0, 9.0, 0.5) * pick([1, 10]), W = pick([100, 200, 250, 500]);
      return { q: `${s.name} ${ce(k)} ${G(m, 2)}${U('g')} を水 ${W}${U('g')} に溶かした水溶液の沸点上昇度`, ask: 'を求めよ', v: 0.52 * m / s.M / (W / 1000), sig: 2, unit: 'K',
        given: `${awText(s.el)},\\ 水のモル沸点上昇\\ 0.52\\,\\mathrm{K\\cdot kg/mol}`, look: '質量モル濃度を求めて、モル沸点上昇をかける', how: '$\\Delta t=K_\\mathrm{b}m$', step: `$0.52\\times\\dfrac{${N(m, 2)}/${s.M}}{${W / 1000}}$` };
    }),
    T('sol.fp-molar-mass', 2, 70, () => {
      const M = pick([60, 92, 128, 180, 342]), m = rs(1.0, 5.0, 0.5), W = pick([50, 100, 200]), dT = roundSig(1.85 * m / M / (W / 1000), 2);
      return { q: `ある非電解質 ${G(m, 2)}${U('g')} を水 ${W}${U('g')} に溶かすと、凝固点が ${G(dT, 2)}${U('K')} 下がった。この物質の分子量`, ask: 'を求めよ', v: 1.85 * m / dT / (W / 1000), sig: 2, unit: '',
        given: '水のモル凝固点降下\\ 1.85\\,\\mathrm{K\\cdot kg/mol}', look: '凝固点降下度から質量モル濃度を出し、物質量 → 分子量', how: '$\\Delta t=K_\\mathrm{f}\\times\\dfrac{m/M}{W}$', step: `$M=\\dfrac{1.85\\times${N(m, 2)}}{${N(dT, 2)}\\times${W / 1000}}$` };
    }),
    T('sol.electrolyte', 2, 70, () => {
      const p = pick([{ k: 'NaCl', i: 2 }, { k: 'KCl', i: 2 }, { k: 'CaCl2', i: 3, M: 111, name: '塩化カルシウム', el: 'Cl=35.5,\\ Ca=40' }]), s = SUB[p.k] || {};
      const M = p.M || s.M, name = p.name || s.name, el = p.el || awText(s.el), m = rs(0.50, 3.00, 0.50), W = pick([100, 200, 500]), f = p.k === 'CaCl2' ? 'CaCl2' : SUB[p.k].ce;
      return { q: `${name} $\\ce{${f}}$ ${G(m, 2)}${U('g')} を水 ${W}${U('g')} に溶かした水溶液の凝固点降下度`, ask: 'を求めよ（完全に電離する）', v: 1.85 * p.i * m / M / (W / 1000), sig: 2, unit: 'K',
        given: `${el},\\ 水のモル凝固点降下\\ 1.85\\,\\mathrm{K\\cdot kg/mol}`, look: '電解質は、電離して生じるイオンの総数で考える', how: `1 mol から粒子が ${p.i} mol`, step: `$1.85\\times${p.i}\\times\\dfrac{${N(m, 2)}/${M}}{${W / 1000}}$` };
    }),
    T('sol.osmotic', 2, 60, () => {
      const c = rs(0.010, 0.100, 0.010), t = pick([27, 37, 17]);
      return { q: `${G(c, 2)}${U('mol/L')} のグルコース水溶液の ${t}${U('^\\circ C')} における浸透圧`, ask: 'を求めよ', v: c * R * (t + 273), sig: 2, unit: 'Pa',
        given: '気体定数\\ R=8.3\\times10^3\\,\\mathrm{Pa\\cdot L/(K\\cdot mol)}', look: 'ファントホッフの法則（気体の状態方程式と同じ形）', how: '$\\Pi=cRT$', step: `$${N(c, 2)}\\times8.3\\times10^3\\times${t + 273}$` };
    }),
  ],
  // ---------------------------------------------------------------- 平衡・速度
  eq: [
    T('eq.kc-hi', 3, 80, () => {
      const a = pick([1.0, 2.0]), xF = pick([0.50, 0.60, 0.70, 0.80]), x = a * xF, V = pick([1.0, 2.0, 10]);
      const Kc = (2 * x) ** 2 / ((a - x) ** 2);
      return { q: `水素 ${G(a, 2)}${U('mol')} とヨウ素 ${G(a, 2)}${U('mol')} を ${G(V, 2)}${U('L')} の容器に入れて加熱すると、ヨウ化水素が ${G(2 * x, 2)}${U('mol')} 生じて平衡に達した。$\\ce{H2 + I2 <=> 2HI}$　平衡定数`, ask: 'を求めよ', v: Kc, sig: 2, unit: '',
        given: '', look: '反応の量の表（はじめ・変化・平衡）を書く', how: '$K=\\dfrac{[\\ce{HI}]^2}{[\\ce{H2}][\\ce{I2}]}$（体積は約分される）', step: `平衡で $\\ce{H2}=\\ce{I2}=${N(a - x, 2)}$ mol、$\\ce{HI}=${N(2 * x, 2)}$ mol` };
    }),
    T('eq.half-life', 1, 45, () => {
      const th = pick([10, 20, 30, 40]), n = ri(1, 4), c0 = rs(0.10, 0.80, 0.10);
      return { q: `半減期 ${th} 分の一次反応で、はじめ ${G(c0, 2)}${U('mol/L')} の反応物の濃度は ${th * n} 分後に何 mol/L か`, ask: '', v: c0 / 2 ** n, sig: 2, unit: 'mol/L',
        given: '', look: '半減期ごとに濃度が半分になる', how: `$c=c_0\\times\\left(\\dfrac12\\right)^{t/T}$`, step: `${th * n} 分は半減期の ${n} 回分` };
    }),
    T('eq.rate', 1, 40, () => {
      const k = rs(0.10, 0.90, 0.10), a = rs(0.10, 0.50, 0.10), b = rs(0.10, 0.50, 0.10);
      return { q: `反応速度が $v=k[\\ce{A}][\\ce{B}]^2$ で表される反応で、$k=${N(k, 2)}\\,\\mathrm{L^2/(mol^2\\cdot s)}$、$[\\ce{A}]=${N(a, 2)}\\,\\mathrm{mol/L}$、$[\\ce{B}]=${N(b, 2)}\\,\\mathrm{mol/L}$ のときの反応速度`, ask: 'を求めよ', v: k * a * b * b, sig: 2, unit: 'mol/(L·s)',
        given: '', look: '速度式に濃度を代入する', how: '$v=k[\\ce{A}][\\ce{B}]^2$', step: `$${N(k, 2)}\\times${N(a, 2)}\\times${N(b, 2)}^2$` };
    }),
    T('eq.ksp', 2, 60, () => {
      const p = pick([{ n: '塩化銀', ce: 'AgCl', K: 1.8e-10 }, { n: '臭化銀', ce: 'AgBr', K: 5.0e-13 }, { n: '硫酸バリウム', ce: 'BaSO4', K: 1.0e-10 }]);
      return { q: `${p.n} $\\ce{${p.ce}}$ の溶解度積は $${N(p.K, 2)}\\,\\mathrm{(mol/L)^2}$ である。純水に溶ける ${p.n} のモル濃度`, ask: 'を求めよ', v: Math.sqrt(p.K), sig: 2, unit: 'mol/L',
        given: '', look: '溶けた濃度を $s$ とおくと、陽イオンも陰イオンも $s$', how: '$K_\\mathrm{sp}=s^2$', step: `$s=\\sqrt{${N(p.K, 2)}}$` };
    }),
  ],
};
export { GEN };

export const TOPICS = [
  { id: 'mol', name: '物質量', sub: '質量・粒子の数・気体の体積', icon: 'n' },
  { id: 'conc', name: '濃度', sub: 'モル濃度・希釈・質量モル濃度', icon: 'c' },
  { id: 'stoich', name: '反応の量的関係', sub: '生成量・過不足・収率', icon: '→' },
  { id: 'gas', name: '気体', sub: '状態方程式・分圧・分子量', icon: 'PV' },
  { id: 'acid', name: '酸・塩基', sub: 'pH・中和滴定・電離', icon: 'pH' },
  { id: 'thermo', name: '熱化学', sub: '熱量・ヘスの法則・結合', icon: 'ΔH' },
  { id: 'redox', name: '酸化還元・電気分解', sub: '酸化還元滴定・ファラデー', icon: 'e⁻' },
  { id: 'sol', name: '溶液の性質', sub: '沸点上昇・凝固点降下・浸透圧', icon: 'Δt' },
  { id: 'eq', name: '平衡・速度', sub: '平衡定数・半減期・溶解度積', icon: 'K' },
  { id: 'mix', name: 'ミックス', sub: 'すべての分野から', icon: '∗' },
];
// 難しさ（Lemma の計算帯と同じく、既存の難易度 0〜3 の名前で出す）
export const BANDS = [0, 1, 2, 3].map(level => ({ level, label: LEVELS[level] }));
export const BAND_MIN = 3;
export const TEMPLATES = Object.entries(GEN).flatMap(([topic, list]) => list.map(t => ({ ...t, topic })));
const BY_ID = new Map(TEMPLATES.map(t => [t.id, t]));
export const templateById = (id) => BY_ID.get(id) || null;
const newSeed = () => Math.floor(Math.random() * 4294967296);

// 採点の書式（js/answer.js）。exact は値そのもの、ほかは「約{値|桁}」
const specOf = (p) => (p.exact ? `${p.v}` : `約{${p.v}|${p.sig}}`) + (p.unit ? ` [${p.unit}]` : '');
// 答えの TeX
export const answerTeX = (p) => (p.exact ? `${p.v}` : sciTeX(p.v, p.sig)) + (p.unit && p.unit !== '%' && p.unit !== '個' ? `\\,\\mathrm{${p.unit.replace(/·/g, '\\cdot ')}}` : p.unit === '%' ? '\\,\\%' : p.unit ? `\\,\\text{${p.unit}}` : '');

// テンプレート ID と種から問題を作る（同じ ID・種なら同じ問題）。答えが読めない・値が有限でないときは null
export function makeFromTemplate(id, seed) {
  const tpl = BY_ID.get(id);
  if (!tpl) return null;
  const saved = rand;
  rand = rngFrom(seed);
  let p;
  try { p = tpl.gen(); } finally { rand = saved; }
  if (!Number.isFinite(p.v)) return null;
  try {
    const spec = parseSpec(specOf(p));
    const f = spec.parts[0].fields[0];
    return { ...p, id, seed: seed >>> 0, topic: tpl.topic, level: tpl.level, sec: tpl.sec, field: f };
  } catch { return null; }
}
export function poolFor(topic, { band = null } = {}) {
  return TEMPLATES.filter(t => (topic === 'mix' || t.topic === topic) && (band == null || t.level === band));
}
export function makeProblem(topic, opts = {}) {
  const pool = poolFor(topic, { band: opts.band });
  if (!pool.length) throw new Error('この条件の問題がありません');
  const choose = () => (topic === 'mix' && opts.band == null ? pick(GEN[pick(Object.keys(GEN))]) : pick(pool));
  for (let tries = 0; tries < 20; tries++) {
    const p = makeFromTemplate(choose().id, newSeed());
    if (p) return p;
  }
  throw new Error('問題を作れませんでした');
}
// 入力の採点（js/answer.js の checkField）
export function grade(p, text) { return checkField(p.field, { text }); }

// ---------------------------------------------------------------- 画面
export const bestKey = (topic, band) => (band == null ? topic : `${topic}@${band}`);
const HINT_LABELS = ['着眼点', '使う関係', '立式'];
function fmtTime(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒`; }
function keepScroll(fn) { const y = window.scrollY; fn(); window.scrollTo(0, y); }
const drillOf = (ctx) => ctx.state.drill || (ctx.state.drill = { size: 10, best: {} });

// 分野ごとの最近の手応え（直近 10 問の正答率。Lemma の「計算の手応え」を分野ごとにした簡略版）
export function topicFeel(log, topic) {
  const xs = (Array.isArray(log) ? log : []).filter(e => { const t = templateById(e.d); return t && t.topic === topic; }).slice(-10);
  if (!xs.length) return null;
  const ok = xs.filter(e => e.ok).length;
  return { n: xs.length, ok, rate: ok / xs.length, ms: xs.reduce((a, e) => a + (e.ms || 0), 0) / xs.length };
}

export function renderDrillHome(view, ctx) {
  const st = drillOf(ctx);
  const band = Number.isInteger(st.band) && BANDS.some(b => b.level === st.band) ? st.band : null;
  const bands = BANDS.filter(b => poolFor('mix', { band: b.level }).length >= BAND_MIN);
  // 次の一手：直近の正答率がいちばん低い分野（3問以上の記録があるもの）
  const weak = TOPICS.filter(t => t.id !== 'mix').map(t => ({ t, f: topicFeel(st.log, t.id) })).filter(x => x.f && x.f.n >= 3 && x.f.rate < 0.8).sort((a, b) => a.f.rate - b.f.rate)[0];
  view.innerHTML = `
    <div class="fade-in">
      <a class="back" href="#calc">‹ 計算ワークベンチ</a>
      <div class="kicker">計算トレーニング</div>
      <h1>計算トレーニング</h1>
      <p class="sub">その場で作る化学の計算問題を、数値を入力して自動採点します。有効数字の桁まで合えば正解。正確さを優先して、慣れたら速さも。</p>
      ${weak ? `<div class="dnext"><div><b>次の一手：${ctx.esc(weak.t.name)}</b><div class="muted small">直近 ${weak.f.n}問の正答率 ${Math.round(weak.f.rate * 100)}%。この分野だけを練習できます。</div></div><button class="btn primary small" data-t="${weak.t.id}" id="dweak">練習する</button></div>` : ''}
      <h2 class="dstep"><span aria-hidden="true">1</span>難しさ</h2>
      <div class="segment dband" role="group" aria-label="難しさ"><button data-b="" class="${band == null ? 'on' : ''}" aria-pressed="${band == null}">すべて</button>${bands.map(b => `<button data-b="${b.level}" class="${band === b.level ? 'on' : ''}" aria-pressed="${band === b.level}">${b.label}</button>`).join('')}</div>
      <p class="muted small dband-note">${band == null ? `${bands.map(b => b.label).join('・')}をまぜて出します。` : `「${LEVELS[band]}」の問題だけを出します。問題の種類が${BAND_MIN}つ未満の分野は選べません。`}</p>
      <h2 class="dstep"><span aria-hidden="true">2</span>分野を選んで始める</h2>
      <p class="muted small dset-note">1問ごとに記録し、分野と難しさの組み合わせごとに自己ベストを付けます。ヒントは3段（着眼点・使う関係・立式）まで開けて、そのあと答えを見られます。</p>
      <div class="toolbar"><span class="muted">1セット</span>
        <select id="dsize" aria-label="1セットの問題数">${[5, 10, 20].map(n => `<option value="${n}" ${n === (st.size || 10) ? 'selected' : ''}>${n}問</option>`).join('')}</select></div>
      <div class="drill-grid">${TOPICS.map(t => {
        const b = (st.best || {})[bestKey(t.id, band)], f = t.id === 'mix' ? null : topicFeel(st.log, t.id);
        const nT = poolFor(t.id, { band }).length, off = band != null && nT < BAND_MIN;
        return `<button class="drill-card" data-t="${t.id}" ${off ? 'disabled aria-disabled="true"' : ''}>
          <span class="dicon">${t.icon}</span>
          <b>${t.name}</b><span>${t.sub}</span>
          <small>${off ? (nT ? `この難しさは${nT}種類だけ` : 'この難しさの問題はまだありません') : b ? `ベスト ${b.ok}/${b.n}・${fmtTime(b.ms)}` : f ? `直近 ${f.ok}/${f.n}` : `${nT}種類・まだ記録なし`}</small>
        </button>`;
      }).join('')}</div>
    </div>`;
  view.querySelector('#dsize').addEventListener('change', (e) => { drillOf(ctx).size = +e.target.value; ctx.save(); });
  view.querySelectorAll('.dband button').forEach(b => b.addEventListener('click', () => {
    const d = drillOf(ctx);
    if (b.dataset.b === '') delete d.band; else d.band = +b.dataset.b;
    ctx.save();
    keepScroll(() => renderDrillHome(view, ctx));
  }));
  view.querySelectorAll('.drill-card:not([disabled])').forEach(b => b.addEventListener('click', () => runDrill(view, ctx, b.dataset.t, { band })));
  view.querySelector('#dweak')?.addEventListener('click', (ev) => runDrill(view, ctx, ev.currentTarget.dataset.t, {}));
  ctx.math(view);
}

// 入力の確かめ表示：1.2e-3・1.2×10^-3 を TeX に
function previewTeX(v) {
  const m = String(v).normalize('NFKC').replace(/\s/g, '').match(/^(-?[\d.]+)(?:(?:[eE]|[×xX*]10\^?\(?)([+-]?\d+)\)?)?$/);
  if (!m) return null;
  return m[2] !== undefined ? `${m[1]}\\times10^{${m[2]}}` : m[1];
}
const KEYS = ['×10^', '-', '.'];

function runDrill(view, ctx, topic, opts = {}) {
  const n = drillOf(ctx).size || 10;
  const probs = [];
  for (let i = 0; i < n; i++) probs.push(makeProblem(topic, opts));
  const leave = () => { ctx.setImmersive(false); renderDrillHome(view, ctx); };
  const res = [], rows = [];
  const t0 = Date.now();
  let i = 0;
  ctx.setImmersive(true);
  const Tp = TOPICS.find(t => t.id === topic);
  const title = `${Tp.name}${opts.band == null ? '' : `・${LEVELS[opts.band]}`}`;

  function show() {
    const p = probs[i];
    const shownAt = Date.now();
    view.innerHTML = `
      <div class="fade-in drill" data-tid="${p.id}" data-seed="${p.seed}">
        <div class="player-top"><button class="icon-btn" id="dquit" aria-label="やめる">×</button>
          <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${i}"><div style="width:${Math.round(i / n * 100)}%"></div></div>
          <span class="count">${i + 1} / ${n}</span></div>
        <div class="kicker">${ctx.esc(title)}</div>
        <div class="dmeta"><span class="chip lv${p.level}">${LEVELS[p.level]}</span><span class="muted small">目安 ${p.sec}秒</span></div>
        <div class="dq"><div class="dqt qhtml">${p.q}${p.ask || ''}。</div>${p.given ? `<div class="dgiven muted small">${givenHTML(p.given)}</div>` : ''}</div>
        <div class="dhints" id="dh"></div>
        <div class="answer-row"><input class="answer-input" id="dans" inputmode="decimal" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="${p.exact ? '例：5' : '例：0.250、1.2×10^-3、1.2e-3'}" aria-label="答え"><span class="dunit">${p.unit ? `$${answerTeX({ ...p, v: 0, exact: true }).replace(/^0/, '')}$` : ''}</span></div>
        <div class="preview" id="dpv"></div>
        <div class="keypad dkeys" id="dkp">${KEYS.map(k => `<button type="button" data-k="${k}">${k}</button>`).join('')}</div>
        <p class="muted small dsig">${p.exact ? '値を答えます。' : `有効数字 ${p.sig}桁で答えます。`}</p>
        <div class="btn-row"><button class="btn" id="dhint" aria-describedby="dhintnote">ヒント 1/3</button><button class="btn primary" id="dgo">判定</button></div>
        <p class="muted small dhint-note" id="dhintnote">ヒントを開いて正解しても記録に残ります（段数つき）。3段のあとは答えを見られます（不正解として記録）。</p>
        <div id="dfb"></div>
      </div>`;
    ctx.math(view.querySelector('.dq'));
    ctx.math(view.querySelector('.dunit'));
    const inp = view.querySelector('#dans'), pv = view.querySelector('#dpv');
    inp.focus({ preventScroll: true });
    inp.addEventListener('input', () => {
      const v = inp.value.trim();
      if (!v) { pv.textContent = ''; return; }
      const t = previewTeX(v);
      if (t && Number.isFinite(numOf(v))) { ctx.tex(pv, t); pv.className = 'preview'; } else { pv.textContent = '…'; pv.className = 'preview err'; }
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); view.querySelector('#dgo')?.click(); } });
    view.querySelectorAll('#dkp button').forEach(b => {
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        const k = b.dataset.k;
        const s = inp.selectionStart ?? inp.value.length, e2 = inp.selectionEnd ?? s;
        inp.value = inp.value.slice(0, s) + k + inp.value.slice(e2);
        inp.focus(); inp.setSelectionRange(s + k.length, s + k.length);
        inp.dispatchEvent(new Event('input'));
      });
    });
    view.querySelector('#dquit').addEventListener('click', leave);

    let hOpen = 0;
    const hintBtn = view.querySelector('#dhint');
    hintBtn.addEventListener('click', () => {
      if (hOpen === 3) { hOpen = 4; settle(false, true); return; }
      hOpen++;
      const box = document.createElement('div');
      box.className = 'dhint fade-in';
      box.innerHTML = `<span class="dhint-l">${HINT_LABELS[hOpen - 1]}</span><div>${[p.look, p.how, p.step][hOpen - 1]}</div>`;
      view.querySelector('#dh').appendChild(box);
      ctx.math(box);
      hintBtn.textContent = hOpen === 3 ? '答えを見る' : `ヒント ${hOpen + 1}/3`;
      hintBtn.classList.toggle('dshow', hOpen === 3);
      inp.focus({ preventScroll: true });
    });

    function settle(ok, viewed = false) {
      res.push(ok);
      rows.push({ p, ok, h: hOpen, ms: Date.now() - shownAt, viewed });
      const now = Date.now();
      addDrillLog(drillOf(ctx), { d: p.id, s: p.seed, t: now, ok: ok ? 1 : 0, ms: Math.min(now - shownAt, 3600000), ...(hOpen ? { h: hOpen } : {}) });
      ctx.save();
      if (!viewed) ctx.play(ok ? 'correct' : 'wrong');
      inp.readOnly = true;
      view.querySelector('#dgo').remove();
      hintBtn.remove();
      const fb = view.querySelector('#dfb');
      const head = viewed ? '答えを見ました' : ok ? (hOpen ? `正解（ヒント ${hOpen}段）` : '正解') : '違います';
      fb.innerHTML = `<div class="result ${ok ? 'ok' : 'ng'} fade-in"><span class="mark">${ok ? ctx.ICON.ok : ctx.ICON.ng}</span><div>${head}${viewed ? '<small>不正解として記録しました。次に出たときは、ヒントの段を少なくして解いてみよう。</small>' : ''}</div></div>
        ${ok ? '' : `<div class="c-callout c-callout--answer ans-callout"><span class="ans-tag">答</span><div class="aa">$${answerTeX(p)}$</div></div>
        <div class="dsteps muted small"><b>立式</b>：${p.step}</div>`}
        <button class="btn primary block" id="dnext" style="margin-top:12px">${i + 1 < n ? '次へ' : '結果を見る'}</button>`;
      ctx.math(fb);
      const next = () => { i++; i < n ? show() : finish(); };
      fb.querySelector('#dnext').addEventListener('click', next);
      if (ok) setTimeout(() => { if (document.body.contains(fb) && fb.querySelector('#dnext')) next(); }, 650);
    }

    view.querySelector('#dgo').addEventListener('click', () => {
      const v = inp.value.trim();
      if (!v) return;
      const r = grade(p, v);
      if (r.syntax) { view.querySelector('#dfb').innerHTML = `<div class="inline-err">${ctx.esc(r.error || '書き方を確かめてください')}</div>`; return; }
      settle(r.ok === true);
    });
  }

  function finish() {
    const ms = Date.now() - t0, ok = res.filter(Boolean).length;
    const st = drillOf(ctx);
    st.best = st.best || {};
    const key = bestKey(topic, opts.band), prev = st.best[key];
    const better = !prev || ok / n > prev.ok / prev.n || (ok / n === prev.ok / prev.n && ms < prev.ms);
    if (better) st.best[key] = { ok, n, ms, at: Date.now() };
    ctx.save();
    ctx.play('finish');
    view.innerHTML = `
      <div class="fade-in">
        <div class="kicker">${ctx.esc(title)}</div>
        <h1>${ok} / ${n} 正解</h1>
        <div class="stat-row">
          <div class="stat"><b>${Math.round(ok / n * 100)}%</b><span>正答率</span></div>
          <div class="stat"><b>${fmtTime(ms)}</b><span>かかった時間</span></div>
          <div class="stat"><b>${Math.round(ms / Math.max(1, res.length) / 1000)}秒</b><span>1問あたり</span></div>
        </div>
        <p class="muted small dsum">${res.length}問の記録を残しました。${better ? (prev ? '<b>自己ベストを更新しました。</b>' : 'この組み合わせの最初の記録を、自己ベストにしました。') : `自己ベストは ${prev.ok}/${prev.n}・${fmtTime(prev.ms)}（更新なし）。`}</p>
        <ol class="drows">${rows.map((r) => `<li class="${r.ok ? 'ok' : 'ng'}"><span class="dr-mark" aria-label="${r.ok ? '正解' : '不正解'}">${r.ok ? '○' : '×'}</span><span class="dr-q qhtml">${r.p.q}</span><span class="dr-meta"><span class="chip lv${r.p.level}">${LEVELS[r.p.level]}</span> ${Math.round(r.ms / 1000)}秒${r.viewed ? '・答えを見た' : r.h ? `・ヒント${r.h}段` : ''}${r.ok ? '' : `・答 $${answerTeX(r.p)}$`}</span></li>`).join('')}</ol>
        <div class="btn-row"><button class="btn" id="dagain">もう一度</button><button class="btn primary" id="dhome">計算トレーニングへ</button></div>
      </div>`;
    ctx.setImmersive(false);
    ctx.math(view);
    const pk = (a) => a[Math.floor(Math.random() * a.length)];
    ctx.mascotSay?.(pk(ok === n
      ? ['全問正解！ 計算が安定してきました。', 'パーフェクト！ 単位と有効数字もばっちり。']
      : ok >= n * 0.7
        ? ['いい調子です。間違えた問題の立式を見直そう。', 'あと少し！ 単位の換算（mL→L、℃→K）を確かめよう。']
        : ['まずは正確さから。何の物質量を求めるのか、1行ずつ書こう。', '焦らなくて大丈夫。ヒントの「着眼点」から始めてみよう。']));
    view.querySelector('#dagain').addEventListener('click', () => runDrill(view, ctx, topic, opts));
    view.querySelector('#dhome').addEventListener('click', leave);
  }
  show();
}
