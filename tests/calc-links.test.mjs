// 問題 → 計算ワークベンチの対応表（content/calc/links.json）の検証
//   1. 気体・熱化学（THE-08・THE-10）152 問と物質量・化学量論（THE-04）54 問、計 206 問すべてに support（full / partial / concept_only / unsupported）がある
//   4. 品質保証の状態（qa）：AI 監査・計算の再現・人の確認・専門家の確認は互いに独立。reproduced は check の有無と一致し、人・専門家の確認は記録がない限り null
//   2. full と分類した問題は、ツールで正答を再現する入力（check）を持ち、ツールの出力を正答の桁で丸めると正答に一致する
//   3. partial の check（ツールで確かめられる工程）も同じく一致する
//   node tests/calc-links.test.mjs        （--report で問題ごとの期待結果・実際の結果を表示）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Core = await import('../js/calc/core.js');
const Chem = await import('../js/calc/chem.js');
const { toolById, linkForEntry } = await import('../js/calc/registry.js');
const Z = JSON.parse(fs.readFileSync(path.join(root, 'data/zukan.json'), 'utf8'));
const ctx = { table: Chem.massTable(Z.elements.elements), sig: 'auto' };
const L = JSON.parse(fs.readFileSync(path.join(root, 'content/calc/links.json'), 'utf8'));
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/calc.json'), 'utf8'));
const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).problems;
const report = process.argv.includes('--report');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// 正答の桁で丸めて比べる（例：正答 0.33 → ツールの値を有効数字 2 桁に丸めて 0.33 か）
export function agrees(actual, expectText) {
  const e = Core.parseNum(expectText);
  if (!e.ok || !Number.isFinite(actual)) return false;
  if (e.value === 0) return Math.abs(actual) < 1e-12;
  const sig = Math.max(1, e.sig);
  const r = Number(actual.toPrecision(sig));
  return Math.abs(r - e.value) <= 1e-9 * Math.abs(e.value);
}
function pickValue(r, pick) {
  if (pick.result) { const x = r.result.find(y => y.label.startsWith(pick.result)); return x ? { value: x.value } : { error: `結果「${pick.result}」がない` }; }
  const st = r.steps.find(s => s.ask && s.ask.key === pick.ask);
  return st ? { value: st.ask.value } : { error: `段階 ${pick.ask} がない` };
}
export function runCheck(c) {
  const tool = toolById.get(c.tool);
  if (!tool) return { error: `ツール ${c.tool} がない` };
  if (c.fix) {   // 係数の自動決定：つり合わない式に対して、ツールが示す係数つきの式
    const r = tool.compute({ ...c.vals }, ctx);
    return r.fix === c.fix ? { value: c.fix, fix: true } : { error: `係数の提案 ${r.fix || 'なし'}（期待 ${c.fix}）` };
  }
  const AW = Chem.withAtomicWeights(ctx.table, c.aw || '');   // 問題文が原子量を指定するとき
  if (!AW.ok) return { error: AW.error };
  const r = tool.compute({ ...c.vals }, { ...ctx, table: AW.table });
  if (!r.ok) return { error: (r.errors || []).join('／') };
  const main = pickValue(r, c.pick);
  if (main.error) return main;
  for (const x of c.also || []) {   // 同じ問題のほかの小問の値
    const v = pickValue(r, x.pick);
    if (v.error || !agrees(v.value, x.expect)) return { error: `${JSON.stringify(x.pick)}：${v.error || v.value}（期待 ${x.expect}）` };
  }
  return main;
}

const gt = idx.filter(e => ['THE-04', 'THE-08', 'THE-10'].includes(e.f));
const SUP = Object.keys(L.support);
ok(gt.length === 206 && gt.every(e => L.problems[e.id] && SUP.includes(L.problems[e.id].support)), '206 問すべてに support がある');
for (const e of gt) {
  const q = L.problems[e.id].qa || {};
  ok(typeof q.ai_audit === 'string' && q.reproduced === !!L.problems[e.id].check && q.human === null && q.expert === null, `${e.id}：品質保証の状態（AI 監査の版・計算の再現は check と一致・人と専門家の確認は未記録）`);
}
// 電気分解・電池（THE-07）は、1 問ずつ判定したものだけを載せる（残りはタグからの自動の対応）
const extra = idx.filter(e => L.problems[e.id] && !gt.includes(e));
ok(extra.length === 16 && extra.every(e => e.f === 'THE-07') && Object.keys(L.problems).length === gt.length + extra.length, `電気分解・電池 16 問（${extra.length}）`);
for (const e of extra) { const q = L.problems[e.id].qa; ok(q.reproduced === !!L.problems[e.id].check && q.human === null && q.expert === null, `${e.id}：品質保証の状態`); }
const rows = [];
for (const e of [...gt, ...extra]) {
  const x = L.problems[e.id];
  if (x.support === 'unsupported') { ok(!x.tool && linkForEntry(e, data) === null, `${e.id}：unsupported はツールにつながない`); continue; }
  ok(toolById.has(x.tool), `${e.id}：ツール ${x.tool} がある`);
  const link = linkForEntry(e, data);
  ok(link && link.tool === x.tool && link.support === x.support, `${e.id}：計算ボタンのつながりが対応表どおり`);
  if (x.support === 'full') ok(!!x.check, `${e.id}：full は正答を再現する入力（check）を持つ`);
  if (!x.check) continue;
  ok(x.check.tool === x.tool, `${e.id}：check のツールが対応表のツールと同じ`);
  const r = runCheck(x.check);
  const good = !r.error && (r.fix || agrees(r.value, x.check.expect));
  ok(good, `${e.id}：ツールの出力 ${r.error || r.value} が正答 ${x.check.expect} と一致`);
  rows.push([e.id, x.support, x.tool, x.check.fix || x.check.expect, r.error ? `エラー：${r.error}` : r.fix ? r.value : Number(r.value.toPrecision(4)), good ? '一致' : '不一致']);
}
if (report) for (const r of rows) console.log(r.join('\t'));
console.log(`calc-links.test: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}（再現した問題 ${rows.length}）`);
process.exit(fail ? 1 : 0);
