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
  r = run('stoich', { eq: 'CaCO3 -> CaO + CO2', a2k: 'gas', a2: '2.24', 'a2@u': 'L' });
  ok(near(res(r, 'CaCO3（必要'), 10), '逆算：CO2 2.24 L を得るには CaCO3 10 g');
  r = run('stoich', { eq: 'CaCO3 -> CaO + CO2', a2k: 'gas', a2: '2.24', 'a2@u': 'L', yield: '80' });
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


const __p10 = pass;
// ---------------------------------------------------------------- 10. v0.5：気体・熱化学・問題からの受け渡し
// 期待値はすべて手計算（コメントの式）。関数の出力から逆算していない。
{
  const stepAsk = (r, key) => (r.steps.find(st => st.ask && st.ask.key === key) || {}).ask;
  // ---- 気体の状態方程式（R = 8.31×10³ Pa·L/(K·mol)）
  let r = run('idealgas', { unk: 'P', sys: 'PaL', V: '10', 'V@u': 'L', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '300', 'T@u': 'K' });
  ok(r.ok && near(res(r, '圧力'), 0.50 * 8.31e3 * 300 / 10), 'PV=nRT：P = 0.50×8.31e3×300/10 = 1.2465e5 Pa');
  r = run('idealgas', { ...toolById.get('idealgas').defaults });
  ok(r.ok && near(res(r, '体積'), 0.50 * 8.31e3 * 300 / 1.0e5), 'PV=nRT：27 ℃ → 300 K、V = 12.465 L');
  const rSI = run('idealgas', { unk: 'V', sys: 'SI', P: '1.0×10^5', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '27', 'T@u': 'C' });
  ok(rSI.ok && near(res(rSI, '体積'), 12.465), 'R の単位系を SI（m³）にしても同じ体積（L に直して 12.465）');
  const rAtm = run('idealgas', { unk: 'V', sys: 'atmL', P: '1.0', 'P@u': 'atm', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '300', 'T@u': 'K' });
  ok(rAtm.ok && near(res(rAtm, '体積'), 0.5 * 300 * 8310 / 101300), 'atm·L の R：V = 0.5×300×8310/101300 = 12.305 L');
  r = run('idealgas', { unk: 'M', sys: 'PaL', P: '1.0×10^5', 'P@u': 'Pa', V: '0.83', 'V@u': 'L', m: '1.0', 'm@u': 'g', T: '27', 'T@u': 'C' });
  ok(r.ok && near(res(r, 'モル質量'), 1.0 * 8.31e3 * 300 / (1.0e5 * 0.83)), '分子量の決定：M = 1.0×8.31e3×300/(1.0e5×0.83) = 30.0（THE-GAS-004）');
  r = run('idealgas', { unk: 'P', sys: 'PaL', V: '10', 'V@u': 'L', nmode: 'mass', formula: 'CO2', m: '4.4', 'm@u': 'g', T: '300', 'T@u': 'K' });
  ok(r.ok && near(stepAsk(r, 'n').value, 4.4 / 44.0) && near(res(r, '圧力'), 0.10 * 8.31e3 * 300 / 10), '質量から：CO2 4.4 g = 0.10 mol');
  ok(stepAsk(run('idealgas', { ...toolById.get('idealgas').defaults }), 'V').alts.some(a => near(a.value, 0.5 * 8.31e3 * 27 / 1e5)), '℃ のまま代入した値を「考えられる原因」に持つ');
  // ---- 気体の法則
  r = run('gaslaw', { law: 'boyle', unk: 'V', P1: '1.0×10^5', 'P1@u': 'Pa', V1: '2.0', 'V1@u': 'L', P2: '4.0×10^5', 'P2@u': 'Pa' });
  ok(r.ok && near(res(r, '変化後'), 1.0e5 * 2.0 / 4.0e5), 'ボイル：1.0e5×2.0/4.0e5 = 0.50 L（THE-GAS-001）');
  r = run('gaslaw', { law: 'charles', unk: 'V', V1: '3.0', 'V1@u': 'L', T1: '27', 'T1@u': 'C', T2: '127', 'T2@u': 'C' });
  ok(r.ok && near(res(r, '変化後'), 3.0 * 400 / 300), 'シャルル：3.0×400/300 = 4.0 L（THE-GAS-002）');
  const ch = stepAsk(r, 'x2');
  ok(ch.alts.some(a => near(a.value, 3.0 * 127 / 27) && /℃/.test(a.why)) && Core.checkAnswer('14', ch).causes?.some(c => /℃/.test(c)), '℃ の比（3.0×127/27 = 14）は「考えられる原因：℃ のまま」');
  r = run('gaslaw', { ...toolById.get('gaslaw').defaults });
  ok(r.ok && near(res(r, '変化後'), 2.0 * (1.0e5 / 2.0e5) * (400 / 300)), 'ボイル・シャルル：2.0×(1/2)×(400/300) = 1.33 L');
  r = run('gaslaw', { law: 'gaylussac', unk: 'P', P1: '1.0×10^5', 'P1@u': 'Pa', T1: '27', 'T1@u': 'C', T2: '87', 'T2@u': 'C' });
  ok(r.ok && near(res(r, '変化後'), 1.0e5 * 360 / 300), '体積一定：1.0e5×360/300 = 1.2e5 Pa');
  r = run('gaslaw', { law: 'avogadro', unk: 'V', V1: '2.0', 'V1@u': 'L', n1: '0.10', 'n1@u': 'mol', n2: '0.25', 'n2@u': 'mol' });
  ok(r.ok && near(res(r, '変化後'), 5.0), 'アボガドロ：2.0×0.25/0.10 = 5.0 L');
  r = run('gaslaw', { law: 'combined', unk: 'T', P1: '101.3', 'P1@u': 'kPa', V1: '400', 'V1@u': 'mL', T1: '27', 'T1@u': 'C', P2: '2.0×10^5', 'P2@u': 'Pa', V2: '0.30', 'V2@u': 'L' });
  ok(r.ok && near(res(r, '変化後'), 300 * (200 * 300) / (101.3 * 400)), '単位のそろっていない変化前後：T2 = 300×(200 kPa×300 mL)/(101.3×400) = 444 K');
  const law = stepAsk(run('gaslaw', { law: 'charles', unk: 'V', V1: '3.0', 'V1@u': 'L', T1: '27', 'T1@u': 'C', T2: '127', 'T2@u': 'C' }), 'law');
  ok(law && law.kind === 'choice' && law.options[law.value].startsWith('シャルル') && law.whyWrong[0], '練習：何が一定かから法則を選ぶ（選択の段）');
  // ---- 水蒸気圧の表・分圧・水上置換
  const R5 = await import('../js/calc/refdata.js');
  ok(R5.waterVaporPressure(25).exact && near(R5.waterVaporPressure(25).P, 3169.0), '水蒸気圧 25 ℃ = 3.1690 kPa（CRC 表の値）');
  ok(near(R5.waterVaporPressure(27).P, 3567, 3e-3) && !R5.waterVaporPressure(27).exact, '27 ℃ は補間：CRC の 3.567 kPa と 0.3 % 以内');
  ok(R5.waterVaporPressure(120) === null && R5.waterVaporPressure(-5) === null, '表の範囲外（0〜100 ℃ の外）は値を出さない');
  ok(R5.WATER_VP.source && R5.SOURCES[R5.WATER_VP.source] && R5.FORMATION.source && R5.SOURCES[R5.FORMATION.source], '表の出典がある');
  r = run('partial', { mode: 'water', formula: 'H2', Pt: '101.3', 'Pt@u': 'kPa', t: '25', 't@u': 'C', V: '415', 'V@u': 'mL', pw: '' });
  const Pg = 101300 - 3169.0;
  ok(r.ok && near(res(r, '気体の分圧'), Pg) && near(res(r, '物質量'), Pg * 0.415 / (8.31e3 * 298)), '水上置換：P = 101300 − 3169 = 98131 Pa、n = 98131×0.415/(8.31e3×298) = 0.01645 mol');
  ok((r.result.find(x => x.label === '気体の分圧') || {}).sig === 3, '引き算の有効数字：101.3 kPa − 3.169 kPa は位で 3 桁');
  ok(stepAsk(r, 'Pg').alts.some(a => a.value === 101300) && Core.checkAnswer('101300', stepAsk(r, 'Pg')).causes?.[0].includes('水蒸気圧'), '水蒸気圧を引き忘れた値を見分ける');
  r = run('partial', { mode: 'water', formula: 'O2', Pt: '101.3', 'Pt@u': 'kPa', t: '25', 't@u': 'C', V: '415', 'V@u': 'mL', pw: '3.2', 'pw@u': 'kPa' });
  ok(r.ok && near(res(r, '気体の分圧'), 98100), '問題文の水蒸気圧（3.2 kPa）を優先：98100 Pa');
  ok(!run('partial', { mode: 'water', Pt: '50', 'Pt@u': 'kPa', t: '100', 't@u': 'C', V: '100', 'V@u': 'mL', pw: '' }).ok, '水蒸気圧 ≥ 大気圧（沸騰）は計算しない');
  ok(!run('partial', { mode: 'water', Pt: '101.3', 'Pt@u': 'kPa', t: '120', 't@u': 'C', V: '100', 'V@u': 'mL', pw: '' }).ok, '表の範囲外の水温で水蒸気圧がないときは計算しない');
  ok(run('partial', { mode: 'water', formula: 'NH3', Pt: '101.3', 'Pt@u': 'kPa', t: '25', 't@u': 'C', V: '100', 'V@u': 'mL', pw: '' }).warnings.some(w => /溶ける/.test(w)), '水に溶ける気体の水上置換に注意');
  r = run('partial', { mode: 'mix', fA: 'N2', nA: '0.40', 'nA@u': 'mol', fB: 'O2', nB: '0.10', 'nB@u': 'mol', know: 'Pt', Pt: '1.0×10^5', 'Pt@u': 'Pa' });
  ok(r.ok && near(res(r, 'N2 の分圧'), 1.0e5 * 0.40 / 0.50), '分圧 = 全圧×モル分率：1.0e5×0.40/0.50 = 8.0e4 Pa');
  r = run('partial', { mode: 'mix', fA: 'N2', nA: '5.6', 'nA@u': 'g', fB: 'O2', nB: '3.2', 'nB@u': 'g', know: 'VT', V: '10', 'V@u': 'L', t: '27', 't@u': 'C' });
  ok(r.ok && near(res(r, '全圧'), 0.30 * 8.31e3 * 300 / 10) && near(res(r, 'N2 の分圧'), 0.20 * 8.31e3 * 300 / 10), '質量から：N2 0.20 mol・O2 0.10 mol、P全 = 0.30×8.31e3×300/10 = 74790 Pa');
  ok(stepAsk(r, 'P1').alts.some(a => /質量/.test(a.why)), '質量の割合で分けた誤りを見分ける');
  r = run('partial', { mode: 'back', Pi: '2.0×10^4', 'Pi@u': 'Pa', V: '10', 'V@u': 'L', t: '300', 't@u': 'K', Pt: '1.0×10^5', 'Pt@u': 'Pa' });
  ok(r.ok && near(res(r, '成分の物質量'), 2.0e4 * 10 / (8.31e3 * 300)) && near(res(r, 'モル分率'), 0.20), '分圧からの逆算：n = 2.0e4×10/(8.31e3×300) = 0.0802 mol、x = 0.20');
  ok(!run('partial', { mode: 'back', Pi: '2.0×10^5', 'Pi@u': 'Pa', V: '10', 'V@u': 'L', t: '300', 't@u': 'K', Pt: '1.0×10^5', 'Pt@u': 'Pa' }).ok, '分圧 > 全圧は拒否');
  // ---- 気体の反応と体積
  r = run('gasvol', { ...toolById.get('gasvol').defaults });
  ok(r.ok && near(res(r, 'O2（残る）'), 20 - 30 / 2), 'H2 30 mL + O2 20 mL：O2 が 20 − 30/2 = 5 mL 残る');
  ok(near(res(r, '反応後の気体の合計'), 5), '水は液体なので反応後の気体は 5 mL');
  const lim = stepAsk(r, 'lim');
  ok(lim.kind === 'choice' && /H2/.test(lim.options[lim.value]), '限定反応物を選ぶ段（H2）');
  ok(stepAsk(r, 'Vafter').alts.some(a => near(a.value, 5 + 30) && /液体の水/.test(a.why)), '液体の水を気体に数えた値（35 mL）を見分ける');
  r = run('gasvol', { eq: 'CH4 + 2O2 -> CO2 + 2H2O', water: 'l', cond: 'same', v0: '10', 'v0@u': 'mL', v1: '30', 'v1@u': 'mL' });
  ok(r.ok && near(res(r, '反応後の気体の合計'), 10 + 10), 'CH4 10 + O2 30：O2 残り 10、CO2 10、合計 20 mL');
  r = run('gasvol', { eq: 'CH4 + 2O2 -> CO2 + 2H2O', water: 'g', cond: 'change', v0: '10', 'v0@u': 'mL', v1: '30', 'v1@u': 'mL', T1: '27', 'T1@u': 'C', P1: '1.0×10^5', 'P1@u': 'Pa', T2: '127', 'T2@u': 'C', P2: '1.0×10^5', 'P2@u': 'Pa' });
  ok(r.ok && near(res(r, '反応後の気体の合計'), 40) && near(res(r, '反応後の条件'), 40 * 400 / 300), '水が気体：合計 40 mL、127 ℃ で 40×400/300 = 53.3 mL');
  r = run('gasvol', { eq: '2CO + O2 -> 2CO2', cond: 'same', v0: '20', 'v0@u': 'mL', v1: '20', 'v1@u': 'mL' });
  ok(r.ok && near(res(r, '反応後の気体の合計'), 10 + 20), '2CO + O2：CO 20 + O2 20 → O2 10 + CO2 20 = 30 mL');
  ok(!run('gasvol', { eq: '2CO + O2 -> 2CO2', cond: 'same' }).ok, '体積が 1 つもないときは計算しない');
  // ---- 熱量
  r = run('heat', { mode: 'q', cmode: 'c', m: '100', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', t1: '20.0', 't1@u': 'C', t2: '30.0', 't2@u': 'C' });
  ok(r.ok && near(res(r, '熱量'), 100 * 4.2 * 10.0), 'Q = mcΔT = 100×4.2×10.0 = 4200 J');
  r = run('heat', { mode: 'q', cmode: 'C', C: '500', 'C@u': 'J/K', t1: '25.0', 't1@u': 'C', t2: '20.0', 't2@u': 'C' });
  ok(r.ok && near(res(r, '熱量'), -2500), '熱容量：Q = CΔT = 500×(−5.0) = −2500 J（放出）');
  r = run('heat', { mode: 'q', cmode: 'Cm', n: '2.0', 'n@u': 'mol', Cm: '75', 'Cm@u': 'J/(mol·K)', t1: '20', 't1@u': 'C', t2: '30', 't2@u': 'C' });
  ok(r.ok && near(res(r, '熱量'), 2.0 * 75 * 10), 'モル比熱：Q = nCmΔT = 2.0×75×10 = 1500 J');
  r = run('heat', { mode: 'dT', cmode: 'c', m: '100', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', Q: '4.2', 'Q@u': 'kJ', t1: '20.0', 't1@u': 'C' });
  ok(r.ok && near(res(r, 'あとの温度'), 273 + 30.0), 'Q = 4.2 kJ を 100 g の水へ：ΔT = 4200/420 = 10 K → 30.0 ℃');
  r = run('heat', { mode: 'mix', m1: '50', 'm1@u': 'g', c1: '4.2', 'c1@u': 'J/(g·K)', t1: '90.0', 't1@u': 'C', m2: '150', 'm2@u': 'g', c2: '4.2', 'c2@u': 'J/(g·K)', t2: '10.0', 't2@u': 'C' });
  ok(r.ok && near(res(r, '混ぜた後'), (50 * 90 + 150 * 10) / 200), '熱の収支：(50×90 + 150×10)/200 = 30.0 ℃');
  r = run('heat', { ...toolById.get('heat').defaults });
  ok(r.ok && near(res(r, '反応エンタルピー'), -(50 * 4.2 * 6.6) / 1000 / (2.0 / 40.0)), '溶解エンタルピー：−(50×4.2×6.6)/1000/(2.0/40.0) = −27.7 kJ/mol');
  ok((r.result.find(x => x.label === '反応エンタルピー') || {}).sig === 2, '温度差 6.6 K（2 桁）で答えは 2 桁');
  ok(Core.checkAnswer('27.7', stepAsk(r, 'dH')).hint.includes('符号'), '符号が逆の答えに「符号」のヒント');
  r = run('heat', { mode: 'rxn', m: '100', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', t1: '20.0', 't1@u': 'C', t2: '26.7', 't2@u': 'C', formula: '', n: '0.050', 'n@u': 'mol' });
  ok(r.ok && near(res(r, '反応エンタルピー'), -100 * 4.2 * 6.7 / 1000 / 0.050), '中和エンタルピー：−100×4.2×6.7/1000/0.050 = −56 kJ/mol（THE-THC-005）');
  ok(run('heat', { mode: 'q', cmode: 'c', m: '100', 'm@u': 'g', c: '4200', 'c@u': 'J/(g·K)', t1: '20', 't1@u': 'C', t2: '30', 't2@u': 'C' }).warnings.some(w => /比熱/.test(w)), 'ありえない比熱（4200 J/(g·K)）に注意');
  ok(!run('heat', { mode: 'q', cmode: 'c', m: '100', 'm@u': 'g', c: '-4.2', 'c@u': 'J/(g·K)', t1: '20', 't1@u': 'C', t2: '30', 't2@u': 'C' }).ok, '負の比熱は拒否');
  ok(!run('heat', { mode: 'dT', cmode: 'c', m: '1.0', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', Q: '-5', 'Q@u': 'kJ', t1: '20', 't1@u': 'C' }).ok, '0 K 以下になる熱量は拒否');
  // ---- 反応エンタルピーと反応量
  const CH4 = 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)';
  r = run('rxnheat', { eq: CH4, dH: '-891', 'dH@u': 'kJ', trans: 'reverse', k: '1', amt: '' });
  ok(r.ok && near(res(r, '式の ΔH'), 891), '逆向き：ΔH の符号が変わる（+891 kJ）');
  r = run('rxnheat', { eq: CH4, dH: '-891', 'dH@u': 'kJ', trans: 'both', k: '1/2', amt: '' });
  ok(r.ok && near(res(r, '式の ΔH'), 891 / 2), '逆向き・1/2 倍：+445.5 kJ');
  ok(stepAsk(r, 'dH2').alts.some(a => near(a.value, -891 / 2)), '符号を変え忘れた値を見分ける');
  r = run('rxnheat', { eq: CH4, dH: '-891', 'dH@u': 'kJ', trans: 'none', k: '1', sp: '0', amt: '4.0', 'amt@u': 'g' });
  ok(r.ok && near(stepAsk(r, 'q').value, -891 * 4.0 / 16.0), 'CH4 4.0 g（0.25 mol）：−891×0.25 = −223 kJ');
  r = run('rxnheat', { eq: 'C(黒鉛) + O2(g) -> CO2(g)', dH: '-394', 'dH@u': 'kJ/mol', trans: 'none', k: '1', sp: '0', amt: '6.0', 'amt@u': 'g' });
  ok(r.ok && near(stepAsk(r, 'q').value, -394 * 0.50), '黒鉛 6.0 g：−394×0.50 = −197 kJ（THE-THC-001。C(黒鉛) を読める）');
  r = run('rxnheat', { eq: '2H2(g) + O2(g) -> 2H2O(l)', dH: '-572', 'dH@u': 'kJ', trans: 'none', k: '1', sp: '0', amt: '11.2', 'amt@u': 'L' });
  ok(r.ok && near(stepAsk(r, 'q').value, -572 * 0.50 / 2), 'H2 11.2 L（0.50 mol、係数 2）：−572×0.50/2 = −143 kJ');
  ok(stepAsk(r, 'q').alts.some(a => near(a.value, -572 * 0.50) && /係数/.test(a.why)), '係数で割り忘れた値を見分ける');
  ok(!run('rxnheat', { eq: CH4, dH: '-891', 'dH@u': 'kJ', trans: 'scale', k: '-2' }).ok && !run('rxnheat', { eq: CH4, dH: '-891', 'dH@u': 'kJ', trans: 'scale', k: 'abc' }).ok, '倍数 k が負・数でないときは拒否');
  ok(!run('rxnheat', { eq: 'CH4(g) + O2(g) -> CO2(g) + H2O(l)', dH: '-891', 'dH@u': 'kJ', trans: 'none' }).ok, 'つり合っていない熱化学反応式は拒否');
  // ---- ヘスの法則
  r = run('hess', { ...toolById.get('hess').defaults });
  ok(r.ok && near(res(r, 'ΔH'), -394 - (-283)), 'CO の生成：−394 − (−283) = −111 kJ（THE-THC-002）');
  ok(stepAsk(r, 'c1').options[stepAsk(r, 'c1').value] === 'そのまま' && /逆向き/.test(stepAsk(r, 'c2').options[stepAsk(r, 'c2').value]), '式 1 はそのまま、式 2 は逆向き');
  r = run('hess', { mode: 'eqs', target: 'C(s) + 2H2(g) -> CH4(g)', e1: 'C(s) + O2(g) -> CO2(g)', h1: '-394', e2: 'H2(g) + 1/2O2(g) -> H2O(l)', h2: '-286', e3: 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', h3: '-891', e4: '', h4: '' });
  ok(r.ok && near(res(r, 'ΔH'), -394 + 2 * -286 - -891), 'CH4 の生成：−394 + 2×(−286) + 891 = −75 kJ');
  r = run('hess', { mode: 'eqs', target: '2C(s) + 3H2(g) -> C2H6(g)', e1: 'C(s) + O2(g) -> CO2(g)', h1: '-394', e2: 'H2(g) + 1/2O2(g) -> H2O(l)', h2: '-286', e3: 'C2H6(g) + 7/2O2(g) -> 2CO2(g) + 3H2O(l)', h3: '-1561', e4: '', h4: '' });
  ok(r.ok && near(res(r, 'ΔH'), 2 * -394 + 3 * -286 + 1561), 'C2H6 の生成：2×(−394) + 3×(−286) + 1561 = −85 kJ');
  r = run('hess', { mode: 'eqs', target: 'C2H4(g) + H2(g) -> C2H6(g)', e1: 'C2H4(g) + 3O2(g) -> 2CO2(g) + 2H2O(l)', h1: '-1411', e2: 'H2(g) + 1/2O2(g) -> H2O(l)', h2: '-286', e3: 'C2H6(g) + 7/2O2(g) -> 2CO2(g) + 3H2O(l)', h3: '-1561', e4: '', h4: '' });
  ok(r.ok && near(res(r, 'ΔH'), -1411 - 286 + 1561), '水素付加：−1411 − 286 + 1561 = −136 kJ');
  ok(!run('hess', { mode: 'eqs', target: 'H2(g) + 1/2O2(g) -> H2O(g)', e1: 'H2(g) + 1/2O2(g) -> H2O(l)', h1: '-286', e2: '', h2: '' }).ok, '状態（H2O(g) と H2O(l)）が合わない組み合わせは拒否');
  r = run('hess', { mode: 'formation', target: CH4, ov: 'CH4(g)=-75, CO2(g)=-394, H2O(l)=-286' });
  ok(r.ok && near(res(r, 'ΔH'), -394 + 2 * -286 - -75), '生成エンタルピーから：(−394 + 2×(−286)) − (−75) = −891 kJ（THE-THC-004）');
  ok(stepAsk(r, 'dH').alts.some(a => near(a.value, 891) && /反応物 − 生成物/.test(a.why)), '引く順を逆にした値を見分ける');
  r = run('hess', { mode: 'formation', target: CH4, ov: '' });
  ok(r.ok && near(res(r, 'ΔH'), -393.51 + 2 * -285.83 + 74.6), '表の生成エンタルピー（OpenStax）：−393.51 + 2×(−285.83) + 74.6 = −890.57 kJ');
  ok(!run('hess', { mode: 'formation', target: 'XeF2(g) -> Xe(g) + F2(g)', ov: '' }).ok, '表にない物質は指定を求める');
  // ---- 結合エネルギー
  r = run('bond', { eq: 'H2(g) + Cl2(g) -> 2HCl(g)', ov: 'H-H=436, Cl-Cl=243, H-Cl=432' });
  ok(r.ok && near(res(r, 'ΔH'), 436 + 243 - 2 * 432), '結合エネルギー：436 + 243 − 2×432 = −185 kJ（THE-THC-003）');
  r = run('bond', { eq: 'N2(g) + 3H2(g) -> 2NH3(g)', ov: 'N#N=945, H-H=436, N-H=391' });
  ok(r.ok && near(res(r, 'ΔH'), 945 + 3 * 436 - 6 * 391), 'NH3：945 + 3×436 − 6×391 = −93 kJ（N–H は 1 分子に 3 本）');
  ok(stepAsk(r, 'sf').alts.some(a => near(a.value, 391)), '結合の数をかけ忘れた値を見分ける');
  r = run('bond', { eq: 'N2(g) + 3H2(g) -> 2NH3(g)', ov: '' });
  ok(r.ok && near(res(r, 'ΔH'), 946 + 3 * 436 - 6 * 390), '表の値（OpenStax 表 7.2）：946 + 3×436 − 6×390 = −86 kJ');
  r = run('bond', { eq: 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(g)', ov: 'C-H=416, O=O=498, C=O(CO2)=804, O-H=463' });
  ok(r.ok && near(res(r, 'ΔH'), 4 * 416 + 2 * 498 - (2 * 804 + 4 * 463)), 'メタンの燃焼：4×416 + 2×498 − (2×804 + 4×463) = −800 kJ');
  ok(run('bond', { eq: 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', ov: '' }).warnings.some(w => /気体/.test(w)), '液体を含む反応には注意（結合エネルギーは気体の値）');
  ok(!run('bond', { eq: 'H2(g) + Cl2(g) -> 2HCl(g)', ov: 'H-H=-436' }).ok, '負の結合エネルギーは拒否');
  // ---- 異常値（共通）
  ok(!run('idealgas', { unk: 'V', sys: 'PaL', P: '1.0×10^5', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '-300', 'T@u': 'C' }).ok, '0 K より低い温度は拒否');
  ok(!run('idealgas', { unk: 'V', sys: 'PaL', P: '0', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '300', 'T@u': 'K' }).ok && !run('idealgas', { unk: 'V', sys: 'PaL', P: '-1', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '300', 'T@u': 'K' }).ok, '圧力 0・負は拒否');
  ok(!run('idealgas', { unk: 'V', sys: 'PaL', P: '', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '300', 'T@u': 'K' }).ok && !run('idealgas', { unk: 'V', sys: 'PaL', P: 'abc', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '300', 'T@u': 'K' }).ok, '空欄・数でない入力は拒否');
  ok(!run('gaslaw', { law: 'boyle', unk: 'V', P1: '1.0', 'P1@u': 'mol', V1: '2.0', 'V1@u': 'L', P2: '2.0', 'P2@u': 'Pa' }).ok, '量に合わない単位は拒否');
  ok(run('idealgas', { unk: 'V', sys: 'PaL', P: '5.0×10^7', 'P@u': 'Pa', nmode: 'mol', n: '1.0', 'n@u': 'mol', T: '300', 'T@u': 'K' }).warnings.some(w => /ずれ/.test(w)), '高圧では理想気体からのずれに注意（拒否はしない）');
  ok(run('idealgas', { unk: 'V', sys: 'PaL', P: '100000', 'P@u': 'Pa', nmode: 'mol', n: '0.50000000', 'n@u': 'mol', T: '300.00000', 'T@u': 'K' }).warnings.some(w => /100000|あいまい|桁/.test(w)), 'あいまいな有効数字（100000）が桁数を決めるときは注意');
  ok(run('idealgas', { unk: 'V', sys: 'PaL', P: '1.0×10^5', 'P@u': 'Pa', nmode: 'mol', n: '0.50', 'n@u': 'mol', T: '1.0×10^9', 'T@u': 'K' }).ok, '極端な値でも計算は止まらない');
  // ---- 有効数字：℃ → K は足し算
  const T27 = Core.readQty('27', 'C', { label: 't', dim: 'temp' }), T250 = Core.readQty('25.0', 'C', { label: 't', dim: 'temp' });
  ok(T27.value === 300 && T27.sig === 3 && T27.rawSig === 2 && T250.sig === 3, '27 ℃ → 300 K（3 桁）、25.0 ℃ → 298 K（273 の位で 3 桁）');
  ok(Core.sigAfterAdd(101300 - 3169, [2, 1]) === 3 && Core.sigAfterAdd(6.6, [-1, -1]) === 2, '足し算・引き算は位で決まる');
  // ---- 問題文からの取り出し（解答・解説は読まない）
  const X = await import('../js/calc/extract.js');
  const B = (f) => JSON.parse(fs.readFileSync(path.join(root, `data/f-${f}.json`), 'utf8'));
  const g8 = B('THE-08'), t10 = B('THE-10');
  let e = X.extractProblem(g8['THE-GAS-001'].q);
  ok(e.quantities.map(q => `${q.value} ${q.unit}`).join(',') === '1.0×10^5 Pa,2.0 L,4.0×10^5 Pa' && e.conditions.includes('温度一定'), 'THE-GAS-001：1.0×10⁵ Pa・2.0 L・4.0×10⁵ Pa、温度一定');
  e = X.extractProblem(g8['THE-GAS-002'].q);
  ok(e.quantities.map(q => `${q.value} ${q.unit}`).join(',') === '27 C,3.0 L,127 C', 'THE-GAS-002：27 ℃・3.0 L・127 ℃');
  e = X.extractProblem(t10['THE-THC-002'].q);
  ok(e.equations.length === 3 && e.equations[1].eq === 'C(黒鉛) + O2 -> CO2' && e.quantities.map(q => q.value).join(',') === '-394,-283', 'THE-THC-002：&gt; を戻した反応式 3 つと ΔH');
  e = X.extractProblem(t10['THE-THC-003'].q);
  ok(e.bonds === 'H-H=436, Cl-Cl=243, H-Cl=432', 'THE-THC-003：結合エネルギーの並び');
  ok(run('bond', { eq: X.extractProblem(t10['THE-THC-003'].q).equations[0].eq, ov: e.bonds }).ok, '取り出した値でそのまま計算できる');
  const ansLeak = Object.entries({ ...g8, ...t10 }).filter(([k]) => k !== '_meta').filter(([, p]) => { const a = X.extractProblem(p.q).quantities.map(q => q.value); const ansNum = (String(p.a).match(/-?\d+(?:\.\d+)?/) || [])[0]; return ansNum && !String(p.q).includes(ansNum) && a.includes(ansNum); });
  ok(ansLeak.length === 0, `問題文にない解答の数値を取り出さない（${ansLeak.map(x => x[0]).join(',')}）`);
  ok(X.fitsInput({ unit: 'kPa' }, { type: 'qty', units: ['Pa', 'kPa'] }) && !X.fitsInput({ unit: 'g' }, { type: 'qty', units: ['Pa'] }) && X.fitsInput({ unit: 'kJ' }, { type: 'number', unit: 'kJ' }), '入れられる入力欄の判定');
  ok(X.extractProblem('').quantities.length === 0 && X.extractProblem(null).equations.length === 0, '空の問題文');
  // ---- 問題 → ツールの選択
  const data = JSON.parse(fs.readFileSync(path.join(root, 'data/calc.json'), 'utf8'));
  const R2 = await import('../js/calc/registry.js');
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).problems;
  const ent = (id) => idx.find(x => x.id === id);
  const pick = (id) => { const t = R2.themesForEntry(ent(id), data.themes)[0]; return t ? `${t.id}/${R2.toolForEntry(ent(id), t)}` : null; };
  ok(pick('THE-GAS-001') === 'gas-state/gaslaw' && pick('THE-THC-002') === 'thermo-eq/hess' && pick('THE-THC-003') === 'bond/bond', '問題から、テーマとツールを選ぶ（ボイル → 気体の法則、ヘス → ヘスの法則）');
  ok(Object.values(R2.MODULE_VERSIONS()).every(v => v === '0.9.0'), '計算エンジンのすべてのファイルが同じ版');
  // ---- 新しいテーマ（気体・熱化学）
  for (const id of ['gas-state', 'gas-mix', 'gas-rxn', 'heat', 'thermo-eq', 'bond']) {
    const t = data.themes.find(x => x.id === id);
    ok(t && t.tools.every(x => toolById.has(x)) && t.levels.length === 6, `テーマ ${id}：ツールがある・難易度 6 段階`);
  }
  ok(data.domains.filter(d => ['E', 'F'].includes(d.id)).every(d => d.ready), '気体・熱化学の領域を公開');
  ok(data.themes.find(x => x.id === 'thermo-eq').basics.some(b => b.adv), '高校範囲外は「発展」と明示');
  // ---- 化学量論（Phase 2 の残り）：限定反応物の選択・誤りの原因
  r = run('stoich', { eq: '2H2 + O2 -> 2H2O', a0: '4.0', 'a0@u': 'g', a1: '16', 'a1@u': 'g', a2: '', 'a2@u': 'g', yield: '' });
  const l2 = stepAsk(r, 'lim');
  ok(l2 && /O2/.test(l2.options[l2.value]), 'H2 2.0 mol・O2 0.50 mol → O2 が限定反応物（2.0/2 > 0.50/1）');
  ok(/質量|物質量/.test(l2.whyWrong[0]), '限定反応物の取り違えに考えられる原因');
  ok(stepAsk(r, 'n0').alts.some(a => a.value === 4.0), '質量をそのまま物質量にした誤りを見分ける');
  ok(stepAsk(r, 'p2').alts.some(a => /逆/.test(a.why)), '係数の比を逆にした誤りを見分ける');
  for (const lv of [3, 4]) for (let k = 0; k < 8; k++) {
    const g = toolById.get('stoich').practice.gen(lv, Core.rng(k * 7 + lv));
    const rr = run('stoich', g.vals);
    ok(rr.ok && g.asks.every(key => stepAsk(rr, key)), `化学量論の練習 段階 ${lv}（${k}）：計算でき、問う段がそろう`);
  }
}

// ---------------------------------------------------------------- 10b. 電気分解・電池（v0.9.0）
{
  const { readHalf, HALF } = await import('../js/calc/electro.js');
  const X = await import('../js/calc/extract.js');
  const ask = (r, key) => (r.steps.find(st => st.ask && st.ask.key === key) || {}).ask;
  const D = toolById.get('faraday').defaults, S = toolById.get('series').defaults;
  const far = (o) => run('faraday', { ...D, ...o });
  // 用意した反応：電荷もつり合い、酸化・還元の向きが読める
  for (const h of HALF) { const r = readHalf(h.eq); ok(!r.error && r.z > 0 && r.ox === /\+ (\d*)e-$/.test(h.eq), `電極の反応「${h.title}」がつり合う`); }
  let r = far({});
  ok(r.ok && near(ask(r, 'Q').value, 1930) && near(ask(r, 'ne').value, 0.02) && near(ask(r, 'm').value, 0.635), '2.00 A・965 s → 1930 C・0.0200 mol・Cu 0.635 g');
  // 極の名前：同じ反応でも、電気分解と電池で変わる
  const pole = (o) => { const a = ask(far(o), 'pole'); return a.options[a.value]; };
  ok(pole({}) === '陰極' && pole({ dev: 'cell' }) === '正極', '還元：電気分解では陰極、電池では正極');
  ok(pole({ eq: '2Cl- -> Cl2 + 2e-' }) === '陽極' && pole({ dev: 'cell', eq: 'Zn -> Zn^2+ + 2e-' }) === '負極', '酸化：電気分解では陽極、電池では負極');
  // 鉛蓄電池：電子 2 mol で負極 +96 g・正極 +64 g
  r = far({ dev: 'cell', eq: 'Pb + SO4^2- -> PbSO4 + 2e-', src: 'ne', ne: '2.00' }); ok(near(res(r, '負極の質量変化'), 96), '鉛蓄電池の負極 +96 g');
  r = far({ dev: 'cell', eq: 'PbO2 + 4H+ + SO4^2- + 2e- -> PbSO4 + 2H2O', src: 'ne', ne: '2.00' }); ok(near(res(r, '正極の質量変化'), 64), '鉛蓄電池の正極 +64 g');
  r = far({ eq: 'Cu -> Cu^2+ + 2e-', sp: 'Cu' }); ok(near(res(r, '陽極の質量変化'), -0.635), '溶ける陽極は質量が減る');
  r = far({ eq: '2H2O -> O2 + 4H+ + 4e-', sp: 'O2' }); ok(near(ask(r, 'V').value, 0.112) && res(r, '陽極の質量変化') === undefined, '酸素 0.112 L。気体だけの極に質量変化は出さない');
  // 時間の書き方
  for (const [t, u] of [['1930', 's'], ['32分10秒', 's'], ['３２分１０秒', 's'], ['32 分 10 秒', 'min']]) ok(near(ask(far({ t, 't@u': u }), 'Q').value, 3860), `時間「${t}」= 1930 s`);
  ok(near(ask(far({ t: '2', 't@u': 'h' }), 'Q').value, 14400) && far({ t: '5', 't@u': 'min' }).result[0].sig === 3, '時間・分の換算。整数の時間は有効数字に数えない');
  ok(far({ t: '1.5', 't@u': 'h' }).result[0].sig === 2, '小数点のある時間は有効数字に数える');
  // 逆算：もとの条件に戻る
  for (const eff of ['', '80.0']) {
    const f = far({ eff }), m = String(ask(f, 'm').value);
    ok(near(ask(far({ dir: 'inv', a: m, t: '', eff }), 't').value, 965, 1e-9) && near(ask(far({ dir: 'inv', a: m, I: '', eff }), 'I').value, 2, 1e-9), `逆算で時間・電流に戻る（電流効率 ${eff || 100} %）`);
    ok(near(ask(far({ dir: 'inv', a: m, eff: '' }), 'eff').value, eff ? 80 : 100, 1e-9), '電流と時間の両方があれば電流効率');
  }
  ok(far({ dir: 'inv', a: '1.00' }).warnings.length === 1, '100 % をこえる電流効率は注意を出す');
  // 直列：等しいのは電子
  r = run('series', S); ok(near(ask(r, 'n1').value, 0.01) && near(ask(r, 'ne').value, 0.01) && near(ask(r, 'm2').value, 0.3175), '直列：Ag 1.08 g → Cu 0.3175 g');
  ok(ask(r, 'n2').alts.some(a => /電子の物質量/.test(a.why)), '直列：物質の物質量を等しいとした誤りを見分ける');
  // 拒否する入力
  for (const [o, why] of [[{ eq: 'Cu^2+ -> Cu' }, '電子がない'], [{ eq: 'Cu^2+ + e- -> Cu' }, 'つり合わない'], [{ eq: 'Cu + 2e- -> Cu + 2e-' }, '電子が両辺'], [{ eq: '' }, '式がない'], [{ I: '0' }, '電流 0'], [{ I: '-1.0' }, '負の電流'], [{ t: '0秒' }, '時間 0'], [{ t: 'abc' }, '読めない時間'], [{ eff: '120' }, '電流効率 120 %'], [{ eff: '0' }, '電流効率 0'],
    [{ dir: 'inv', a: '', t: '' }, '量がない'], [{ dir: 'inv', a: '1.0', 'a@u': 'L' }, '金属の体積'], [{ I: '1.0', 'I@u': 'g' }, '違う種類の単位']]) ok(!far(o).ok, `計算しない：${why}`);
  ok(far({ eq: 'Cu^2+ + e- -> Cu' }).fix === 'Cu^2+ + 2e- -> Cu', '電子の係数を直した式を示す');
  // 式を変えたら、前の式にない物質の選択は選び直す
  const vv = { ...D, eq: '2H2O -> O2 + 4H+ + 4e-' }; toolById.get('faraday').inputs(vv); ok(vv.sp === 'O2', '式を変えると、量を考える物質を選び直す');
  // 問題文から取り出す
  const f7 = JSON.parse(fs.readFileSync(path.join(root, 'data/f-THE-07.json'), 'utf8'));
  const ex = (id) => X.extractProblem(f7[id].q).quantities.map(q => `${q.value} ${q.unit}`);
  ok(ex('THE-ELC-004').join() === '2.00 A,965 s' && ex('THE-ELC-015').includes('32分10秒 s') && ex('THE-ELC-055').join() === '0.20 mA,200 h' && ex('THE-ELC-081').includes('2時間8分40秒 s'), `電流と時間を取り出す（${ex('THE-ELC-055')}／${ex('THE-ELC-081')}）`);
  ok(X.extractProblem('水を 5 分 30 秒加熱した').quantities.length === 0, '電流のない問題の時間は取り出さない');
  // 練習：すべての段階で計算でき、問う段がそろう
  for (const id of ['faraday', 'series']) for (const lv of toolById.get(id).practice.levels) for (let k = 1; k <= 25; k++) {
    const g = toolById.get(id).practice.gen(lv, Core.rng(k * 31 + lv)), rr = run(id, g.vals);
    ok(rr.ok && g.asks.every(key => ask(rr, key)) && !rr.warnings.length, `${id} の練習 段階 ${lv}（${k}）`);
  }
}

// ---------------------------------------------------------------- 11. v0.5.1：品質監査で見つけた誤りの回帰テストと、受け渡し・有効数字・単位
{
  const stepAsk = (r, key) => (r.steps.find(st => st.ask && st.ask.key === key) || {}).ask;
  // A. kJ/mol は「選んだ物質 1 mol あたり」（式 1 組あたりではない）
  let r = run('rxnheat', { eq: '2H2(g) + O2(g) -> 2H2O(l)', dH: '-286', 'dH@u': 'kJ/mol', trans: 'none', sp: '2', amt: '1.0', 'amt@u': 'mol' });
  ok(r.ok && near(stepAsk(r, 'q').value, -286), 'kJ/mol：H2O 1 mol あたり −286 → H2O 1.0 mol で −286 kJ（v0.5.0 は −143 と誤っていた）');
  r = run('rxnheat', { eq: '2H2(g) + O2(g) -> 2H2O(l)', dH: '-286', 'dH@u': 'kJ/mol', trans: 'none', sp: '2', amt: '' });
  ok(r.ok && near(res(r, '式の ΔH'), -572), 'kJ/mol から式 1 組あたりへ：−286×2 = −572 kJ');
  // B. ヘス：必要な倍数が用意した選択肢にないとき（3/2 倍）も正解の選択肢がある
  r = run('hess', { mode: 'eqs', target: '3/2H2(g) + 3/4O2(g) -> 3/2H2O(l)', e1: 'H2(g) + 1/2O2(g) -> H2O(l)', h1: '-286', e2: '', h2: '' });
  const c1 = stepAsk(r, 'c1');
  ok(r.ok && c1.value >= 0 && c1.options[c1.value].includes('3/2') && near(res(r, 'ΔH'), -286 * 1.5), 'ヘス：3/2 倍も選べる（−286×3/2 = −429 kJ）');
  // C. ヘスの判断過程 7 段
  r = run('hess', { ...toolById.get('hess').defaults });
  const notes = r.steps.map(st => st.note || '').join('|');
  ok(['①', '②', '③', '④', '⑤', '⑥', '⑦'].every(k => notes.includes(k)) && notes.includes('一致'), 'ヘス：目的の式 → 対応 → 向きと倍数 → 加算 → 整理 → ΔH → 照合の 7 段');
  ok(/CO\(g\) は目的の式の右辺に 1 mol、式 2 では左辺/.test(notes), '向きと倍数の根拠（その式にだけ出てくる物質の位置と量）を示す');
  // D. 気体の法則の名前（日本の高校ではゲイ＝リュサックの法則 = 気体反応の法則）
  ok(!toolById.get('gaslaw').inputs({ law: 'gaylussac' })[0].options.some(o => /ゲイ/.test(o[1])) && !/ゲイ/.test(run('gaslaw', { law: 'gaylussac', unk: 'P', P1: '1.0×10^5', 'P1@u': 'Pa', T1: '27', 'T1@u': 'C', T2: '87', 'T2@u': 'C' }).laws[0].name), '体積一定の変化にゲイ＝リュサックの名を付けない');
  // E. 同温・同圧で水を気体として数えるときの注意
  ok(run('gasvol', { eq: '2H2 + O2 -> 2H2O', water: 'g', cond: 'same', v0: '30', 'v0@u': 'mL', v1: '20', 'v1@u': 'mL' }).warnings.some(w => /100 ℃/.test(w)), '水を気体として数える条件の注意');
  // F. 温度変化 ΔT を直接（THE-THC-005 の「6.7 K 上がった」）
  r = run('heat', { mode: 'rxn', tmode: 'dT', m: '100', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', dT: '6.7', 'dT@u': 'dK', formula: '', n: '0.050', 'n@u': 'mol' });
  ok(r.ok && near(res(r, '反応エンタルピー'), -100 * 4.2 * 6.7 / 1000 / 0.050), 'ΔT = 6.7 K から中和エンタルピー −56 kJ/mol');
  r = run('heat', { mode: 'q', cmode: 'c', tmode: 'dT', m: '100', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', dT: '-5.0', 'dT@u': 'dK' });
  ok(r.ok && near(res(r, '熱量'), -2100), '負の ΔT（冷えた）：Q = 100×4.2×(−5.0) = −2100 J');
  ok(!run('heat', { mode: 'q', cmode: 'c', tmode: 'dT', m: '100', 'm@u': 'g', c: '4.2', 'c@u': 'J/(g·K)', dT: '0', 'dT@u': 'dK' }).ok, 'ΔT = 0 は計算しない');
  // ---- 単位と有効数字（⑤）
  const Q = (t, u, dim) => Core.readQty(t, u, { label: 'x', dim, positive: false });
  ok(Q('101.3', 'kPa', 'pressure').value === 101300 && near(Q('1.5', 'MPa', 'pressure').value, 1.5e6) && near(Q('760', 'mmHg', 'pressure').value, 1.013e5, 2e-3), 'kPa・MPa・mmHg → Pa');
  ok(Q('2.5', 'kJ', 'energy').value === 2500 && near(Q('250', 'mmol', 'amount').value, 0.25) && near(Q('500', 'mL', 'volume').value, 0.5), 'kJ → J、mmol → mol、mL → L');
  const dk = Q('6.7', 'dK', 'tempDiff'), ab = Q('6.7', 'C', 'temp');
  ok(dk.value === 6.7 && near(ab.value, 279.7), '温度差（6.7 K のまま）と温度（6.7 ℃ = 279.7 K）を区別する');
  ok(Q('25.0', 'C', 'temp').sig === 3 && Q('-23', 'C', 'temp').sig === 3, '℃ → K の桁：25.0 ℃ → 298 K、−23 ℃ → 250 K（273 の一の位で決まる）');
  ok(Core.parseNum('200').ambiguous && Core.parseNum('2.0×10^2').sig === 2 && !Core.parseNum('2.0×10^2').ambiguous, '整数末尾の 0 はあいまい・指数で書けば明確');
  r = run('idealgas', { unk: 'V', sys: 'PaL', P: '1.013×10^5', 'P@u': 'Pa', nmode: 'mol', n: '0.123', 'n@u': 'mol', T: '298.15', 'T@u': 'K' });
  ok(r.ok && Math.abs(res(r, '体積') - 0.123 * 8.31e3 * 298.15 / 1.013e5) < 1e-12, '途中で丸めない（結果は式どおりの値で、表示だけを丸める）');
  const R5 = await import('../js/calc/refdata.js');
  ok(R5.WATER_VP_CHECK.points.length === 23 && R5.WATER_VP_CHECK.points.every(([t, p]) => !R5.waterVaporPressure(t).exact && near(R5.waterVaporPressure(t).P, p * 1000, 5e-4)), '水蒸気圧の補間（ln P と 1/T）：出典の 1 ℃ ごとの値 23 点と 0.05 % 以内（v0.5.3。37 ℃ は 6.2795 kPa）');
  // ---- 問題との対応表（②）と共通の形（④）
  const data = JSON.parse(fs.readFileSync(path.join(root, 'data/calc.json'), 'utf8'));
  const R2 = await import('../js/calc/registry.js');
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).problems;
  const gt = idx.filter(e => ['THE-08', 'THE-10'].includes(e.f));
  const undecided = gt.filter(e => !(data.links[e.id] && ['full', 'partial', 'concept_only', 'unsupported'].includes(data.links[e.id].support)));
  ok(gt.length === 152 && undecided.length === 0, `気体・熱化学の 152 問すべてに、つなぐかつながないかの判断がある（未判断 ${undecided.map(e => e.id)}）`);
  ok(Object.values(data.links).every(x => x.support === 'unsupported' ? !x.tool : toolById.has(x.tool)), '対応表のツールが正しい（unsupported はツールなし）');
  const ent = (id) => idx.find(x => x.id === id);
  const l1 = R2.linkForEntry(ent('THE-THC-001'), data), l2 = R2.linkForEntry(ent('THE-GAS-007'), data), l3 = R2.linkForEntry(ent('THE-GAS-001'), data);
  ok(l1 && l1.tool === 'rxnheat' && l1.support === 'full' && l2 && l2.scope === 'concept' && l3.support === 'full' && R2.linkForEntry(ent('THE-GAS-012'), data) === null, '対応表：THE-THC-001 は full、THE-GAS-007 は概念の確認だけ（concept_only）、THE-GAS-012 は対応できない（unsupported）');
  const X = await import('../js/calc/extract.js');
  const t10 = JSON.parse(fs.readFileSync(path.join(root, 'data/f-THE-10.json'), 'utf8')), g8 = JSON.parse(fs.readFileSync(path.join(root, 'data/f-THE-08.json'), 'utf8'));
  const e5 = X.extractProblem(t10['THE-THC-005'].q).quantities.find(q => q.value === '6.7');
  ok(e5 && e5.unit === 'dK' && !X.fitsInput(e5, { type: 'qty', units: ['C', 'K'] }) && X.fitsInput(e5, { type: 'qty', units: ['dK'] }), '「6.7 K 上がった」は温度差：温度の欄には入らない');
  ok(X.extractProblem('約 $2.0\\,\\mathrm L$ の気体').quantities[0].conf === 'low' && X.extractProblem('$2.0\\,\\mathrm L$ の気体').quantities[0].conf === 'high' && X.extractProblem('27 ℃ で').quantities[0].conf === 'mid', '確信度：数式の中は high、地の文は mid、「約・倍・以上」があれば low');
  const rec = X.problemRecord(ent('THE-GAS-001'), g8['THE-GAS-001'].q, l3);
  ok(rec.id === 'THE-GAS-001' && rec.level === 0 && rec.given.length === 3 && rec.tool === 'gaslaw' && rec.target.conf === 'curated' && rec.conditions.includes('温度一定'), '共通の形：ID・難易度・与えられた量・求める量（対応表）・条件・ツール');
  const recG = X.problemRecord({ id: 'X', lv: 0 }, g8['THE-GAS-001'].q, null);
  ok(recG.target.unit === 'L' && recG.target.conf === 'low', '対応表にない問題では、求める量は問題文からの推測（確信度 low）');
  const rec1 = X.problemRecord(ent('THE-THC-001'), t10['THE-THC-001'].q, l1);
  ok(rec1.target.conf === 'curated' && rec1.scope === 'full', '対応表で決めた求める量は推測と区別する');
}

if (process.env.SEC10) console.log('sec10', pass - __p10);
console.log(`calc.test: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exit(fail ? 1 : 0);
