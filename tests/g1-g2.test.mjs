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
ok(S.speciesKind({ 'a0@u': 'g' }, 0) === 'mass' && S.speciesKind({ 'a0@u': 'mmol' }, 0) === 'amount' && S.speciesKind({ 'a0@u': 'mL' }, 0) === null && S.speciesKind({ 'a0@u': 'L' }, 0) === null && S.speciesKind({}, 0) === 'mass' && S.speciesKind({ a0k: 'soln', 'a0@u': 'g' }, 0) === 'soln', 'G1：種類がない入力は g → 質量、mmol → 物質量と推定し、体積（L・mL）は推定しない（未選択）');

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

// ---- H1：種類を指定しない古い入力（体積）は計算しない。気体か水溶液かを明示的に選ばせる
const old = st.compute({ eq: NEUT, a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(!old.ok && (old.errors || []).some(e => /気体の体積/.test(e) && /水溶液/.test(e)), 'H1：種類を指定しない HCl 10.0 mL は計算せず（結果を出さず）、気体か水溶液かを選ぶよう求める');
const oldIns = st.inputs({ eq: NEUT, a0: '10.0', 'a0@u': 'mL' });
ok(oldIns.find(i => i.key === 'a0k').value === null && oldIns.find(i => i.key === 'a0').units.join() === 'L,mL', 'H1：未選択のときは種類のボタンがどれも選ばれておらず、入れた体積は残る');
const gasHCl = st.compute({ eq: NEUT, a0k: 'gas', a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(gasHCl.ok && near(ask(gasHCl, 'n0'), 0.0100 / 22.4) && gasHCl.warnings.some(w => /塩酸/.test(w)), 'H1：気体を明示的に選べば気体として計算する（HCl には塩酸の可能性を一言示す）');
const old2 = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0k: 'gas', a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(old2.ok && old2.warnings.some(w => /気体ではない/.test(w) && /水溶液/.test(w)), 'H1：気体でない溶質を気体の体積で入れると警告（水溶液を選ぶよう示す）');
const o2 = st.compute({ eq: '2H2 + O2 -> 2H2O', a1k: 'gas', a1: '22.4', 'a1@u': 'L' }, ctx);
ok(o2.ok && !o2.warnings.some(w => /水溶液/.test(w)), 'H1：水溶液で出ない気体（O₂）には警告しない');
// 熱化学のツールも同じ穴を閉じる
const rh = toolById.get('rxnheat');
const thAq = rh.compute({ eq: 'HCl(aq) + NaOH(aq) -> NaCl(aq) + H2O(l)', dH: '-56', 'dH@u': 'kJ', trans: 'none', k: '1', sp: '0', amt: '0.0100', 'amt@u': 'L' }, ctx);
ok(!thAq.ok && (thAq.errors || []).some(e => /\(aq\)/.test(e)), 'H1（熱化学）：HCl(aq) の体積は気体として換算しない');
const thNo = rh.compute({ eq: 'NH3 + HCl -> NH4Cl', dH: '-176', 'dH@u': 'kJ', trans: 'none', k: '1', sp: '1', amt: '2.24', 'amt@u': 'L' }, ctx);
ok(!thNo.ok && (thNo.errors || []).some(e => /状態が書かれていない/.test(e)), 'H1（熱化学）：状態のない HCl の体積は、気体か水溶液か決められないので計算しない');
const thG = rh.compute({ eq: 'H2(g) + Cl2(g) -> 2HCl(g)', dH: '-185', 'dH@u': 'kJ', trans: 'none', k: '1', sp: '2', amt: '2.24', 'amt@u': 'L' }, ctx);
ok(thG.ok, 'H1（熱化学）：HCl(g) の体積は気体として計算する');

// ---- G2：必要量と実際の反応量を分ける
const g1 = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0: '1.00', 'a0@u': 'mmol' }, ctx);
ok(g1.ok && near(ask(g1, 'd1'), 2.0e-3) && near(res(g1, 'NaOH（必要量）'), 2.0e-3) && !g1.result.some(x => x.label.startsWith('NaOH（反応量）')) && Number.isNaN(ask(g1, 'c1')), 'G2：一方（H₂SO₄ 1.00 mmol）だけ → NaOH は「必要量」2.00 mmol（実際の反応量とは呼ばない）');
ok(g1.ok && /必要/.test(g1.result.find(x => x.label.startsWith('NaOH（必要量）')).tex) && near(ask(g1, 'c0'), 1.0e-3) && /すべて反応/.test(g1.result.find(x => x.label.startsWith('H2SO4（反応量）')).tex), 'G2：与えた H₂SO₄ は実際の反応量（相手は十分にあるとして、すべて反応）');
const half = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0: '1.00', 'a0@u': 'mmol', a1: '1.00', 'a1@u': 'mmol' }, ctx);
ok(half.ok && near(ask(half, 'c1'), 1.0e-3) && near(ask(half, 'c0'), 0.5e-3) && near(ask(half, 'r0'), 0.5e-3), 'G2：H₂SO₄ 1.00 mmol に NaOH 1.00 mmol → 実際に反応する NaOH は 1.00 mmol（2.00 ではない）、H₂SO₄ は 0.50 mmol 反応して 0.50 mmol 残る');
ok(half.ok && near(ask(half, 's1'), 1.0e-3) && near(res(half, 'NaOH（不足分）'), 1.0e-3) && near(res(half, 'H2SO4（過剰分）'), 0.5e-3), 'G2：一方が過剰 → 不足分（NaOH があと 1.00 mmol）と過剰分（H₂SO₄ 0.50 mmol）');
ok(half.ok && /不足/.test(half.result.find(x => x.label.startsWith('NaOH（反応量）')).tex) && /過剰/.test(half.result.find(x => x.label.startsWith('H2SO4（反応量）')).tex), 'G2：反応量の行に、不足（使い切る）・過剰（残る）を示す');
const just = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0: '1.00', 'a0@u': 'mmol', a1: '2.00', 'a1@u': 'mmol' }, ctx);
ok(just.ok && !just.result.some(x => /不足分|過剰分/.test(x.label)) && just.result.filter(x => /反応量/.test(x.label)).every(x => /過不足なし/.test(x.tex)), 'G2：ちょうど中和 → 過剰分・不足分は出さず「過不足なし」');
const g2 = st.compute({ eq: 'Na2CO3 + 2HCl -> 2NaCl + H2O + CO2', a0: '20.0', 'a0@u': 'mmol', a1k: 'soln', a1c: '0.300', 'a1c@u': 'mol/L', a1: '100', 'a1@u': 'mL' }, ctx);
ok(g2.ok && near(ask(g2, 'c0'), 0.015) && near(ask(g2, 'c1'), 0.030) && near(ask(g2, 'r0'), 0.005) && near(ask(g2, 'p4'), 0.015) && near(ask(g2, 's1'), 0.010), 'G2：Na₂CO₃ 20.0 mmol と塩酸 0.300 mol/L × 100 mL：反応 15.0・30.0 mmol、残る Na₂CO₃ 5.0 mmol、HCl の不足分 10.0 mmol、CO₂ 15.0 mmol（ACB-028 実験 II）');
ok(g2.ok && g2.result[0].label === '限定反応物' && res(g2, 'Na2CO3（残る）') > 0, 'G2：既存の結果（限定反応物・残る量）はそのまま');
const three = st.compute({ eq: '2Al + Fe2O3 -> Al2O3 + 2Fe', a0: '2.0', 'a0@u': 'mol' }, ctx);
ok(three.ok && near(ask(three, 'd1'), 1.0) && /すべて反応するのに必要/.test(three.result.find(x => x.label.startsWith('Fe2O3（必要量）')).tex), 'G2：必要量は「与えた反応物がすべて反応するのに必要な量」と説明する');
const back = st.compute({ eq: 'Ba(OH)2 + H2SO4 -> BaSO4 + 2H2O', a2: '0.350', 'a2@u': 'g' }, ctx);
ok(back.ok && !back.steps.some(x => x.ask && /^[cds]\d/.test(x.ask.key)) && Number.isFinite(ask(back, 'q0')), 'G2：逆算（生成物から）はこれまでどおり「必要な反応物」で示す');

// ---- H2：希釈の適用範囲
const dl = (v2) => dil.compute({ mode: 'dilute', c1: '1.0e-3', 'c1@u': 'mol/L', v1: '1.0', 'v1@u': 'mL', know: 'v2', v2, 'v2@u': 'mL' }, ctx);
ok(dl('100000').warnings.some(w => /pH/.test(w) && /水の電離/.test(w)), 'H2：1.0×10⁻⁸ mol/L まで薄めると、pH をこの濃度から求めないよう注意する');
ok(dl('1000').warnings.some(w => /pH/.test(w)), 'H2：境界 1.0×10⁻⁶ mol/L ちょうどでも注意する');
ok(dl('100000').warnings.some(w => /弱酸・弱塩基/.test(w) && /判定しません/.test(w)), 'H2：溶質の種類を知らないので弱酸・弱塩基は判定しないこと、弱酸ではもっと濃いところから水の電離が効くことを示す');
ok(dil.inputs({ mode: 'dilute' }).every(i => i.type !== 'formula') && /同じ溶質/.test(dil.inputs({ mode: 'mix' })[0].options.find(o => o[0] === 'mix')[1]), 'H2：希釈のツールは溶質の化学式を受け取らず、混合は同じ溶質どうしだけ（異なる酸・塩基の混合は扱わない）');
for (const mode of ['dilute', 'mix']) {
  const r = mode === 'dilute' ? dl('100000') : dil.compute({ mode: 'mix', c1: '1.0e-6', 'c1@u': 'mol/L', v1: '10', 'v1@u': 'mL', c2: '1.0e-7', 'c2@u': 'mol/L', v2: '10', 'v2@u': 'mL' }, ctx);
  ok(r.ok && !r.result.some(x => /pH|\[H/.test(x.label)) && !r.steps.some(x => x.ask && /pH|H⁺|\[H/.test(x.ask.label)), `H2：希釈のツールは pH・[H⁺] を結果にも問いにも出さない（${mode}）`);
}
ok(!dl('900').warnings.some(w => /pH/.test(w)), 'H2：1.1×10⁻⁶ mol/L では注意しない');
ok(dl('100000').ok && !dl('100000').result.some(x => /pH/.test(x.label)), 'H2：希釈のツールは pH を出さない');
const mx = dil.compute({ mode: 'mix', c1: '1.0e-6', 'c1@u': 'mol/L', v1: '10', 'v1@u': 'mL', c2: '1.0e-7', 'c2@u': 'mol/L', v2: '10', 'v2@u': 'mL' }, ctx);
ok(mx.ok && mx.warnings.some(w => /pH/.test(w)), 'H2：混合でも薄い結果には注意する');

console.log(`g1-g2.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
