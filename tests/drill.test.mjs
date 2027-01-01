// 計算トレーニング（v0.8.5。js/drill.js）のテスト
//   node tests/drill.test.mjs
//   1. すべてのテンプレートが、たくさんの種で、採点できる問題を作る（値が有限・書式が読める・同じ種なら同じ問題）
//   2. 答えを、問題文に「表示された数値」と化学式から別に計算し直し（原子量・反応式の係数はこのファイルで独立に持つ）、
//      その値が正解と判定される。10% ずらした値（整数の答えは ±1）は不正解と判定される
//   3. 問題文・ヒント・与える値・答えの数式が KaTeX（mhchem つき）で描ける
//   4. 学習記録：drill.log の足し方・合わせ方（和集合・resetAt・上限）・点検・自己ベストの合わせ方
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { TEMPLATES, TOPICS, BANDS, BAND_MIN, GEN, makeFromTemplate, makeProblem, poolFor, grade, answerTeX, givenHTML, templateById } from '../js/drill.js';
import * as ST from '../js/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Module = require('module');
const kpath = path.join(root, 'vendor', 'katex.min.js');
const r0 = Module._resolveFilename;
Module._resolveFilename = function (r, ...a) { return r === 'katex' ? kpath : r0.call(this, r, ...a); };
const katex = require(kpath);
require(path.join(root, 'vendor', 'mhchem.min.js'));

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; if (fail < 40 || /すべてで/.test(m)) console.log('  FAIL ' + m); } };

// ---------------------------------------------------------------- 独立に持つ化学のデータ
const AWT = { H: 1.0, C: 12, N: 14, O: 16, Na: 23, Mg: 24, Al: 27, S: 32, Cl: 35.5, K: 39, Ca: 40, Fe: 56, Co: 59, Cu: 64, Zn: 65, Ag: 108, Ba: 137, Br: 80, I: 127 };
// 化学式 → 原子の数（括弧・添字に対応）
function atoms(f) {
  const stack = [{}];
  const re = /([A-Z][a-z]?|\(|\))(\d*)/g;
  let m;
  while ((m = re.exec(f))) {
    const n = m[2] ? +m[2] : 1;
    if (m[1] === '(') stack.push({});
    else if (m[1] === ')') { const top = stack.pop(); for (const [k, v] of Object.entries(top)) stack.at(-1)[k] = (stack.at(-1)[k] || 0) + v * n; }
    else stack.at(-1)[m[1]] = (stack.at(-1)[m[1]] || 0) + n;
  }
  return stack[0];
}
const MM = (f) => Object.entries(atoms(f)).reduce((a, [k, n]) => { if (!(k in AWT)) throw new Error('原子量がない ' + k); return a + AWT[k] * n; }, 0);
// 反応式 'a X + b Y -> c Z' → { lhs: [[係数, 式]], rhs: [...] }
function eqn(s) {
  const side = (t) => t.split('+').map(x => x.trim()).map(x => { const m = x.match(/^(\d*)(.+)$/); return [m[1] ? +m[1] : 1, m[2]]; });
  const [l, r] = s.split(/->|<=>/);
  return { lhs: side(l), rhs: side(r) };
}
const NAMES = { 硫酸: 'H2SO4', 水酸化ナトリウム: 'NaOH', 塩化ナトリウム: 'NaCl', プロパン: 'C3H8', 塩化カルシウム: 'CaCl2', 塩化カリウム: 'KCl' };
const BONDS = { H2: { HH: 1 }, Cl2: { ClCl: 1 }, Br2: { BrBr: 1 }, N2: { NN3: 1 }, HCl: { HCl: 1 }, HBr: { HBr: 1 }, NH3: { NH: 3 } };

// 問題文 → { nums: 表示された数値（\ce・\mathrm・\text の中は除く）, ces: \ce{} の中身 }
function braceEnd(s, i) { let d = 0; for (let j = i; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}' && --d === 0) return j; } return -1; }
function strip(s, cmd, out) {
  let r = '', i = 0;
  while (i < s.length) {
    if (s.startsWith(cmd + '{', i)) { const e = braceEnd(s, i + cmd.length); out && out.push(s.slice(i + cmd.length + 1, e)); r += ' '; i = e + 1; }
    else r += s[i++];
  }
  return r;
}
function readQ(q) {
  const ces = [];
  let s = strip(q, '\\ce', ces);
  s = strip(strip(s, '\\mathrm'), '\\text').replace(/\^\\circ/g, ' ');
  const nums = [...s.matchAll(/(-?\d+(?:\.\d+)?)(?:\\times10\^\{(-?\d+)\})?/g)].map(m => +m[1] * 10 ** (m[2] ? +m[2] : 0));
  return { nums, ces };
}

// テンプレートごとの独立な解き方（x：表示された数値、c：\ce の中身、q：問題文）
const SOLVE = {
  'mol.mass-to-mol': (x, c) => x[0] / MM(c[0]),
  'mol.mol-to-mass': (x, c) => x[0] * MM(c[0]),
  'mol.particles': (x, c) => x[0] / MM(c[0]) * 6.0e23,
  'mol.gas-volume': (x, c) => x[0] / MM(c[0]) * 22.4,
  'mol.atoms-in': (x, c) => x[0] / MM(c[0]) * atoms(c[0]).H * 6.0e23,
  'mol.molar-mass-gas': (x) => x[0] / (x[1] / 22.4),
  'mol.hydrate': (x, c) => Math.round(((x[0] - x[1]) / 18) / (x[1] / MM(c[0]))),
  'conc.molarity': (x, c) => x[0] / MM(c[0]) / (x[1] / 1000),
  'conc.mass-needed': (x, c) => x[0] * x[1] / 1000 * MM(c[0]),
  'conc.dilution': (x) => x[0] * x[1] / x[2],
  'conc.mix': (x) => (x[0] * x[1] + x[2] * x[3]) / (x[1] + x[3]),
  'conc.molality': (x, c) => x[0] / MM(c[0]) / (x[1] / 1000),
  'conc.percent-to-molarity': (x, c, q) => { const f = NAMES[Object.keys(NAMES).find(k => q.includes(k + '水溶液'))]; return 1000 * x[1] * x[0] / 100 / MM(f); },
  'stoich.combustion': (x, c) => { const e = eqn(c[0]); const fuel = e.lhs[0]; const co2 = e.rhs.find(t => t[1] === 'CO2'); return x[0] / MM(fuel[1]) / fuel[0] * co2[0] * MM('CO2'); },
  'stoich.hydrogen': (x, c) => { const e = eqn(c[0]); const mt = e.lhs[0], h = e.rhs.find(t => t[1] === 'H2'); return x[0] / AWT[mt[1]] / mt[0] * h[0] * 22.4; },
  'stoich.limiting': (x) => Math.min(x[0], 2 * x[1]) * MM('H2O'),
  'stoich.yield': (x) => x[1] / (x[0] / MM('CaCO3') * MM('CaO')) * 100,
  'stoich.precipitate': (x) => x[0] * x[1] / 1000 * MM('AgCl'),
  'stoich.alloy': (x) => { const m = x[0], n = x[1] / 22.4; // 24a + 27b = m、a + 1.5b = n
    const det = 24 * 1.5 - 27 * 1, a = (m * 1.5 - 27 * n) / det; return 24 * a / m * 100; },
  'gas.pv-nrt': (x) => x[0] * 8.3e3 * (x[1] + 273) / x[2],
  'gas.boyle-charles': (x) => x[1] * x[2] / (x[0] + 273) * (x[3] + 273) / x[4],
  'gas.molar-mass': (x) => x[3] * 8.3e3 * (x[0] + 273) / (x[1] * x[2]),
  'gas.partial': (x) => x[2] * x[1] / (x[0] + x[1]),
  'gas.average-mass': (x) => (MM('O2') * x[0] + MM('CO2') * x[1]) / (x[0] + x[1]),
  'acid.ph-strong': (x) => -Math.log10(x[0]),
  'acid.ph-base': (x) => 14 + Math.log10(x[0]),
  'acid.titration': (x, c, q) => { const v = /硫酸|シュウ酸/.test(q) ? 2 : 1; return x[1] * x[2] / (v * x[0]); },
  'acid.weak-h': (x) => Math.sqrt(x[0] * 2.7e-5),
  'acid.mix-ph': (x) => { const h = x[0] * x[1] / 1000 - x[2] * x[3] / 1000, V = (x[1] + x[3]) / 1000; return h > 0 ? -Math.log10(h / V) : 14 + Math.log10(-h / V); },
  'thermo.q-mct': (x) => 4.2 * x[0] * x[1] / 1000,
  'thermo.combustion-heat': (x, c) => x[1] / MM(c[0]) * Math.abs(x[0]),
  'thermo.hess': (x) => x[0] + 2 * x[1] - x[2],
  'thermo.bond': (x, c, q) => {
    const E = {}; for (const m of q.matchAll(/([A-Z][a-z]?)\{\\?(-|equiv)\}([A-Z][a-z]?)\\ (\d+)/g)) E[m[1] + m[3] + (m[2] === 'equiv' ? '3' : '')] = +m[4];
    const e = eqn(c.find(s => s.includes('->'))); const sum = (side) => side.reduce((a, [k, f]) => a + k * Object.entries(BONDS[f]).reduce((b, [bd, n]) => b + n * E[bd], 0), 0);
    return (sum(e.lhs) - sum(e.rhs)) / e.rhs[0][0];
  },
  'thermo.neutralization': (x) => x[0] * x[1] / 1000 * 56e3 / ((x[1] + x[3]) * 4.2),
  'redox.kmno4': (x) => 2 * x[0] * x[1] / (5 * x[2]),
  'redox.h2o2': (x) => 5 * x[1] * x[2] / (2 * x[0]),
  'redox.faraday-mass': (x, c, q) => { const cu = q.includes('硫酸銅'); return x[0] * (x[1] * 60 + x[2]) / 96500 / (cu ? 2 : 1) * (cu ? AWT.Cu : AWT.Ag); },
  'redox.faraday-gas': (x) => x[0] * x[1] / 96500 / 4 * 22.4,
  'redox.daniell': (x) => x[0] * x[1] / 96500 / 2 * AWT.Zn,
  'sol.bp': (x, c) => 0.52 * x[0] / MM(c[0]) / (x[1] / 1000),
  'sol.fp-molar-mass': (x) => 1.85 * x[0] / (x[2] * x[1] / 1000),
  'sol.electrolyte': (x, c, q) => { const k = Object.keys(NAMES).find(k => q.startsWith(k)); const f = NAMES[k]; const i = Object.values(atoms(f)).reduce((a, b) => a + b, 0); return 1.85 * i * x[0] / MM(f) / (x[1] / 1000); },
  'sol.osmotic': (x) => x[0] * 8.3e3 * (x[1] + 273),
  'eq.kc-hi': (x) => { const a = x[0], hi = x[3], r = a - hi / 2; return hi * hi / (r * r); },
  'eq.half-life': (x) => x[1] / 2 ** (x[2] / x[0]),
  'eq.rate': (x) => { const [k, a, b] = x.slice(-3); return k * a * b * b; },
  'eq.ksp': (x) => Math.sqrt(x[0]),
};
const fmt = (p, v) => (p.exact ? String(Math.round(v)) : Number(v).toPrecision(p.sig));

// ---------------------------------------------------------------- 1〜3
const renders = (tex) => { try { katex.renderToString(tex, { throwOnError: true, strict: 'error' }); return true; } catch (e) { return e.message; } };
function mathOf(html) { return [...String(html).matchAll(/\$([^$]+)\$/g)].map(m => m[1]); }

ok(TEMPLATES.length >= 40, `テンプレートが40種類以上（${TEMPLATES.length}）`);
ok(new Set(TEMPLATES.map(t => t.id)).size === TEMPLATES.length, 'テンプレート ID が重複しない');
ok(TEMPLATES.every(t => SOLVE[t.id]), `独立な解き方がないテンプレート：${TEMPLATES.filter(t => !SOLVE[t.id]).map(t => t.id)}`);
ok(TOPICS.filter(t => t.id !== 'mix').every(t => GEN[t.id] && GEN[t.id].length >= 4), 'どの分野も4種類以上');
for (const b of BANDS) ok(poolFor('mix', { band: b.level }).length >= BAND_MIN, `難しさ ${b.label} に ${BAND_MIN} 種類以上`);

const SEEDS = 150;
let checked = 0;
const texSeen = new Set();
for (const t of TEMPLATES) {
  let bad = 0;
  for (let s = 1; s <= SEEDS; s++) {
    const seed = (s * 2654435761) >>> 0;
    const p = makeFromTemplate(t.id, seed);
    if (!p) { ok(false, `${t.id} 種 ${seed}：問題を作れない`); bad++; continue; }
    const p2 = makeFromTemplate(t.id, seed);
    if (p2.q !== p.q || p2.v !== p.v) ok(false, `${t.id}：同じ種で別の問題`);
    if (!(Number.isFinite(p.v)) || /undefined|NaN|Infinity/.test(p.q + p.look + p.how + p.step + (p.given || ''))) { ok(false, `${t.id} 種 ${seed}：値か文字が壊れている ${p.q}`); bad++; continue; }
    if (!p.exact && !(p.v > 0) && t.id !== 'thermo.bond') { ok(false, `${t.id} 種 ${seed}：答えが正でない ${p.v}`); bad++; }
    // 2. 独立に解き直した値
    const { nums, ces } = readQ(p.q);
    let iv;
    try { iv = SOLVE[t.id](nums, ces, p.q); } catch (e) { iv = NaN; }
    const g1 = grade(p, fmt(p, iv)), g0 = grade(p, fmt(p, p.v));
    const wrong = p.exact ? fmt(p, p.v + 1) : fmt(p, p.v * 1.1);
    const g2 = grade(p, wrong);
    if (g0.ok !== true) { ok(false, `${t.id} 種 ${seed}：自分の正解 ${fmt(p, p.v)} が不正解 ${JSON.stringify(g0)}`); bad++; }
    if (g1.ok !== true) { ok(false, `${t.id} 種 ${seed}：独立に解いた ${fmt(p, iv)}（${iv}）が不正解（正解 ${p.v}）${p.q} | ${nums}`); bad++; }
    if (g2.ok !== false) { ok(false, `${t.id} 種 ${seed}：ずらした値 ${wrong} が正解になる`); bad++; }
    // 3. KaTeX
    for (const src of [p.q, p.ask, p.look, p.how, p.step, givenHTML(p.given)].flatMap(mathOf).concat([answerTeX(p)])) {
      if (texSeen.has(src)) continue;
      texSeen.add(src);
      const r = renders(src);
      if (r !== true) { ok(false, `${t.id}：KaTeX で描けない ${src} → ${r}`); bad++; }
    }
    checked++;
  }
  ok(bad === 0, `${t.id}：${SEEDS}個の種すべてで問題なし`);
}
console.log(`  ${TEMPLATES.length}テンプレート × ${SEEDS}種 = ${checked}問を点検（数式 ${texSeen.size}種類）`);

// 指定した書式の採点
{
  const p = makeFromTemplate('mol.particles', 12345);
  const [m, e] = p.v.toExponential(1).split('e');
  ok(grade(p, `${m}×10^${+e}`).ok === true && grade(p, `${m}e${+e}`).ok === true && grade(p, `${m}*10^(${+e})`).ok === true, '×10^n・e・*10^() の書き方で正解');
  ok(grade(p, 'abc').syntax === true, '読めない入力は書式の誤り（不正解として記録しない）');
  ok(grade(p, '').syntax === true, '空の入力は書式の誤り');
}
// makeProblem・存在しない ID
ok(makeFromTemplate('nope', 1) === null && templateById('nope') === null, '知らない ID は null');
for (const tp of TOPICS) for (const b of [null, ...BANDS.map(x => x.level)]) {
  if (poolFor(tp.id, { band: b }).length === 0) continue;
  const p = makeProblem(tp.id, { band: b });
  ok(p && (tp.id === 'mix' || p.topic === tp.id) && (b == null || p.level === b), `makeProblem ${tp.id}@${b}`);
}
ok(givenHTML('H=1.0,\\ O=16,\\ 気体定数\\ R=8.3') === 'ただし、原子量 $\\mathrm{H=1.0,\\ O=16}$、気体定数 $R=8.3$とする。', '与える値の書き方');

// ---------------------------------------------------------------- 4. 学習記録
{
  const T0 = Date.UTC(2026, 11, 1);
  const d = {};
  ST.addDrillLog(d, { d: 'mol.mass-to-mol', s: 1, t: T0 + 2, ok: 1, ms: 5000 });
  ST.addDrillLog(d, { d: 'mol.mass-to-mol', s: 2, t: T0 + 1, ok: 0, ms: 9000, h: 4 });
  ok(d.log.length === 2 && d.log[0].t === T0 + 1, '記録は時刻順');
  const m = ST.mergeDrillLog([{ d: 'a.x', s: 1, t: T0, ok: 1 }], [{ d: 'a.x', s: 1, t: T0, ok: 1, ms: 3 }, { d: 'b.y', s: 2, t: T0 - 5, ok: 0 }], T0 - 1);
  ok(m.length === 1 && m[0].ms === 3, '和集合（項目の多い方）・resetAt より前は入れない');
  const many = Array.from({ length: ST.DRILL_LOG_MAX + 30 }, (_, i) => ({ d: 'a.x', s: i, t: T0 + i, ok: 1 }));
  ok(ST.mergeDrillLog(many, []).length === ST.DRILL_LOG_MAX, `上限 ${ST.DRILL_LOG_MAX} 件`);
  // 2台の記録の合わせ方：記録は和集合、自己ベストは良い方
  const L = { ...ST.freshState(), drill: { size: 10, best: { mol: { ok: 8, n: 10, ms: 60000, at: T0 }, gas: { ok: 5, n: 5, ms: 90000, at: T0 } }, log: [{ d: 'mol.mass-to-mol', s: 1, t: T0 + 10, ok: 1 }] } };
  const R = { ...ST.freshState(), drill: { size: 5, best: { mol: { ok: 9, n: 10, ms: 80000, at: T0 }, gas: { ok: 5, n: 5, ms: 70000, at: T0 } }, log: [{ d: 'gas.pv-nrt', s: 3, t: T0 + 20, ok: 0 }] } };
  const o1 = ST.mergeState(JSON.parse(JSON.stringify(L)), JSON.parse(JSON.stringify(R))), o2 = ST.mergeState(JSON.parse(JSON.stringify(R)), JSON.parse(JSON.stringify(L)));
  ok(o1.drill.log.length === 2 && o2.drill.log.length === 2, '2台の計算の記録を合わせると和集合');
  ok(o1.drill.best.mol.ok === 9 && o1.drill.best.gas.ms === 70000 && JSON.stringify(o1.drill.best) === JSON.stringify(o2.drill.best), '自己ベストは良い方（どちらの向きでも同じ）');
  const no = ST.mergeState(ST.freshState(), ST.freshState());
  ok(!('drill' in no) || no.drill === undefined, '計算の記録がなければ drill を作らない');
  // 点検
  const a1 = ST.audit({ ...ST.freshState(), drill: { best: {}, log: [{ d: 'mol.mass-to-mol', s: 1, t: T0, ok: 1, ms: 100 }] } });
  ok(!a1.errors.length && !a1.warnings.some(w => /^drill/.test(w.code)), '正しい drill は点検で問題なし');
  const a2 = ST.audit({ ...ST.freshState(), drill: { best: { x: { ok: 3, n: 2, ms: 1 } }, log: [{ d: 'mol.mass-to-mol', t: T0, ok: 2 }] } });
  ok(a2.warnings.some(w => w.code === 'drill_log_bad_value') && a2.warnings.some(w => w.code === 'drill_best_invalid'), '壊れた drill の値を点検で見つける');
  const a3 = ST.audit({ ...ST.freshState(), drill: [] });
  ok(a3.errors.some(w => w.code === 'drill_invalid'), 'drill が配列なら点検で誤り');
  // バックアップで持ち運べる
  const st = { ...ST.freshState(), drill: { size: 10, best: { mol: { ok: 1, n: 5, ms: 1000, at: T0 } }, log: [{ d: 'mol.mass-to-mol', s: 1, t: T0, ok: 1, ms: 100 }] } };
  const bk = ST.makeBackup(st, 'test');
  const back = ST.readBackup(JSON.parse(JSON.stringify(bk)), {});
  ok(back.state.drill && back.state.drill.log.length === 1 && back.state.drill.best.mol.ok === 1, 'バックアップに計算の記録が入る');
}

console.log(`drill: ${pass} OK, ${fail} NG`);
if (fail) process.exit(1);
