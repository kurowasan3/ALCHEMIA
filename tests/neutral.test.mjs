// T1 中和の量的関係（js/calc/acidbase.js）と G3（希釈ツールの「混ぜて目的の濃度にする」）：node tests/neutral.test.mjs
//   期待値は手計算。式をそのまま書く（ツールの出力から作らない）。テストが通ることは、化学的な正しさの人による確認の代わりではない。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Core = await import('../js/calc/core.js');
const Chem = await import('../js/calc/chem.js');
const { toolById } = await import('../js/calc/registry.js');
const Z = JSON.parse(fs.readFileSync(path.join(root, 'data/zukan.json'), 'utf8'));
const ctx = { table: Chem.massTable(Z.elements.elements), sig: 'auto' };
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(b), 1e-12);
const T = toolById.get('neutral'), D = toolById.get('dilute');
const u = { 'ca@u': 'mol/L', 'va@u': 'mL', 'cb@u': 'mol/L', 'vb@u': 'mL', 'c1@u': 'mol/L', 'v1@u': 'mL', 'c2@u': 'mol/L', 'v2@u': 'mL', 'vs@u': 'mL', 'ct@u': 'mol/L' };
const run = (v) => T.compute({ ...u, ...v }, ctx);
const res = (r, l) => (r.result.find(x => x.label.startsWith(l)) || {}).value;

// 滴定
let r = run({ mode: 'titr', unk: 'cb', za: '2', ca: '0.10', va: '10.0', zb: '1', vb: '12.5' });
ok(r.ok && near(res(r, '塩基の濃度'), 2 * 0.10 * 10.0 / 12.5) && r.result[0].sig === 2, '硫酸 0.10 mol/L 10.0 mL と NaOH 12.5 mL → 0.16 mol/L（2 桁）');
r = run({ mode: 'titr', unk: 'vb', za: '1', ca: '0.100', va: '25.0', zb: '2', cb: '50.0', 'cb@u': 'mmol/L' });
ok(r.ok && near(res(r, '塩基の体積'), 0.100 * 25.0 / (2 * 0.0500)), '塩酸 25.0 mL と Ba(OH)₂ 50.0 mmol/L → 25.0 mL（単位の換算）');
r = run({ mode: 'titr', unk: 'va', za: '3', ca: '0.0100', zb: '1', cb: '0.100', vb: '6.00' });
ok(r.ok && near(res(r, '酸の体積'), 0.100 * 6.00 / (3 * 0.0100)), '3 価の酸の体積 20.0 mL');
for (const [z, m] of [['0', '0 価'], ['1.5', '小数'], ['5', '5 価'], ['', '空欄']]) ok(!run({ mode: 'titr', unk: 'cb', za: z, ca: '0.10', va: '10', zb: '1', vb: '10' }).ok, `価数 ${m} は計算しない`);
ok(!run({ mode: 'titr', unk: 'cb', za: '1', ca: '0.10', va: '10', zb: '1', vb: '0' }).ok, '体積 0 で割らない');
ok(run({ mode: 'titr', unk: 'cb', za: '2', ca: '0.10', va: '10.0', zb: '1', vb: '12.5' }).steps.find(s => s.ask?.key === 'x').ask.alts.some(a => near(a.value, 0.08)), '価数のかけ忘れ 0.080 を「考えられる原因」にもつ');

// 逆滴定
r = run({ mode: 'back', ex: 'acid', z1: '2', c1: '0.10', v1: '20.0', z2: '1', c2: '0.10', v2: '15.0', zs: '1' });
ok(r.ok && near(res(r, '試料の物質量'), (2 * 0.10 * 20.0 - 0.10 * 15.0) / 1000), 'NH₃ 2.5 mmol');
r = run({ mode: 'back', ex: 'base', z1: '2', c1: '0.0120', v1: '100', z2: '1', c2: '0.0200', v2: '104', zs: '2' });
ok(r.ok && near(res(r, '試料の物質量'), (2 * 0.0120 * 100 - 0.0200 * 104) / 2 / 1000), 'CO₂ 0.160 mmol（Ba(OH)₂ に吸収、上澄み 25.0 mL の 26.0 mL を全体 104 mL に直す。THE-ACB-029 (3)）');
ok(r.ok && near(res(r, '試料の物質量') * 22.4 / 10.0 * 100, 0.03584), 'その体積百分率 0.036 %（空気 10.0 L）');
ok(!run({ mode: 'back', ex: 'acid', z1: '1', c1: '0.10', v1: '10', z2: '1', c2: '0.10', v2: '12', zs: '1' }).ok, '逆滴定の量が多すぎる（試料が負）は計算しない');
r = run({ mode: 'back', ex: 'acid', z1: '1', c1: '0.100', v1: '20.0', z2: '1', c2: '0.100', v2: '0', zs: '1' });
ok(r.ok && near(res(r, '試料の物質量'), 2.0e-3), '逆滴定 0 mL は、すべて試料と反応した場合');
r = run({ mode: 'back', ex: 'acid', z1: '1', c1: '0.100', v1: '20.0', z2: '1', c2: '0.100', v2: '20.0', zs: '1' });
ok(r.ok && res(r, '試料の物質量') === 0 && r.warnings.some(w => /0 です/.test(w)), '差が 0 なら 0 と示して注意する');
ok(run({ mode: 'back', ex: 'acid', z1: '1', c1: '0.100', v1: '20.0', z2: '1', c2: '0.100', v2: '19.0', zs: '1' }).warnings.some(w => /有効数字/.test(w)), '近い数の引き算では桁落ちを注意する');

// 二段階滴定：5 通りの場合分け
const two = (v1, v2, vs = '20.0') => run({ mode: 'two', c1: '0.100', v1, v2, vs });
r = two('15.0', '5.0');
ok(r.ok && near(res(r, 'Na2CO3 の濃度'), 0.100 * 5.0 / 20.0) && near(res(r, 'NaOH の濃度'), 0.100 * (15.0 - 5.0) / 20.0) && res(r, 'NaHCO3 の濃度') === undefined, 'V₁ > V₂：NaOH と Na₂CO₃');
r = two('6.0', '15.0');
ok(r.ok && near(res(r, 'Na2CO3 の濃度'), 0.100 * 6.0 / 20.0) && near(res(r, 'NaHCO3 の濃度'), 0.100 * 9.0 / 20.0) && res(r, 'NaOH の濃度') === undefined, 'V₁ < V₂：Na₂CO₃ と NaHCO₃');
r = two('8.0', '8.0');
ok(r.ok && near(res(r, 'Na2CO3 の物質量'), 8.0e-4) && r.result.length === 2, 'V₁ = V₂：Na₂CO₃ だけ');
r = two('0', '8.0');
ok(r.ok && near(res(r, 'NaHCO3 の物質量'), 8.0e-4) && r.result.length === 2, 'V₁ = 0：NaHCO₃ だけ');
r = two('8.0', '0');
ok(r.ok && near(res(r, 'NaOH の物質量'), 8.0e-4) && r.result.length === 2, 'V₂ = 0：NaOH だけ');
ok(!two('0', '0').ok, '両方 0 は計算しない');
ok(two('10.1', '10.0').warnings.some(w => /2 %/.test(w)), '差が小さいときは、読み取り誤差と区別できないと注意する');
// HCl の量の保存：使いみちの合計 = 加えた HCl
for (const [a, b] of [['15.0', '5.0'], ['6.0', '15.0'], ['8.0', '8.0'], ['0', '8.0'], ['8.0', '0']]) {
  const q = two(a, b); ok(near(q.chart.segments.reduce((s, x) => s + x.value, 0), 0.100 * (Number(a) + Number(b))), `使いみちの合計が加えた HCl に等しい（${a}・${b}）`);
}

// G3
const mix = (c1, v1, c2, ct) => D.compute({ ...u, mode: 'target', c1, v1, c2, ct }, ctx);
r = mix('1.0', '100', '0.20', '0.50');
ok(r.ok && near(res(r, '溶液 2 の体積'), 100 * (1.0 - 0.50) / (0.50 - 0.20)), '1.0 と 0.20 mol/L を混ぜて 0.50 mol/L：166.7 mL');
r = mix('0.10', '60', '0.40', '0.30');
ok(r.ok && near(res(r, '溶液 2 の体積'), 60 * 0.20 / 0.10), 'うすい方に濃い方を加える：120 mL');
for (const [ct, m] of [['1.2', '高すぎる'], ['0.10', '低すぎる'], ['1.0', '溶液 1 と同じ']]) ok(!mix('1.0', '100', '0.20', ct).ok, `目的の濃度が${m}ときは解なし`);
ok(!mix('0.5', '100', '0.5', '0.5').ok, '同じ濃度どうしは計算しない');

console.log(`neutral.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
