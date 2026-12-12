// 計算ワークベンチ（js/calc/）の単体テスト
//   1. 数の読み取りと有効数字  2. 単位の換算  3. 化学式・モル質量・反応式（図鑑のすべての反応式がつり合う）
//   4. 既知の計算問題との照合（教科書・入試の典型値）  5. 境界値・異常値（拒否するものと注意を出すもの）
//   6. 練習モードの答え合わせ  7. すべての出力（計算過程・結果）と練習の問題が KaTeX で描ける
//   8. テーマのデータ（ツール・暗記カードのデッキ・関連問題）  9. 練習の記録
//   node tests/calc.test.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Core = await import('../js/calc/core.js');
const Chem = await import('../js/calc/chem.js');
const { TOOLS, toolById, relatedProblems, themesForEntry, recordPractice, recordUse, markReview, dueTools, themeStats } = await import('../js/calc/registry.js');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, rel = 1e-3) => Math.abs(a - b) <= rel * Math.max(Math.abs(b), 1e-300);
const Z = JSON.parse(fs.readFileSync(path.join(root, 'data/zukan.json'), 'utf8'));
const table = Chem.massTable(Z.elements.elements);
const ctx = { table, sig: 'auto' };
const run = (id, vals, c = ctx) => toolById.get(id).compute(vals, c);
const res = (r, label) => (r.result.find(x => x.label.startsWith(label)) || {}).value;

// ---------------------------------------------------------------- 1. 数と有効数字
{
  const P = Core.parseNum;
  ok(P('2.50').value === 2.5 && P('2.50').sig === 3, '2.50 は 3 桁');
  ok(P('0.0250').sig === 3 && P('0.0250').value === 0.025, '0.0250 は 3 桁（先頭の 0 は数えない）');
  ok(P('1.2×10^-3').value === 0.0012 && P('1.2×10^-3').sig === 2, '×10^ の形');
  ok(P('1.2e-3').value === 0.0012 && P('6.02×10²³').value === 6.02e23 && P('6.02×10²³').sig === 3, 'e 表記・上付き文字');
  ok(P('１．５').value === 1.5, '全角の数字');
  ok(P('300').ambiguous && !P('300.').ambiguous && !P('3.0').ambiguous, '小数点のない末尾の 0 はあいまい');
  ok(!P('abc').ok && !P('').ok && P('').empty, '読めない入力・空欄');
  ok(P('-2.0').value === -2, '負の数');
  ok(Core.fmt(0.20, 2) === '0.20' && Core.fmt(1300, 2) === '1.3\\times10^{3}' && Core.fmt(6.02e23, 3) === '6.02\\times10^{23}' && Core.fmt(250, 3) === '250', '有効数字での表示（末尾の 0 が紛らわしいときは指数）');
  ok(Core.fmt(0.1 + 0.2, 3) === '0.300', '浮動小数点の誤差を表示に出さない');
  ok(Core.sigOfInputs(3, 2, 4) === 2, '掛け算・割り算は桁数の最小');
}
// ---------------------------------------------------------------- 2. 単位
{
  const c = Core.convert;
  ok(c(250, 'mL', 'L') === 0.25 && c(1, 'L', 'mL') === 1000 && c(5, 'cm3', 'mL') === 5, 'mL と L・cm³');
  ok(c(101.3, 'kPa', 'Pa') === 101300 && c(1, 'atm', 'Pa') === 101300 && near(c(760, 'mmHg', 'Pa'), 101300), 'Pa・kPa・atm・mmHg');
  ok(c(27, 'C', 'K') === 300 && c(300, 'K', 'C') === 27 && c(0, 'C', 'K') === 273, '℃ と K（+273）');
  ok(c(25, 'mmol', 'mol') === 0.025 && c(2.5, 'g', 'mg') === 2500 && c(2, 'kg', 'g') === 2000, 'mmol・mg・kg');
  ok(c(20, 'mmol/L', 'mol/L') === 0.02 && c(1.2, 'g/L', 'g/mL') === 0.0012, '濃度・密度');
  let e = ''; try { c(1, 'g', 'L'); } catch (x) { e = x.message; }
  ok(/換算できません/.test(e), '次元の違う単位は換算しない');
  ok(Core.readQty('-1', 'g', { label: '質量', dim: 'mass' }).error && Core.readQty('0', 'g', { label: '質量', dim: 'mass' }).error, '負・0 の質量は受け付けない');
  ok(Core.readQty('-300', 'C', { label: '温度', dim: 'temp' }).error && !Core.readQty('-20', 'C', { label: '温度', dim: 'temp' }).error, '0 K 以下の温度は拒否、−20 ℃ はよい');
  ok(Core.convTeX(250, 'mL', 'L', 3).tex.includes('0.250'), '換算の説明');
}
// ---------------------------------------------------------------- 3. 化学式・反応式
{
  const M = (f) => Chem.molarMass(f, table).M;
  ok(M('H2O') === 18 && M('CO2') === 44 && M('NaCl') === 58.5 && M('CaCO3') === 100 && M('C6H12O6') === 180, 'よく出るモル質量');
  ok(M('CuSO4·5H2O') === 249.5 && M('CuSO4.5H2O') === 249.5 && M('Na2CO3·10H2O') === 286, '水和物（· と .）');
  ok(M('Ca(OH)2') === 74 && M('Al2(SO4)3') === 342 && M('[Cu(NH3)4]SO4') === 227.5 && M('(COOH)2·2H2O') === 126, '括弧・錯イオン');
  ok(Chem.parseFormula('SO4^2-').charge === -2 && Chem.parseFormula('NH4+').charge === 1 && Chem.parseFormula('Fe^3+').charge === 3, 'イオンの電荷');
  ok(!Chem.parseFormula('h2o').ok && !Chem.parseFormula('Ca(OH2').ok && !Chem.molarMass('Xx2', table).ok, '読めない化学式');
  const b = (s) => Chem.balance(Chem.parseEquation(s));
  ok(b('C3H8 + O2 -> CO2 + H2O').coefs.join() === '1,5,3,4', 'プロパンの燃焼の係数');
  ok(b('Al + O2 -> Al2O3').coefs.join() === '4,3,2', 'アルミニウムの燃焼の係数');
  ok(b('Cu + HNO3 -> Cu(NO3)2 + H2O + NO').coefs.join() === '3,8,3,4,2', '銅と希硝酸の係数');
  ok(b('MnO4^- + H^+ + e^- -> Mn^2+ + H2O').coefs.join() === '1,8,5,1,4', '半反応式（電荷も保存）');
  ok(!b('MnO4^- + H2O2 + H^+ -> Mn^2+ + O2 + H2O').ok, '係数が 1 通りに決まらない式は決めない（電子の数の条件が要る）');
  ok(!b('H2 -> O2').ok, 'つり合いようのない式');
  // 図鑑のすべての反応式（データの検査は Python の chemlib.py でもしている。JS の読み方と食い違わないか）
  const eqs = [];
  for (const r of Z.reactions.reactions) { if (r.eq) eqs.push([r.id, r.eq]); for (const st of r.steps || []) eqs.push([r.id, st.eq]); if (r.total) eqs.push([r.id, r.total]); }
  const bad = eqs.filter(([, e]) => { const q = Chem.parseEquation(e); return !q.ok || !Chem.balanceCheck(q).ok; });
  ok(!bad.length, `図鑑の反応式 ${eqs.length}本がすべて読めてつり合う ${bad.slice(0, 3).join(' / ')}`);
}
// ---------------------------------------------------------------- 4. 既知の計算問題
{
  // 物質量
  let r = run('mole', { formula: 'CO2', kind: 'mass', q: '8.8', 'q@u': 'g' });
  ok(near(res(r, '物質量'), 0.2) && near(res(r, '粒子'), 1.204e23) && near(res(r, '体積'), 4.48), 'CO2 8.8 g = 0.20 mol = 1.2×10²³ 個 = 4.48 L');
  r = run('mole', { formula: 'O2', kind: 'volume', q: '560', 'q@u': 'mL' });
  ok(near(res(r, '物質量'), 0.025) && near(res(r, '質量'), 0.8), 'O2 560 mL（標準状態）= 0.0250 mol = 0.800 g');
  r = run('mole', { formula: 'H2O', kind: 'count', q: '3.01×10^23', 'q@u': '個' });
  ok(near(res(r, '質量'), 9.0), 'H2O 3.01×10²³ 個 = 9.0 g');
  // 量的関係・過不足
  r = run('stoich', { eq: '2H2 + O2 -> 2H2O', a0: '4.0', 'a0@u': 'g', a1: '16', 'a1@u': 'g' });
  ok(r.result[0].tex.includes('O2') && near(res(r, 'H2O'), 18) && near(res(r, 'H2（残る'), 2.0), 'H2 4.0 g + O2 16 g → O2 が限定、H2O 18 g、H2 2.0 g 残る');
  ok(near(r.massCheck.before, r.massCheck.after), '質量保存（反応前 = 反応後）');
  r = run('stoich', { eq: 'C3H8 + 5O2 -> 3CO2 + 4H2O', a0: '4.4', 'a0@u': 'g' });
  ok(near(res(r, 'CO2'), 13.2) && near(res(r, 'H2O'), 7.2), 'プロパン 4.4 g の燃焼：CO2 13.2 g、H2O 7.2 g');
  r = run('stoich', { eq: 'Zn + 2HCl -> ZnCl2 + H2', a0: '6.5', 'a0@u': 'g' });
  ok(r.result.some(x => x.tex.includes('2.24') || x.tex.includes('2.2')), 'Zn 6.5 g から H2 0.10 mol（2.24 L）');
  r = run('stoich', { eq: 'CaCO3 -> CaO + CO2', a2: '2.24', 'a2@u': 'L' });
  ok(near(res(r, 'CaCO3（必要'), 10), '逆算：CO2 2.24 L を得るには CaCO3 10 g');
  r = run('stoich', { eq: 'CaCO3 -> CaO + CO2', a2: '2.24', 'a2@u': 'L', yield: '80' });
  ok(near(res(r, 'CaCO3（必要'), 12.5), '逆算：収率 80 % なら CaCO3 12.5 g');
  r = run('stoich', { eq: 'N2 + 3H2 -> 2NH3', a0: '28', 'a0@u': 'g', a1: '6.0', 'a1@u': 'g', a2: '17', 'a2@u': 'g' });
  ok(near(res(r, '収率'), 50), 'N2 28 g + H2 6.0 g → NH3 理論 34 g、得た 17 g で収率 50 %');
  // 純度・収率
  r = run('yield', { eq: 'CaCO3 -> CaO + CO2', target: 'purity', r: '0', p: '2', sample: '12.5', actual: '4.4' });
  ok(near(res(r, '純度'), 80), '石灰石 12.5 g から CO2 4.4 g → 純度 80 %');
  r = run('yield', { eq: 'CaCO3 -> CaO + CO2', target: 'product', r: '0', p: '2', sample: '25.0', purity: '80', yield: '' });
  ok(near(res(r, '得られる'), 8.8), '純度 80 % の石灰石 25.0 g → CO2 8.8 g');
  r = run('yield', { eq: 'C2H5OH + CH3COOH -> CH3COOC2H5 + H2O', target: 'yield', r: '0', p: '2', sample: '4.6', actual: '6.6' });
  ok(near(res(r, '収率'), 75), 'エタノール 4.6 g → 酢酸エチル 6.6 g で収率 75 %');
  // 濃度
  r = run('conc', { formula: 'H2SO4', from: 'pct', c: '98', 'c@u': '%', d: '1.84', 'd@u': 'g/cm3' });
  ok(near(res(r, 'モル濃度'), 18.4) && near(res(r, '質量モル'), 500), '98 % 濃硫酸（1.84 g/cm³）= 18.4 mol/L・500 mol/kg');
  r = run('conc', { formula: 'HCl', from: 'pct', c: '36.5', 'c@u': '%', d: '1.18', 'd@u': 'g/cm3' });
  ok(near(res(r, 'モル濃度'), 11.8), '36.5 % 濃塩酸（1.18）= 11.8 mol/L');
  r = run('conc', { formula: 'NaOH', from: 'molar', c: '2.0', 'c@u': 'mol/L', d: '1.08', 'd@u': 'g/cm3' });
  ok(near(res(r, '質量パーセント'), 80 / 1080 * 100) && near(res(r, '質量モル'), 2 / 1.0), 'NaOH 2.0 mol/L（1.08）= 7.4 %・2.0 mol/kg');
  r = run('conc', { formula: 'C6H12O6', from: 'molal', c: '0.10', 'c@u': 'mol/kg', d: '', 'd@u': 'g/cm3' });
  ok(near(res(r, '質量パーセント'), 18 / 1018 * 100) && r.result.every(x => x.label !== 'モル濃度') && r.warnings.some(w => /密度がない/.test(w)), '質量モル濃度 → % は密度なしで、モル濃度は出さない');
  r = run('prep', { formula: 'CuSO4·5H2O', c: '0.100', 'c@u': 'mol/L', V: '250', 'V@u': 'mL' });
  ok(near(res(r, 'はかり取る'), 6.2375) && near(res(r, '（無水物'), 3.99), '0.100 mol/L CuSO4 250 mL：五水和物 6.24 g（無水物なら 3.99 g）');
  // 希釈・混合
  r = run('dilute', { mode: 'dilute', c1: '6.0', 'c1@u': 'mol/L', v1: '50', 'v1@u': 'mL', know: 'v2', v2: '300', 'v2@u': 'mL' });
  ok(near(res(r, '薄めた後の濃度'), 1.0) && near(res(r, '希釈の倍率'), 6), '6.0 mol/L 50 mL → 300 mL で 1.0 mol/L（6 倍）');
  r = run('dilute', { mode: 'dilute', c1: '12', 'c1@u': 'mol/L', v1: '20', 'v1@u': 'mL', know: 'c2', c2: '1.0', 'c2@u': 'mol/L' });
  ok(near(res(r, '薄めた後の全体積'), 240), '12 mol/L 20 mL を 1.0 mol/L に → 240 mL');
  r = run('dilute', { mode: 'mix', c1: '0.10', 'c1@u': 'mol/L', v1: '200', 'v1@u': 'mL', c2: '0.40', 'c2@u': 'mol/L', v2: '100', 'v2@u': 'mL' });
  ok(near(res(r, '混合後'), 0.2), '0.10 mol/L 200 mL + 0.40 mol/L 100 mL → 0.20 mol/L');
  r = run('dilute', { mode: 'mixpct', p1: '20', w1: '100', 'w1@u': 'g', p2: '5', w2: '200', 'w2@u': 'g' });
  ok(near(res(r, '混合後'), 10), '20 % 100 g + 5 % 200 g → 10 %');
  // 混合物
  r = run('mixture', { A: 'CO', B: 'CO2', mode: 'gas', m: '7.2', 'm@u': 'g', n: '4.48', 'n@u': 'L' });
  ok(near(res(r, 'CO'), 2.8) && near(res(r, '平均'), 36), 'CO + CO2：7.2 g・4.48 L → CO 2.8 g、平均 36');
  r = run('mixture', { A: 'Mg', B: 'Al', mode: 'product', m: '5.1', 'm@u': 'g', n: '5.6', 'n@u': 'L', kA: '1', kB: '1.5' });
  ok(near(res(r, 'Mg'), 2.4) && near(res(r, 'Al'), 2.7), 'Mg・Al 5.1 g から H2 5.6 L → Mg 2.4 g・Al 2.7 g');
}
// ---------------------------------------------------------------- 5. 境界値・異常値
{
  const err = (id, v) => { const r = run(id, v); return !r.ok ? r.errors.join() : ''; };
  ok(/つり合っていません/.test(err('stoich', { eq: 'H2 + O2 -> H2O', a0: '1' })) && run('stoich', { eq: 'H2 + O2 -> H2O', a0: '1' }).fix === '2H2 + O2 -> 2H2O', 'つり合わない式は拒否し、係数の候補を出す');
  ok(/少なくとも/.test(err('stoich', { eq: '2H2 + O2 -> 2H2O' })), '量が 1 つもない');
  ok(/100 %/.test(err('stoich', { eq: '2H2 + O2 -> 2H2O', a0: '4.0', 'a0@u': 'g', a2: '50', 'a2@u': 'g' })), '理論量をこえる生成物（収率 > 100 %）は拒否');
  ok(/100 % 未満/.test(err('conc', { formula: 'NaCl', from: 'pct', c: '100', 'c@u': '%' })), '100 % の濃度は拒否');
  ok(/密度が必要/.test(err('conc', { formula: 'NaCl', from: 'molar', c: '1.0', 'c@u': 'mol/L', d: '' })), 'モル濃度からの換算に密度がない');
  ok(/溶液の質量/.test(err('conc', { formula: 'H2SO4', from: 'molar', c: '30', 'c@u': 'mol/L', d: '1.2', 'd@u': 'g/cm3' })), '溶質が溶液より重くなる組み合わせは拒否');
  ok(/体積は増えます/.test(err('dilute', { mode: 'dilute', c1: '1.0', 'c1@u': 'mol/L', v1: '100', 'v1@u': 'mL', know: 'v2', v2: '50', 'v2@u': 'mL' })), '希釈で体積が減るのは拒否');
  ok(/濃くする/.test(err('dilute', { mode: 'dilute', c1: '1.0', 'c1@u': 'mol/L', v1: '10', 'v1@u': 'mL', know: 'c2', c2: '2.0', 'c2@u': 'mol/L' })), '希釈で濃くなるのは拒否');
  ok(/負になります/.test(err('mixture', { A: 'CO', B: 'CO2', mode: 'gas', m: '10', 'm@u': 'g', n: '2.24', 'n@u': 'L' })), '平均分子量が範囲外の混合物は拒否');
  ok(/区別できません/.test(err('mixture', { A: 'N2', B: 'CO', mode: 'mol', m: '2.8', 'm@u': 'g', n: '0.1', 'n@u': 'mol' })), 'モル質量が同じ成分は区別できない');
  ok(/純度が 100 %/.test(err('yield', { eq: 'CaCO3 -> CaO + CO2', target: 'purity', r: '0', p: '2', sample: '5.0', actual: '4.4' })), '純度 > 100 % は拒否');
  // 学習上の注意（拒否はしない）
  let r = run('mole', { formula: 'H2O', kind: 'volume', q: '22.4', 'q@u': 'L' });
  ok(r.ok && r.warnings.some(w => /気体ではない/.test(w)), '水に 22.4 L/mol：計算はするが注意を出す');
  r = run('mole', { formula: 'H2O', kind: 'mass', q: '18', 'q@u': 'g' });
  ok(r.ok && !r.result.some(x => x.label.startsWith('体積')), '気体でない物質には体積の結果を出さない');
  r = run('dilute', { mode: 'mix', c1: '0.10', 'c1@u': 'mol/L', v1: '200', 'v1@u': 'mL', c2: '0.40', 'c2@u': 'mol/L', v2: '100', 'v2@u': 'mL' });
  ok(r.warnings.some(w => /足し算にならない/.test(w)), '体積の足し算は近似だと知らせる');
  r = run('mole', { formula: 'CO2', kind: 'mass', q: '20', 'q@u': 'g' });
  ok(r.warnings.some(w => /あいまい/.test(w)), '「20 g」の桁数のあいまいさを知らせる');
  r = run('mole', { formula: 'CO2', kind: 'mass', q: '20' , 'q@u': 'g' }, { table, sig: 3 });
  ok(!r.warnings.some(w => /あいまい/.test(w)) && r.result[0].tex.startsWith('0.455'), '有効数字を指定したら、その桁で答える');
}
// ---------------------------------------------------------------- 6. 答え合わせ
{
  const A = { value: 0.2045, unit: 'mol' };
  ok(Core.checkAnswer('0.20', A).ok && Core.checkAnswer('0.205', A).ok && Core.checkAnswer('0.2045', A).ok, '桁を丸めた答えは正解');
  ok(!Core.checkAnswer('0.2', A).ok && /有効数字が足りません/.test(Core.checkAnswer('0.2', A).hint), '1 桁だけの答えは桁不足');
  ok(/10\^3/.test(Core.checkAnswer('204.5', A).hint) && /10\^-3/.test(Core.checkAnswer('2.045×10^-4', A).hint), '1000 倍のずれを知らせる');
  ok(!Core.checkAnswer('0.22', A).ok && Core.checkAnswer('0.21', { value: 0.2045 }).near, '近い値は「近い」');
  ok(Core.checkAnswer('1.2×10^23', { value: 1.204e23 }).ok, '指数の答え');
  ok(Core.checkAnswer('abc', A).error, '読めない答え');
}
// ---------------------------------------------------------------- 7. KaTeX で描けるか（計算過程・結果・練習の問題）
{
  const Module = require('module');
  const kpath = path.join(root, 'vendor', 'katex.min.js');
  const r0 = Module._resolveFilename;
  Module._resolveFilename = function (r, ...a) { return r === 'katex' ? kpath : r0.call(this, r, ...a); };
  const katex = require(kpath);
  require(path.join(root, 'vendor', 'mhchem.min.js'));
  const warn = console.warn; console.warn = () => {};
  const bad = [];
  let n = 0;
  const tex = (s, disp, where) => { n++; try { katex.renderToString(s, { throwOnError: true, displayMode: disp, strict: false }); } catch (e) { bad.push(`${where}: ${e.message.slice(0, 80)} :: ${s.slice(0, 80)}`); } };
  const inl = (s, where) => String(s || '').replace(/\$([^$]+)\$/g, (_, m) => { tex(m, false, where); return ''; });
  const check = (r, where) => {
    if (!r.ok) return;
    r.given.forEach(g => tex(g.tex, false, where)); inl(r.target, where); r.laws.forEach(l => tex(l.tex, false, where)); inl(r.why, where);
    r.steps.forEach(s => { tex(s.tex, true, where); inl(s.note, where); }); inl(r.units, where);
    r.result.forEach(x => tex(x.tex, false, where)); [...r.notes, ...r.warnings].forEach(x => inl(x, where));
  };
  let cases = 0, genFail = [];
  for (const t of TOOLS) {
    check(t.compute({ ...t.defaults }, ctx), `${t.id}:既定`);
    for (const lv of (t.practice || {}).levels || []) for (let k = 0; k < 25; k++) {
      const g = t.practice.gen(lv, Core.rng(1000 * lv + k + 7));
      const r = t.compute(g.vals, { table, sig: g.sig || 'auto' });
      cases++;
      if (!r.ok) { genFail.push(`${t.id} lv${lv}: ${r.errors}`); continue; }
      check(r, `${t.id}:練習${lv}`);
      const asked = r.steps.filter(s => s.ask && g.asks.includes(s.ask.key)).map(s => s.ask.key);
      if (asked.length !== g.asks.length) genFail.push(`${t.id} lv${lv}: 練習の段階 ${g.asks} のうち ${asked} しか作れない`);
      // 正しい値を有効数字 3 桁で入れれば正解になる
      for (const s of r.steps.filter(s => s.ask && g.asks.includes(s.ask.key))) if (!Core.checkAnswer(Core.strSig(s.ask.value, 3), s.ask).ok) genFail.push(`${t.id} lv${lv}: ${s.ask.key} が正解にならない`);
    }
  }
  console.warn = warn;
  ok(!bad.length, `計算過程と結果の数式 ${n}個が KaTeX で描ける ${bad.slice(0, 4).join(' | ')}`);
  ok(!genFail.length, `練習の問題 ${cases}問が計算でき、すべての段階を問える ${[...new Set(genFail)].slice(0, 4).join(' | ')}`);
}
// ---------------------------------------------------------------- 8. テーマのデータ
{
  const C = JSON.parse(fs.readFileSync(path.join(root, 'data/calc.json'), 'utf8'));
  const decks = new Set(JSON.parse(fs.readFileSync(path.join(root, 'data/cards.json'), 'utf8')).decks.map(d => d.id));
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).problems;
  for (const t of C.themes) {
    ok(t.tools.every(id => toolById.has(id) && toolById.get(id).theme === t.id || toolById.get(id).theme === 'conc'), `${t.id}：ツールがある`);
    ok(t.cards.every(c => decks.has(c.deck)), `${t.id}：暗記カードのデッキがある`);
    ok(relatedProblems(t, idx).length >= 5, `${t.id}：関連する問題が 5 問以上`);
  }
  ok(TOOLS.every(t => C.themes.some(th => th.tools.includes(t.id))), 'すべてのツールがどれかのテーマにある');
  const linked = idx.filter(e => themesForEntry(e, C.themes).length).length;
  ok(linked >= 20, `問題から計算テーマへのつながり ${linked}問`);
}
// ---------------------------------------------------------------- 9. 練習の記録
{
  const st = { calc: {} };
  recordUse(st, 'mole', 1000);
  ok(st.calc.mole.u === 1 && st.calc.mole.n === 0, '使った回数（練習ではない）');
  recordPractice(st, 'mole', 3, 2000); recordPractice(st, 'mole', 1, 3000); recordPractice(st, 'mole', 2, 4000);
  ok(st.calc.mole.n === 3 && st.calc.mole.ok === 1 && st.calc.mole.g.join() === '3,1,2' && st.calc.mole.st.reps === 3, '練習の回数・1 回で正解・評価の履歴・復習状態');
  ok(dueTools(st, 4000 + 86400000 * 5).includes('mole') && !dueTools(st, 4001).includes('mole'), '復習の時期');
  markReview(st, 'stoich', true, 5000);
  ok(dueTools(st, 5001).includes('stoich'), '復習に追加したものは復習に出る');
  const th = { tools: ['mole'] };
  ok(themeStats(st, th).score === 1 / 3, '得意度 = 最近の練習で 1 回で正解した割合');
  const S = await import('../js/store.js');
  ok(!S.audit({ ...S.freshState(), calc: st.calc }, {}).errors.length, '練習の記録は store の点検を通る');
  ok(S.audit({ ...S.freshState(), calc: { x: { n: 1, ok: 2, last: 1, g: [] } } }, {}).errors.some(e => e.code === 'calc_invalid'), '正しくない練習の記録は点検で見つかる');
  const M = S.mergeState({ ...S.freshState(), calc: { mole: { n: 3, ok: 1, u: 1, last: 10, g: [3] } } }, { ...S.freshState(), calc: { mole: { n: 1, ok: 1, u: 4, last: 20, g: [4] }, conc: { n: 1, ok: 0, u: 0, last: 5, g: [1] } } });
  ok(M.calc.mole.last === 20 && M.calc.mole.n === 3 && M.calc.mole.u === 4 && M.calc.conc, '同期：ツールごとに新しい方、回数は多い方');
  const old = S.migrate({ ...S.freshState(), schema: 2, calc: undefined });
  ok(old.state.schema === 3 && old.state.calc && old.applied.includes('schema 2→3'), 'schema 2 → 3 の移行で練習の記録を足す');
}

console.log(`calc.test: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exit(fail ? 1 : 0);
