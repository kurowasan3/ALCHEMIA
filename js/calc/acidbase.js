// 計算エンジン：酸・塩基（Phase 4）。T1 中和の量的関係（滴定・逆滴定・二段階滴定）
//   仕様は docs/spec-t1-neutralization.md。pH・電離平衡は扱わない（T2・T3）。
//   どのモードも「酸が出す H⁺ の物質量 = 塩基が受け取る H⁺ の物質量」だけを使う。酸・塩基の強弱は量に関係しない。
import { cleanFloat, fail, fmt, fmtMid, parseNum, qTeX, report } from './core.js';
import { ambiguousNote, convStep, q, sigFor } from './stoich.js';

export const FILE_VERSION = '0.6.0';

const MODE = { titr: '滴定（酸と塩基がちょうど中和）', back: '逆滴定（過剰に加えて、残りを測る）', two: '二段階滴定（炭酸ナトリウムを含む）' };
const UNK = { cb: '塩基の濃度', vb: '塩基の体積', ca: '酸の濃度', va: '酸の体積' };
const CU = ['mol/L', 'mmol/L'], VU = ['mL', 'L'];
const qc = (key, label) => ({ key, type: 'qty', label, units: CU });
const qv = (key, label) => ({ key, type: 'qty', label, units: VU });
const val = (key, label, help) => ({ key, type: 'number', label, help });
const EPS = 1e-9;

// 価数：1〜4 の整数
function valence(v, key, label) {
  const r = parseNum(v[key]);
  if (!r.ok || !Number.isInteger(r.value) || r.value < 1 || r.value > 4) return { error: `${label}は 1〜4 の整数で入れてください（1 化学式から出る H⁺、または受け取る H⁺ の数）` };
  return { value: r.value };
}
const conc = (v, key, label) => q(v, key, { label, dim: 'conc', unit: 'mol/L' });
const vol = (v, key, label, o = {}) => q(v, key, { label, dim: 'volume', unit: 'mL', ...o });
const mmol = (n, sig) => `${fmtMid(n * 1e3, sig)}\\ \\mathrm{mmol}`;

function computeTitr(v, ctx) {
  const unk = v.unk in UNK ? v.unk : 'cb';
  const za = valence(v, 'za', '酸の価数'), zb = valence(v, 'zb', '塩基の価数');
  if (za.error || zb.error) return fail(za.error, zb.error);
  const get = { ca: () => conc(v, 'ca', '酸の濃度'), va: () => vol(v, 'va', '酸の体積'), cb: () => conc(v, 'cb', '塩基の濃度'), vb: () => vol(v, 'vb', '塩基の体積') };
  const X = {};
  for (const k of Object.keys(get)) if (k !== unk) { X[k] = get[k](); if (X[k].error) return fail(X[k].error); }
  const sig = sigFor(ctx, Object.values(X));
  const steps = [];
  for (const k of Object.keys(X)) convStep(steps, X[k], k[0] === 'c' ? 'mol/L' : 'L');
  const acidKnown = unk[1] === 'b';
  const [kc, kv, kz, oz, side, other] = acidKnown ? ['ca', 'va', za.value, zb.value, '酸が出す H⁺', '塩基'] : ['cb', 'vb', zb.value, za.value, '塩基が受け取る H⁺', '酸'];
  const nH = kz * X[kc].value * X[kv].value;
  const alt = (value, why) => ({ value, why });
  steps.push({ tex: `n(\\ce{H+})=${kz}\\times${fmtMid(X[kc].value, sig)}\\times${fmtMid(X[kv].value, sig)}=${fmtMid(nH, sig)}\\ \\mathrm{mol}`, note: `${side}の物質量 = 価数 × 濃度 × 体積（L）`,
    ask: { key: 'nH', label: `${side} の物質量`, value: nH, unit: 'mol', alts: kz > 1 ? [alt(nH / kz, '価数をかけ忘れている')] : [] } });
  const other_ = X[unk[0] === 'c' ? (acidKnown ? 'vb' : 'va') : (acidKnown ? 'cb' : 'ca')].value;
  const x = nH / (oz * other_);
  const isC = unk[0] === 'c';
  steps.push({ tex: `${isC ? 'c' : 'V'}=\\dfrac{${fmtMid(nH, sig)}}{${oz}\\times${fmtMid(other_, sig)}}=${isC ? `${fmtMid(x, sig)}\\ \\mathrm{mol/L}` : `${fmtMid(x, sig)}\\ \\mathrm L=${fmtMid(x * 1e3, sig)}\\ \\mathrm{mL}`}`, note: `${other}も同じ物質量の H⁺ に対応する。価数 ${oz} と${isC ? '体積' : '濃度'}で割る`,
    ask: { key: 'x', label: isC ? `${UNK[unk]}` : `${UNK[unk]}（mL）`, value: isC ? x : x * 1e3, unit: isC ? 'mol/L' : 'mL', alts: [oz > 1 && alt((isC ? x : x * 1e3) * oz, `${other}の価数で割り忘れている`), kz > 1 && alt((isC ? x : x * 1e3) / kz, '価数をかけ忘れている')].filter(Boolean) } });
  const total = { ca: X.ca?.value, va: X.va?.value, cb: X.cb?.value, vb: X.vb?.value, [unk]: x };
  const veq = total.vb * 1e3, nA = za.value * total.ca * total.va * 1e3;
  return report({
    given: [{ label: '酸', tex: `${za.value}\\ \\text{価}${X.ca ? `,\\ ${qTeX(X.ca.raw, X.ca.sig, X.ca.unit)}` : ''}${X.va ? `,\\ ${qTeX(X.va.raw, X.va.sig, X.va.unit)}` : ''}` },
      { label: '塩基', tex: `${zb.value}\\ \\text{価}${X.cb ? `,\\ ${qTeX(X.cb.raw, X.cb.sig, X.cb.unit)}` : ''}${X.vb ? `,\\ ${qTeX(X.vb.raw, X.vb.sig, X.vb.unit)}` : ''}` }],
    target: UNK[unk],
    laws: [{ name: '中和の量的関係', tex: 'z_{\\mathrm a}c_{\\mathrm a}V_{\\mathrm a}=z_{\\mathrm b}c_{\\mathrm b}V_{\\mathrm b}', law: 'neutralization' }],
    conditions: ['酸と塩基が過不足なく中和した点（中和点）の体積を使う。指示薬の色が変わった点（終点）を中和点とみなす。', '価数は、その滴定で実際に反応する $\\ce{H+}$ の数。多価の弱酸・弱塩基を途中の段階まで滴定するときは、化学式の価数と違う。'],
    why: '中和は $\\ce{H+}$ と $\\ce{OH-}$（または $\\ce{H+}$ を受け取る塩基）が 1 : 1 で結びつく反応なので、両方の物質量が等しい所でちょうど終わる。弱酸でも、中和が進むと次々に電離して最後まで $\\ce{H+}$ を出すので、強弱は量に関係しない。',
    steps, units: '価数 × $\\mathrm{mol/L}\\times\\mathrm L=\\mathrm{mol}$。両辺の体積の単位がそろっていれば mL のままでも比は正しいが、物質量を出すときは L に直す。',
    result: [isC ? { label: UNK[unk], tex: qTeX(x, sig, 'mol/L'), value: x, unit: 'mol/L', sig } : { label: UNK[unk], tex: qTeX(x * 1e3, sig, 'mL'), value: x * 1e3, unit: 'mL', sig },
      { label: '中和した H⁺ の物質量', tex: qTeX(nH, sig, 'mol'), value: nH, unit: 'mol', sig }],
    notes: ['反応式の係数で計算しても同じ。係数の比にはすでに価数が入っているので、価数をさらにかけない。', '中和点の液が中性とは限らない。指示薬は、生じる塩の性質で選ぶ（弱酸＋強塩基ならフェノールフタレイン、強酸＋弱塩基ならメチルオレンジ）。'],
    warnings: [ambiguousNote(Object.values(X), ctx)].filter(Boolean),
    chart: { type: 'line', x: { label: '加えた塩基の体積', unit: 'mL', min: 0 }, y: { label: '残っている酸が出せる H⁺・余った塩基', unit: 'mmol', min: 0 },
      series: [{ name: '酸が出せる H⁺（残り）', pts: [[0, nA], [veq, 0]] }, { name: '余った塩基', pts: [[veq, 0], [veq * 1.6, nA * 0.6]] }], marks: [{ x: veq, y: 0, label: '中和点' }], aria: '塩基を加えたときの、残っている酸と余った塩基の量' },
  });
}

function computeBack(v, ctx) {
  const acidFirst = v.ex !== 'base';
  const N1 = acidFirst ? '過剰に加えた酸' : '過剰に加えた塩基', N2 = acidFirst ? '逆滴定に使った塩基' : '逆滴定に使った酸', S = acidFirst ? '試料（塩基）' : '試料（酸）';
  const z1 = valence(v, 'z1', `${N1}の価数`), z2 = valence(v, 'z2', `${N2}の価数`), zs = valence(v, 'zs', `${S}の価数`);
  if (z1.error || z2.error || zs.error) return fail(z1.error, z2.error, zs.error);
  const X = [conc(v, 'c1', `${N1}の濃度`), vol(v, 'v1', `${N1}の体積`), conc(v, 'c2', `${N2}の濃度`), vol(v, 'v2', `${N2}の体積`, { allowZero: true })];
  for (const x of X) if (x.error) return fail(x.error);
  const [c1, v1, c2, v2] = X;
  const sig = sigFor(ctx, X.filter(x => x.value !== 0));
  const steps = [];
  convStep(steps, c1, 'mol/L'); convStep(steps, v1, 'L'); convStep(steps, c2, 'mol/L'); convStep(steps, v2, 'L');
  const a = z1.value * c1.value * v1.value, b = z2.value * c2.value * v2.value;
  if (b - a > EPS * a) return fail(`逆滴定で使った量（H⁺ に直して ${fmt(b * 1e3, 3)} mmol）が、はじめに加えた量（${fmt(a * 1e3, 3)} mmol）より多くなっています。試料が受け取った量が負になるので、値の入れ違いを確かめてください`);
  const d = cleanFloat(Math.max(0, a - b)), n = d / zs.value;
  steps.push({ tex: `n_1=${z1.value}\\times${fmtMid(c1.value, sig)}\\times${fmtMid(v1.value, sig)}=${fmtMid(a, sig)}\\ \\mathrm{mol}`, note: `${N1}（H⁺ に直した量）`, ask: { key: 'n1', label: `${N1}（H⁺ に直した量）`, value: a, unit: 'mol', alts: z1.value > 1 ? [{ value: a / z1.value, why: '価数をかけ忘れている' }] : [] } });
  steps.push({ tex: `n_2=${z2.value}\\times${fmtMid(c2.value, sig)}\\times${v2.value === 0 ? '0' : fmtMid(v2.value, sig)}=${b === 0 ? '0' : fmtMid(b, sig)}\\ \\mathrm{mol}`, note: `${N2}（H⁺ に直した量）。これは、試料と反応せずに残っていた分に等しい`, ...(b > 0 ? { ask: { key: 'n2', label: `${N2}（H⁺ に直した量）`, value: b, unit: 'mol' } } : {}) });
  steps.push({ tex: `n_1-n_2=${d === 0 ? '0' : fmtMid(d, sig)}\\ \\mathrm{mol}`, note: '差が、試料と反応した分', ...(d > 0 ? { ask: { key: 'd', label: '試料と反応した分（H⁺ に直した量）', value: d, unit: 'mol', alts: [{ value: b, why: '残っていた分を、試料の量と取り違えている' }, { value: a + b, why: '引かずに足している' }] } } : {}) });
  if (zs.value > 1) steps.push({ tex: `n=\\dfrac{${fmtMid(d, sig)}}{${zs.value}}=${fmtMid(n, sig)}\\ \\mathrm{mol}`, note: `試料は ${zs.value} 価なので、価数で割る`, ask: { key: 'n', label: '試料の物質量', value: n, unit: 'mol' } });
  // 引き算で桁が落ちるときの注意：差が、もとの量の 1/10 より小さい
  const small = d > 0 && d < a * 0.1;
  return report({
    given: [{ label: N1, tex: `${z1.value}\\ \\text{価},\\ ${qTeX(c1.raw, c1.sig, c1.unit)},\\ ${qTeX(v1.raw, v1.sig, v1.unit)}` }, { label: N2, tex: `${z2.value}\\ \\text{価},\\ ${qTeX(c2.raw, c2.sig, c2.unit)},\\ ${qTeX(v2.raw, Math.max(1, v2.sig), v2.unit)}` }, { label: S, tex: `${zs.value}\\ \\text{価}` }],
    target: `${S}の物質量`,
    laws: [{ name: '中和の量的関係（全体のつり合い）', tex: acidFirst ? 'n_{\\text{過剰の酸}}=n_{\\text{試料}}+n_{\\text{逆滴定の塩基}}' : 'n_{\\text{過剰の塩基}}=n_{\\text{試料}}+n_{\\text{逆滴定の酸}}', law: 'neutralization' }],
    conditions: ['はじめに加えた酸（塩基）が、試料に対して過剰であること。', '逆滴定の終点で、試料から生じた塩が滴定液と反応していないこと（指示薬の選び方で決まる）。', '一部だけを取って逆滴定したときは、全体の量に直してから入れる。'],
    why: '気体や水に溶けにくい固体は直接滴定しにくい。過剰の酸（塩基）と完全に反応させ、残った分を測れば、はじめの量との差から試料の量がわかる。',
    steps, units: '価数 × $\\mathrm{mol/L}\\times\\mathrm L=\\mathrm{mol}$。$\\ce{H+}$ の物質量にそろえてから引き算する。',
    result: [{ label: '試料の物質量', tex: d === 0 ? '0\\ \\mathrm{mol}' : qTeX(n, sig, 'mol'), value: n, unit: 'mol', sig }, { label: '残っていた分（H⁺ に直した量）', tex: b === 0 ? '0\\ \\mathrm{mol}' : qTeX(b, sig, 'mol'), value: b, unit: 'mol', sig }],
    notes: ['逆滴定に使った量が多いほど、試料は少なかったことになる（増減が逆）。', acidFirst ? '$\\ce{NH3}$ を硫酸に吸収させた場合、終点の液には $\\ce{NH4+}$ があって弱酸性なので、指示薬はメチルオレンジやメチルレッドを使う。' : '$\\ce{CO2}$ を $\\ce{Ba(OH)2}$ に吸収させた場合、$\\ce{CO2}$ は 2 価の酸として数える。沈殿の $\\ce{BaCO3}$ と反応しないよう、フェノールフタレインを使う。'],
    warnings: [small ? '試料の量が、はじめに加えた量の 10 分の 1 より小さくなっています。近い数の引き算なので、実際の有効数字は表示より少なくなります。' : null, d === 0 ? '試料と反応した量が 0 です。試料が含まれていないか、値の入れ違いがあります。' : null, ambiguousNote(X, ctx)].filter(Boolean),
    chart: d > 0 ? { type: 'stack', title: 'はじめに加えた量の内訳（H⁺ に直した量）', unit: 'mmol', segments: [{ name: '試料と反応', value: d * 1e3 }, ...(b > 0 ? [{ name: '残り（逆滴定で測る）', value: b * 1e3 }] : [])], aria: 'はじめに加えた量を、試料と反応した分と残った分に分けた帯' } : null,
  });
}

function computeTwo(v, ctx) {
  const c = conc(v, 'c1', '塩酸の濃度'), v1 = vol(v, 'v1', '1 回目の変色までの体積', { allowZero: true }), v2 = vol(v, 'v2', '1 回目から 2 回目の変色までの体積', { allowZero: true }), vs = vol(v, 'vs', '滴定した試料水溶液の体積');
  for (const x of [c, v1, v2, vs]) if (x.error) return fail(x.error);
  if (v1.value === 0 && v2.value === 0) return fail('滴下した体積が 2 つとも 0 では計算できません');
  const X = [c, v1, v2, vs], sig = sigFor(ctx, X.filter(x => x.value !== 0));
  const steps = [];
  for (const x of X) convStep(steps, x, x === c ? 'mol/L' : 'L');
  const a = c.value * v1.value, b = c.value * v2.value, d = a - b, tol = 1e-9 * Math.max(a, b);
  const kind = a === 0 ? 'bicarb' : b === 0 ? 'naoh' : Math.abs(d) <= tol ? 'carb' : d > 0 ? 'mix1' : 'mix2';
  const NAME = { bicarb: '$\\ce{NaHCO3}$ だけ', naoh: '$\\ce{NaOH}$ だけ', carb: '$\\ce{Na2CO3}$ だけ', mix1: '$\\ce{NaOH}$ と $\\ce{Na2CO3}$', mix2: '$\\ce{Na2CO3}$ と $\\ce{NaHCO3}$' }[kind];
  const carb = kind === 'bicarb' || kind === 'naoh' ? 0 : Math.min(a, b), naoh = d > tol ? d : 0, bic = -d > tol ? -d : 0;
  const z = (x) => (x === 0 ? '0' : fmtMid(x, sig));
  steps.push({ tex: `n_1=${fmtMid(c.value, sig)}\\times${z(v1.value)}=${z(a)}\\ \\mathrm{mol}`, note: '1 回目の変色（フェノールフタレイン）までの HCl', ...(a > 0 ? { ask: { key: 'n1', label: '1 回目の変色までの HCl', value: a, unit: 'mol' } } : {}) });
  steps.push({ tex: `n_2=${fmtMid(c.value, sig)}\\times${z(v2.value)}=${z(b)}\\ \\mathrm{mol}`, note: '1 回目から 2 回目（メチルオレンジ）までの HCl。$\\ce{NaHCO3}$ だけが反応する', ...(b > 0 ? { ask: { key: 'n2', label: '1 回目から 2 回目までの HCl', value: b, unit: 'mol' } } : {}) });
  const OPT = ['$\\ce{NaOH}$ と $\\ce{Na2CO3}$', '$\\ce{Na2CO3}$ と $\\ce{NaHCO3}$', '$\\ce{Na2CO3}$ だけ', '$\\ce{NaHCO3}$ だけ', '$\\ce{NaOH}$ だけ'];
  const rel = { mix1: 'n_1>n_2', mix2: 'n_1<n_2', carb: 'n_1=n_2', bicarb: 'n_1=0', naoh: 'n_2=0' }[kind];
  steps.push({ tex: `${rel}`, note: `溶けていたのは ${NAME}`, ask: { key: 'kind', kind: 'choice', label: '溶けていた物質', options: OPT, value: OPT.indexOf(NAME), whyWrong: { 0: 'NaOH があると、1 回目までの方が多くなります（n₁ > n₂）', 1: 'はじめから NaHCO₃ があると、1 回目より後の方が多くなります（n₁ < n₂）', 2: 'Na₂CO₃ だけなら、1 段階目と 2 段階目は同じ量です（n₁ = n₂）', 3: 'NaHCO₃ だけなら、はじめからフェノールフタレインは赤くなりません（n₁ = 0）', 4: 'NaOH だけなら、2 回目まではほとんど滴下しません（n₂ = 0）' } } });
  const comp = [];
  if (carb > 0) { comp.push(['Na2CO3', carb]); steps.push({ tex: `n(\\ce{Na2CO3})=${kind === 'mix2' ? 'n_1' : 'n_2'}=${fmtMid(carb, sig)}\\ \\mathrm{mol}`, note: kind === 'mix2' ? '1 回目の変色までに反応するのは $\\ce{Na2CO3}$ の 1 段階目だけ' : '2 段階目に反応する $\\ce{NaHCO3}$ は、すべてもとの $\\ce{Na2CO3}$ から生じたもの', ask: { key: 'carb', label: 'Na₂CO₃ の物質量', value: carb, unit: 'mol', alts: [{ value: carb / 2, why: '2 で割っている（1 段階分の量がそのまま Na₂CO₃ の量）' }] } }); }
  if (naoh > 0) { comp.push(['NaOH', naoh]); steps.push({ tex: `n(\\ce{NaOH})=n_1-n_2=${fmtMid(naoh, sig)}\\ \\mathrm{mol}`, note: '1 回目の変色までには、$\\ce{NaOH}$ と $\\ce{Na2CO3}$ の 1 段階目が反応する', ask: { key: 'naoh', label: 'NaOH の物質量', value: naoh, unit: 'mol', alts: [{ value: a, why: 'Na₂CO₃ の 1 段階目の分を引いていない' }] } }); }
  if (bic > 0) { comp.push(['NaHCO3', bic]); steps.push({ tex: `n(\\ce{NaHCO3})=n_2-n_1=${fmtMid(bic, sig)}\\ \\mathrm{mol}`, note: '2 段階目には、$\\ce{Na2CO3}$ から生じた分と、はじめからあった分が反応する', ask: { key: 'bic', label: 'NaHCO₃ の物質量', value: bic, unit: 'mol', alts: [{ value: b, why: 'Na₂CO₃ から生じた分を引いていない' }] } }); }
  for (const [f, n] of comp) steps.push({ tex: `c(\\ce{${f}})=\\dfrac{${fmtMid(n, sig)}}{${fmtMid(vs.value, sig)}}=${fmtMid(n / vs.value, sig)}\\ \\mathrm{mol/L}`, ask: { key: `c${f}`, label: `${f} のモル濃度`, value: n / vs.value, unit: 'mol/L' } });
  const seg = [naoh > 0 && { name: 'NaOH', value: naoh * 1e3 }, carb > 0 && { name: 'Na₂CO₃ 1 段階目', value: carb * 1e3 }, carb > 0 && { name: 'Na₂CO₃ 2 段階目', value: carb * 1e3 }, bic > 0 && { name: 'はじめの NaHCO₃', value: bic * 1e3 }].filter(Boolean);
  return report({
    given: [{ label: '塩酸', tex: qTeX(c.raw, c.sig, c.unit) }, { label: '1 回目の変色まで V₁', tex: qTeX(v1.raw, Math.max(1, v1.sig), v1.unit) }, { label: '1 回目から 2 回目まで V₂', tex: qTeX(v2.raw, Math.max(1, v2.sig), v2.unit) }, { label: '試料水溶液', tex: qTeX(vs.raw, vs.sig, vs.unit) }],
    target: '溶けていた物質と、それぞれの物質量・モル濃度',
    laws: [{ name: '1 段階目（フェノールフタレイン）', tex: '\\ce{OH- + H+ -> H2O},\\ \\ce{CO3^2- + H+ -> HCO3-}', law: 'neutralization' }, { name: '2 段階目（メチルオレンジ）', tex: '\\ce{HCO3- + H+ -> H2O + CO2}' }],
    conditions: ['溶けているのは $\\ce{NaOH}$・$\\ce{Na2CO3}$・$\\ce{NaHCO3}$ だけ（ほかの酸・塩基を含まない）とする。', '$V_2$ は 1 回目の変色からの追加の体積。はじめからの合計ではない。', '$\\ce{NaOH}$ と $\\ce{NaHCO3}$ は反応して $\\ce{Na2CO3}$ になるので、いっしょには存在しない。'],
    why: '$\\ce{CO3^2-}$ は $\\ce{H+}$ を 1 個ずつ 2 段階で受け取る。1 段階目と 2 段階目に必要な $\\ce{H+}$ は同じ量なので、$V_1$ と $V_2$ の差が、$\\ce{NaOH}$（または はじめからの $\\ce{NaHCO3}$）の分になる。',
    steps, units: '$\\mathrm{mol/L}\\times\\mathrm L=\\mathrm{mol}$。濃度は、滴定した試料水溶液の体積（L）で割る。',
    result: comp.flatMap(([f, n]) => [{ label: `${f} の物質量`, tex: qTeX(n, sig, 'mol'), value: n, unit: 'mol', sig }, { label: `${f} の濃度`, tex: qTeX(n / vs.value, sig, 'mol/L'), value: n / vs.value, unit: 'mol/L', sig }]),
    notes: [`$V_1$ と $V_2$ の大小で、溶けていた物質がわかる。今回は ${NAME}。`, '1 回目の変色点の液は $\\ce{NaHCO3}$ の弱い塩基性、2 回目の変色点の液は $\\ce{CO2}$ が溶けた弱い酸性。', '試料の一部を取って滴定したときは、最後に全体の量に直す。'],
    warnings: [Math.abs(d) > tol && Math.abs(d) < 0.02 * Math.max(a, b) ? '$V_1$ と $V_2$ の差が 2 % より小さくなっています。読み取りの誤差と区別できないので、$\\ce{Na2CO3}$ だけの可能性もあります。' : null, ambiguousNote(X, ctx)].filter(Boolean),
    chart: { type: 'stack', title: '加えた HCl の使いみち', unit: 'mmol', segments: seg, aria: '加えた塩酸が、どの反応に使われたかを分けた帯' },
  });
}

const neutral = {
  id: 'neutral', theme: 'neutral', name: '中和の量的関係',
  goal: '滴定の結果から、酸・塩基の濃度や物質量を求める',
  defaults: { mode: 'titr', unk: 'cb', za: '2', ca: '0.10', 'ca@u': 'mol/L', va: '10.0', 'va@u': 'mL', zb: '1', cb: '', 'cb@u': 'mol/L', vb: '12.5', 'vb@u': 'mL',
    ex: 'acid', z1: '2', z2: '1', zs: '1', c1: '0.10', 'c1@u': 'mol/L', v1: '20.0', 'v1@u': 'mL', c2: '0.10', 'c2@u': 'mol/L', v2: '15.0', 'v2@u': 'mL', vs: '20.0', 'vs@u': 'mL' },
  inputs(v) {
    const m = v.mode in MODE ? v.mode : 'titr';
    // モードを切りかえたら、意味の違う体積・濃度を持ち越さない
    const base = [{ key: 'mode', type: 'select', label: '滴定の種類', options: Object.entries(MODE), clears: ['c1', 'v1', 'c2', 'v2', 'vs'] }];
    if (m === 'titr') {
      const u = v.unk in UNK ? v.unk : 'cb';
      const f = { ca: qc('ca', '酸の濃度'), va: qv('va', '酸の体積'), cb: qc('cb', '塩基の濃度'), vb: qv('vb', '塩基の体積（中和点まで）') };
      return [...base, { key: 'unk', type: 'select', label: '求めるもの', options: Object.entries(UNK) },
        val('za', '酸の価数', '例：HCl・CH3COOH は 1、H2SO4・(COOH)2 は 2'), ...['ca', 'va'].filter(k => k !== u).map(k => f[k]),
        val('zb', '塩基の価数', '例：NaOH・NH3 は 1、Ca(OH)2・Ba(OH)2 は 2'), ...['cb', 'vb'].filter(k => k !== u).map(k => f[k])];
    }
    if (m === 'back') {
      const A = v.ex !== 'base', a = A ? '酸' : '塩基', b = A ? '塩基' : '酸';
      return [...base, { key: 'ex', type: 'select', label: '過剰に加えたもの', options: [['acid', '酸（試料は塩基・NH₃ など）'], ['base', '塩基（試料は酸・CO₂ など）']] },
        val('z1', `過剰に加えた${a}の価数`), qc('c1', `過剰に加えた${a}の濃度`), qv('v1', `過剰に加えた${a}の体積`),
        val('z2', `逆滴定に使った${b}の価数`), qc('c2', `逆滴定に使った${b}の濃度`), qv('v2', `逆滴定に使った${b}の体積`),
        val('zs', `試料（${b}）の価数`, A ? '例：NH3 は 1' : '例：CO2 は 2')];
    }
    return [...base, qc('c1', '塩酸の濃度'), qv('v1', '1 回目の変色（フェノールフタレイン）までの体積 V₁'), qv('v2', '1 回目から 2 回目（メチルオレンジ）までの追加の体積 V₂'), qv('vs', '滴定した試料水溶液の体積')];
  },
  compute(v, ctx) { return v.mode === 'back' ? computeBack(v, ctx) : v.mode === 'two' ? computeTwo(v, ctx) : computeTitr(v, ctx); },
  practice: {
    levels: [1, 2, 3],
    gen(level, R) {
      const U = { 'ca@u': 'mol/L', 'va@u': 'mL', 'cb@u': 'mol/L', 'vb@u': 'mL', 'c1@u': 'mol/L', 'v1@u': 'mL', 'c2@u': 'mol/L', 'v2@u': 'mL', 'vs@u': 'mL' };
      if (level === 1) {
        const [a, za, ca, va, b, zb, vb] = R.pick([['塩酸', 1, '0.100', '10.0', '水酸化ナトリウム', 1, '8.00'], ['硫酸', 2, '0.0500', '20.0', '水酸化ナトリウム', 1, '16.0'], ['シュウ酸', 2, '0.0500', '10.0', '水酸化ナトリウム', 1, '12.5'], ['塩酸', 1, '0.100', '25.0', '水酸化カルシウム', 2, '50.0']]);
        return { vals: { ...U, mode: 'titr', unk: 'cb', za: String(za), ca, va, zb: String(zb), cb: '', vb }, prompt: `${ca} mol/L の${a} ${va} mL を、濃度のわからない${b}水溶液で滴定すると、${vb} mL で中和した。${b}水溶液のモル濃度を求めよ。`, asks: ['nH', 'x'] };
      }
      if (level === 2) {
        const [c1, v1, c2, v2] = R.pick([['0.100', '20.0', '0.100', '15.0'], ['0.0500', '50.0', '0.100', '20.0'], ['0.0500', '25.0', '0.100', '10.0'], ['0.100', '25.0', '0.200', '12.5']]);
        return { vals: { ...U, mode: 'back', ex: 'acid', z1: '2', c1, v1, z2: '1', c2, v2, zs: '1' }, prompt: `発生したアンモニアを ${c1} mol/L の硫酸 ${v1} mL にすべて吸収させ、残った硫酸を ${c2} mol/L の水酸化ナトリウム水溶液で滴定すると ${v2} mL を要した。吸収したアンモニアの物質量を求めよ。`, asks: ['n1', 'n2', 'd'] };
      }
      const [v1, v2, mix, asks] = R.pick([['15.0', '5.00', 'NaOH と Na2CO3', ['carb', 'naoh']], ['12.0', '8.00', 'NaOH と Na2CO3', ['carb', 'naoh']], ['6.00', '14.0', 'Na2CO3 と NaHCO3', ['carb', 'bic']], ['5.00', '12.0', 'Na2CO3 と NaHCO3', ['carb', 'bic']]]);
      return { vals: { ...U, mode: 'two', c1: '0.100', v1, v2, vs: '20.0' }, prompt: `${mix} を溶かした水溶液 20.0 mL を、0.100 mol/L の塩酸で滴定した。フェノールフタレインの変色までに ${v1} mL、続けてメチルオレンジの変色までにさらに ${v2} mL を要した。それぞれの物質量を求めよ。`, asks: ['n1', 'n2', ...asks] };
    },
  },
};

export const TOOLS = [neutral];
