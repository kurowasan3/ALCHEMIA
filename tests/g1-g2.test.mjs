// G1（量の種類・水溶液の物質量）・G2（はじめ・反応・残り）・H1 の回帰・H2（希釈の適用範囲）：node tests/g1-g2.test.mjs
// 仕様は docs/spec-g1-g2.md。値は手計算で決めたもの（別の実装との照合は tests/calc-independent.test.mjs の soln・react）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Chem = await import('../js/calc/chem.js');
const { toolById } = await import('../js/calc/registry.js');
const { fitsInput } = await import('../js/calc/extract.js');
const S = await import('../js/calc/stoich.js');
const Z = JSON.parse(fs.readFileSync(path.join(root, 'data/zukan.json'), 'utf8'));
const ctx = { table: Chem.massTable(Z.elements.elements), sig: 'auto' };
const st = toolById.get('stoich'), mole = toolById.get('mole'), dil = toolById.get('dilute');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, r = 1e-9) => Number.isFinite(a) && Math.abs(a - b) <= r * Math.max(Math.abs(b), 1e-300);
const ask = (r, k) => { const s = r.steps.find(x => x.ask && x.ask.key === k); return s ? s.ask.value : NaN; };
const res = (r, l) => { const x = r.result.find(y => y.label.startsWith(l)); return x ? x.value : NaN; };
const NEUT = 'HCl + NaOH -> NaCl + H2O';

// ---- G1：量の種類
const ins = st.inputs({ eq: NEUT });
ok(ins.find(i => i.key === 'a0k').value === 'mass' && ins.find(i => i.key === 'a0').units.join() === 'g,mg,kg', 'G1：初期の種類は質量で、単位は g・mg・kg だけ');
const insS = st.inputs({ eq: NEUT, a0k: 'soln' });
ok(insS.some(i => i.key === 'a0c' && i.units.join() === 'mol/L,mmol/L') && insS.find(i => i.key === 'a0').units.join() === 'mL,L', 'G1：水溶液は濃度（mol/L・mmol/L）と体積（mL・L）の 2 つの欄');
ok(st.inputs({ eq: NEUT, a0k: 'gas' }).find(i => i.key === 'a0').units.join() === 'L,mL', 'G1：気体の体積は別の種類（L・mL）');
ok(insS.find(i => i.key === 'a0k').clears.join() === 'a0,a0c', 'G1：種類を切りかえると前の値を消す');
// 問題文のチップ：選んでいる種類の欄にしか入らない
const chipML = { unit: 'mL', value: '10.0' }, chipC = { unit: 'mol/L', value: '0.10' };
ok(!ins.filter(i => i.key.startsWith('a')).some(i => fitsInput(chipML, i)), 'G1：質量のままでは mL のチップはどの物質の欄にも入らない（H1 の入口を閉じる）');
ok(fitsInput(chipML, insS.find(i => i.key === 'a0')) && fitsInput(chipC, insS.find(i => i.key === 'a0c')) && !fitsInput(chipC, insS.find(i => i.key === 'a0')), 'G1：水溶液を選ぶと、mL は体積の欄に、mol/L は濃度の欄にだけ入る');
// 互換：種類がない入力は単位から推定
ok(S.speciesKind({ 'a0@u': 'g' }, 0) === 'mass' && S.speciesKind({ 'a0@u': 'mmol' }, 0) === 'amount' && S.speciesKind({ 'a0@u': 'mL' }, 0) === 'gas' && S.speciesKind({}, 0) === 'mass' && S.speciesKind({ a0k: 'soln', 'a0@u': 'g' }, 0) === 'soln', 'G1：種類がない保存データは単位から推定（g → 質量、mmol → 物質量、mL → 気体）');

// ---- G1：水溶液の物質量と単位・有効数字
const r1 = st.compute({ eq: NEUT, a0k: 'soln', a0c: '0.10', 'a0c@u': 'mol/L', a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(r1.ok && near(ask(r1, 'n0'), 1.0e-3), 'H1 回帰：塩酸 0.10 mol/L × 10.0 mL（水溶液）は 1.0 mmol。気体として 0.446 mmol にしない');
ok(r1.ok && r1.result.filter(x => x.sig !== undefined).every(x => x.sig === 2) && r1.result.some(x => x.sig === 2), 'G1：有効数字は濃度（2 桁）と体積（3 桁）の小さい方');
ok(r1.ok && !r1.warnings.some(w => /22\.4/.test(w)), 'G1：水溶液を選べば気体の警告は出ない');
const r2 = st.compute({ eq: NEUT, a0k: 'soln', a0c: '100', 'a0c@u': 'mmol/L', a0: '0.0250', 'a0@u': 'L' }, ctx);
ok(r2.ok && near(ask(r2, 'n0'), 2.5e-3), 'G1：mmol/L × L も mol に直してかける（100 mmol/L × 0.0250 L = 2.50 mmol）');
const n0s = r1.steps.find(x => x.ask && x.ask.key === 'n0');
ok(n0s && n0s.ask.alts.some(a => near(a.value, 1.0)) && n0s.ask.alts.some(a => near(a.value, 1.0e-3 / 22.4)), 'G1：考えられる誤り（mL のままかける・22.4 で割る）を答え合わせで見分ける');
ok(!st.compute({ eq: NEUT, a0k: 'soln', a0c: '0.10', 'a0c@u': 'mol/L' }, ctx).ok, 'G1：濃度だけ（体積なし）はエラー（未知の体積を求めるのは T1）');
ok(!st.compute({ eq: NEUT, a0k: 'soln', a0: '10.0', 'a0@u': 'mL' }, ctx).ok, 'G1：体積だけ（濃度なし）はエラー');
ok(!st.compute({ eq: NEUT, a0k: 'mass', a0: '10.0', 'a0@u': 'mL' }, ctx).ok, 'G1：種類と単位が食い違う入力（質量で mL）はエラー');
const amb = st.compute({ eq: NEUT, a0k: 'soln', a0c: '0.1000', 'a0c@u': 'mol/L', a0: '200', 'a0@u': 'mL' }, ctx);
ok(amb.ok && amb.warnings.some(w => /200/.test(w) && /あいまい/.test(w)), 'G1：桁数のあいまいな体積（200 mL）への注意');
// mole ツール
const m1 = mole.compute({ formula: 'NaCl', kind: 'soln', c: '0.200', 'c@u': 'mol/L', q: '500.', 'q@u': 'mL' }, ctx);
ok(m1.ok && near(res(m1, '物質量'), 0.1) && near(res(m1, '質量'), 5.85) && !m1.result.some(x => x.label.startsWith('体積')), 'G1（mole）：NaCl 0.200 mol/L × 500 mL = 0.100 mol = 5.85 g。気体でないので体積は出さない');

// ---- H1：種類を指定しない古い入力
const old = st.compute({ eq: NEUT, a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(old.ok && near(ask(old, 'n0'), 0.0100 / 22.4) && old.warnings.some(w => /塩酸/.test(w) && /水溶液/.test(w)), 'H1：古い入力（HCl 10.0 mL）は v0.5.3 と同じく気体として計算し、塩酸なら水溶液を選ぶよう警告する');
const old2 = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(old2.ok && old2.warnings.some(w => /気体ではない/.test(w) && /水溶液/.test(w)), 'H1：気体でない溶質の体積にも、水溶液を選ぶよう示す');
const nh3 = st.compute({ eq: 'NH3 + HCl -> NH4Cl', a0: '224', 'a0@u': 'mL' }, ctx);
ok(nh3.ok && nh3.warnings.some(w => /アンモニア水/.test(w)), 'H1：NH₃ の体積にも水溶液の可能性を示す');
const o2 = st.compute({ eq: '2H2 + O2 -> 2H2O', a1: '22.4', 'a1@u': 'L' }, ctx);
ok(o2.ok && !o2.warnings.some(w => /水溶液/.test(w)), 'H1：水溶液で出ない気体（O₂）には警告しない');

// ---- G2：はじめ・反応・残り
const g1 = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0: '1.00', 'a0@u': 'mmol' }, ctx);
ok(g1.ok && near(ask(g1, 'c1'), 2.0e-3) && near(res(g1, 'NaOH（反応する）'), 2.0e-3) && near(ask(g1, 'c0'), 1.0e-3), 'G2：H₂SO₄ 1.00 mmol だけ → 反応する NaOH 2.00 mmol（係数の比 1:2）');
ok(g1.ok && /十分にある/.test(g1.result.find(x => x.label.startsWith('NaOH（反応する）')).tex), 'G2：量を与えていない反応物は「十分にあるとして」反応する量だけ');
const g2 = st.compute({ eq: 'Na2CO3 + 2HCl -> 2NaCl + H2O + CO2', a0: '20.0', 'a0@u': 'mmol', a1k: 'soln', a1c: '0.300', 'a1c@u': 'mol/L', a1: '100', 'a1@u': 'mL' }, ctx);
ok(g2.ok && near(ask(g2, 'c0'), 0.015) && near(ask(g2, 'c1'), 0.030) && near(ask(g2, 'r0'), 0.005) && near(ask(g2, 'p4'), 0.015), 'G2：Na₂CO₃ 20.0 mmol と塩酸 0.300 mol/L × 100 mL：反応 15.0・30.0 mmol、残る Na₂CO₃ 5.0 mmol、CO₂ 15.0 mmol（ACB-028 実験 II）');
const t = g2.ok && g2.result.find(x => x.label.startsWith('Na2CO3（反応する）')).tex;
ok(t && /はじめ/.test(t) && /反応/.test(t) && /残り/.test(t), 'G2：量を与えた反応物は「はじめ − 反応 = 残り」を 1 行で示す');
ok(g2.ok && g2.result[0].label === '限定反応物' && res(g2, 'Na2CO3（残る）') > 0, 'G2：既存の結果（限定反応物・残る量）はそのまま');
const back = st.compute({ eq: 'Ba(OH)2 + H2SO4 -> BaSO4 + 2H2O', a2: '0.350', 'a2@u': 'g' }, ctx);
ok(back.ok && !back.steps.some(x => x.ask && /^c\d/.test(x.ask.key)) && Number.isFinite(ask(back, 'q0')), 'G2：逆算（生成物から）はこれまでどおり「必要な反応物」で示す');

// ---- H2：希釈の適用範囲
const dl = (v2) => dil.compute({ mode: 'dilute', c1: '1.0e-3', 'c1@u': 'mol/L', v1: '1.0', 'v1@u': 'mL', know: 'v2', v2, 'v2@u': 'mL' }, ctx);
ok(dl('100000').warnings.some(w => /pH/.test(w) && /水の電離/.test(w)), 'H2：1.0×10⁻⁸ mol/L まで薄めると、pH をこの濃度から求めないよう注意する');
ok(dl('1000').warnings.some(w => /pH/.test(w)), 'H2：境界 1.0×10⁻⁶ mol/L ちょうどでも注意する');
ok(!dl('900').warnings.some(w => /pH/.test(w)), 'H2：1.1×10⁻⁶ mol/L では注意しない');
ok(dl('100000').ok && !dl('100000').result.some(x => /pH/.test(x.label)), 'H2：希釈のツールは pH を出さない');
const mx = dil.compute({ mode: 'mix', c1: '1.0e-6', 'c1@u': 'mol/L', v1: '10', 'v1@u': 'mL', c2: '1.0e-7', 'c2@u': 'mol/L', v2: '10', 'v2@u': 'mL' }, ctx);
ok(mx.ok && mx.warnings.some(w => /pH/.test(w)), 'H2：混合でも薄い結果には注意する');

console.log(`g1-g2.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
