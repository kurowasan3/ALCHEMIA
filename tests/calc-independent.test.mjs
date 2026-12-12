// 計算エンジンを、別に Python で書いた計算（tools/verify_calc_independent.py）の期待値と照らす
//   期待値は tests/golden/independent-cases.json（Python が作る。JS のコードは使っていない）
//   比べ方：計算は途中で丸めないので、相対誤差 1e-9 以内で一致すること。計算しないはずの入力は ok:false であること
//   node tests/calc-independent.test.mjs   （--report で族ごとの件数）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Core = await import('../js/calc/core.js');
const Chem = await import('../js/calc/chem.js');
const { toolById } = await import('../js/calc/registry.js');
const Z = JSON.parse(fs.readFileSync(path.join(root, 'data/zukan.json'), 'utf8'));
const ctx = { table: Chem.massTable(Z.elements.elements), sig: 'auto' };
const G = JSON.parse(fs.readFileSync(path.join(root, 'tests/golden/independent-cases.json'), 'utf8'));
let pass = 0, fail = 0;
const fam = {};
const ok = (c, m, f) => { (fam[f] ||= [0, 0])[c ? 0 : 1]++; if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(b), 1e-12);
for (const c of G.cases) {
  if (c.family === 'qty') {
    const r = Core.readQty(c.text, c.unit, { label: 'x', dim: c.dim, positive: false });
    ok(!r.error && near(r.value, c.expect) && (c.sig == null || r.sig === c.sig), `${c.why}：${r.error || `${r.value}（${r.sig} 桁）`}`, 'qty');
    continue;
  }
  const t = toolById.get(c.tool);
  const r = t.compute({ ...c.vals }, ctx);
  if (c.expect === 'error') { ok(!r.ok, `${c.tool}：${c.why} は計算しない（${r.ok ? '計算してしまった' : ''}）`, 'error'); continue; }
  if (!r.ok) { ok(false, `${c.tool}：${c.why}：エラー ${(r.errors || []).join('／')}`, c.family); continue; }
  let v;
  if (c.pick.result) v = (r.result.find(x => x.label.startsWith(c.pick.result)) || {}).value;
  else v = ((r.steps.find(s => s.ask && s.ask.key === c.pick.ask) || {}).ask || {}).value;
  ok(Number.isFinite(v) && near(v, c.expect), `${c.tool}：${c.why}：JS ${v} / Python ${c.expect}`, c.family);
}
if (process.argv.includes('--report')) for (const [f, [a, b]] of Object.entries(fam)) console.log(`${f}\t一致 ${a}\t不一致 ${b}`);
console.log(`calc-independent.test: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exit(fail ? 1 : 0);
