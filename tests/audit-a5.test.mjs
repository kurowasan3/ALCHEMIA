// A5（酸・塩基の接続監査）の記録を確かめる：node tests/audit-a5.test.mjs
// - docs/audit/a5-acid-base.json の 166 問（THE-ACB 44・THE-ION 122）がすべて判定されていること
// - 代表問題で、既存ツールの出力が問題の解答・解説の値と一致すること（再現型・検証型を区別）
// - 監査で見つけた既存ツールの性質（H1・H2・G2）が今も同じであること。直したらこのテストも直す
// - 計算ボタンの対応（links.json）には反映していないこと（A5 は監査・設計まで）
// AI による監査の記録であり、人・専門家の確認ではない（qa.human・qa.expert は空のまま）。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Core = await import('../js/calc/core.js');
const Chem = await import('../js/calc/chem.js');
const { toolById, linkForEntry } = await import('../js/calc/registry.js');
const Z = JSON.parse(fs.readFileSync(path.join(root, 'data/zukan.json'), 'utf8'));
const ctx = { table: Chem.massTable(Z.elements.elements), sig: 'auto' };
const A = JSON.parse(fs.readFileSync(path.join(root, 'docs/audit/a5-acid-base.json'), 'utf8'));
const L = JSON.parse(fs.readFileSync(path.join(root, 'content/calc/links.json'), 'utf8'));
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/calc.json'), 'utf8'));
const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).problems;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
function agrees(actual, expectText) {
  const e = Core.parseNum(expectText);
  if (!e.ok || !Number.isFinite(actual)) return false;
  const r = Number(actual.toPrecision(Math.max(1, e.sig)));
  return Math.abs(r - e.value) <= 1e-9 * Math.abs(e.value);
}
function run(c) {
  const AW = Chem.withAtomicWeights(ctx.table, c.aw || '');
  const r = toolById.get(c.tool).compute({ ...c.vals }, { ...ctx, table: AW.table });
  if (!r.ok) return { error: (r.errors || []).join('／') };
  if (c.pick.result) { const x = r.result.find(y => y.label.startsWith(c.pick.result)); return x ? { value: x.value, r } : { error: `結果 ${c.pick.result} がない` }; }
  const s = r.steps.find(y => y.ask && y.ask.key === c.pick.ask);
  return s ? { value: s.ask.value, r } : { error: `段階 ${c.pick.ask} がない` };
}

// 1. 全件の判定
// A5 は当時の 166 問の記録なので、後から足した問題（台帳の added）は対象から外す。計算ボタンが出ないことだけは同じように確かめる
const NEW = JSON.parse(fs.readFileSync(path.join(root, 'tests/golden/content-revisions.json'), 'utf8')).added;
const inA5 = idx.filter(e => ['THE-05', 'THE-12'].includes(e.f));
for (const e of inA5.filter(e => NEW[e.id])) ok(!L.problems[e.id] && linkForEntry(e, data) === null, `${e.id}（A5 の後に足した問題）：計算ボタンは出ない`);
const target = inA5.filter(e => !NEW[e.id]).map(e => e.id).sort();
const ids = A.problems.map(p => p.id).sort();
ok(target.length === 166 && JSON.stringify(ids) === JSON.stringify(target), 'THE-05・THE-12 の 166 問すべてを判定している');
const SUP = Object.keys(A.support);
for (const p of A.problems) {
  ok(SUP.includes(p.support), `${p.id}：判定の区分`);
  ok(p.steps.length > 0 && p.steps.every(s => A.steps[s]) && p.aux.every(s => A.steps[s]), `${p.id}：計算の段階の分類`);
  ok(p.support === 'unsupported' ? !p.tool : toolById.has(p.tool), `${p.id}：ツールの有無が判定と合う`);
  ok(typeof p.reason === 'string' && p.reason.length > 5, `${p.id}：判定の理由`);
  ok(p.qa.ai_audit === 'A5' && p.qa.human === null && p.qa.expert === null && p.qa.reproduced === !!(p.check && p.check.kind === 'reproduce'), `${p.id}：確認状態（人・専門家は空）`);
  if (p.check) ok(p.check.tool === p.tool || (p.id === 'THE-ACB-029' && p.check.tool === 'mole'), `${p.id}：check のツール`);
  // A5 は画面を変えない：対応表に入れておらず、計算ボタンも出ない
  ok(!L.problems[p.id], `${p.id}：対応表（links.json）には未反映`);
  const e = idx.find(x => x.id === p.id);
  ok(linkForEntry(e, data) === null, `${p.id}：計算ボタンは出ない（A5 の前と同じ）`);
}

// 2. 代表問題の計算
for (const p of A.problems.filter(x => x.check)) {
  const res = run(p.check);
  ok(!res.error && agrees(res.value, p.check.expect), `${p.id}（${p.check.kind === 'reproduce' ? '再現' : '検証'}）：${res.error || res.value} と ${p.check.expect}`);
}

// 3. 見つけた性質（H1・H2・G2）。v0.5.4 で対処した後の状態（詳しくは tests/g1-g2.test.mjs）
const st = toolById.get('stoich'), dil = toolById.get('dilute');
const h1 = st.compute({ eq: 'HCl + NaOH -> NaCl + H2O', a0: '10.0', 'a0@u': 'mL' }, ctx);
ok(!h1.ok && (h1.errors || []).some(e => /水溶液/.test(e)), 'H1（v0.5.5）：種類を指定しない HCl 10.0 mL は計算せず、気体か水溶液かを選ばせる');
const h1s = st.compute({ eq: 'HCl + NaOH -> NaCl + H2O', a0k: 'soln', a0c: '0.10', 'a0c@u': 'mol/L', a0: '10.0', 'a0@u': 'mL' }, ctx);
const n0 = h1s.steps.find(s => s.ask && s.ask.key === 'n0');
ok(h1s.ok && n0 && Math.abs(n0.ask.value - 1.0e-3) < 1e-12, 'H1（v0.5.4）：水溶液として入れれば 1.0 mmol');
const h2 = dil.compute({ mode: 'dilute', c1: '1.0e-3', 'c1@u': 'mol/L', v1: '1.0', 'v1@u': 'mL', know: 'v2', v2: '100000', 'v2@u': 'mL' }, ctx);
ok(h2.ok && h2.warnings.some(w => /pH/.test(w)), 'H2（v0.5.4）：薄い濃度では pH を求めないよう注意する（濃度の計算は変えない）');
const g2 = st.compute({ eq: 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O', a0: '1.00', 'a0@u': 'mmol' }, ctx);
const d1 = g2.steps.find(s => s.ask && s.ask.key === 'd1');
ok(g2.ok && d1 && Math.abs(d1.ask.value - 2.0e-3) < 1e-12, 'G2（v0.5.5）：NaOH の必要量 2.00 mmol が出る（実際の反応量とは区別）');
ok(A.hazards_status && ['H1', 'H2', 'G2'].every(k => A.hazards_status[k]), 'A5 の記録に、対処の状態がある');

// 4. 集計（報告と一致させる）
const cnt = {}; for (const p of A.problems) cnt[p.support] = (cnt[p.support] || 0) + 1;
ok(cnt.full === undefined && cnt.partial === 2 && cnt.concept_only === 16 && cnt.unsupported === 148, `集計：${JSON.stringify(cnt)}`);

console.log(`audit-a5.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
