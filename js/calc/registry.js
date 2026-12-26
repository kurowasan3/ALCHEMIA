// 計算ワークベンチの目次：ツールの一覧・テーマと問題のつながり・練習の記録（画面を持たない純粋な関数）
import { TOOLS as STOICH, FILE_VERSION as V_STOICH } from './stoich.js';
import { TOOLS as GAS, FILE_VERSION as V_GAS } from './gas.js';
import { TOOLS as THERMO, FILE_VERSION as V_THERMO } from './thermo.js';
import { TOOLS as ELECTRO, FILE_VERSION as V_ELECTRO } from './electro.js';
import { FILE_VERSION as V_REF } from './refdata.js';
import { FILE_VERSION as V_EXT } from './extract.js';
import { FILE_VERSION as V_CHART } from './chart.js';
import { FILE_VERSION as V_CHEM } from './chem.js';
// 計算エンジンの各ファイルの版（古いファイルが混ざっていないかをアプリが確かめる）
export const MODULE_VERSIONS = () => ({ 'js/calc/stoich.js': V_STOICH, 'js/calc/gas.js': V_GAS, 'js/calc/thermo.js': V_THERMO, 'js/calc/electro.js': V_ELECTRO, 'js/calc/refdata.js': V_REF, 'js/calc/extract.js': V_EXT, 'js/calc/chart.js': V_CHART, 'js/calc/chem.js': V_CHEM });
import { review, dueAt } from '../scheduler.js';

export const FILE_VERSION = '0.9.0';

// 実装したツール（Phase 2：物質量・化学量論）。その後、気体・熱化学・電気化学を足した。酸塩基・平衡はこれから
export const TOOLS = [...STOICH, ...GAS, ...THERMO, ...ELECTRO];
export const toolById = new Map(TOOLS.map(t => [t.id, t]));

// ---------------------------------------------------------------- 問題とのつながり
// テーマに関係する問題：単元が合い、タグ・概念・法則が 1 つ以上重なるもの。重なりが多い順、同じなら難易度の低い順
export function relatedProblems(theme, entries) {
  const units = new Set(theme.units || []), tags = new Set(theme.tags || []), cs = new Set(theme.concepts || []), ls = new Set(theme.laws || []);
  const out = [];
  for (const e of entries) {
    if (!units.has(e.f)) continue;
    const score = 2 * (e.tg || []).filter(t => tags.has(t)).length + (e.c || []).filter(c => cs.has(c)).length + (e.l || []).filter(l => ls.has(l)).length;
    if (score > 0 && (e.tg || []).some(t => tags.has(t))) out.push({ e, score });
  }
  out.sort((a, b) => b.score - a.score || a.e.lv - b.e.lv || (a.e.id < b.e.id ? -1 : 1));
  return out.map(x => x.e);
}
// 問題 → テーマ（解いたあとに「計算ワークベンチで確かめる」を出す）。タグが 2 つ以上重なるか、タグと法則が重なるもの
export function themesForEntry(e, themes) {
  const res = [];
  for (const t of themes) {
    if (!(t.units || []).includes(e.f)) continue;
    const tg = (e.tg || []).filter(x => (t.tags || []).includes(x)).length;
    const lw = (e.l || []).filter(x => (t.laws || []).includes(x)).length;
    if (tg >= 2 || (tg >= 1 && lw >= 1)) res.push({ t, score: 2 * tg + lw });
  }
  return res.sort((a, b) => b.score - a.score).map(x => x.t);
}
// 問題 → テーマの中のツール（テーマに複数のツールがあるとき、問題の法則・タグで選ぶ）
const TOOL_HINT = [['series', [], ['直列', '直列接続']], ['hess', ['hess', 'formation-enthalpy'], ['ヘスの法則', '生成エンタルピー']], ['bond', ['bond-energy'], ['結合エネルギー']], ['idealgas', ['ideal-gas-law'], ['気体の状態方程式', '分子量の決定']], ['gaslaw', ['boyle', 'charles', 'boyle-charles'], ['ボイルの法則', 'シャルルの法則', 'ボイル・シャルルの法則']], ['prep', [], ['溶液の調製', '水和物']]];
export function toolForEntry(e, theme) {
  if (!theme || theme.tools.length < 2) return theme ? theme.tools[0] : null;
  const L = new Set([...(e.l || []), ...(e.laws || [])]), T = new Set(e.tg || []);
  for (const [id, laws, tags] of TOOL_HINT) if (theme.tools.includes(id) && (laws.some(x => L.has(x)) || tags.some(x => T.has(x)))) return id;
  return theme.tools[0];
}
// 問題 → { theme, tool, scope, category, target, note }。対応表（data/calc.json の links。人が分類した）を優先し、
// 無ければ単元・タグ・法則から自動で選ぶ。「接続不要」に分類した問題と、どこにもつながらない問題は null
export function linkForEntry(e, data) {
  const L = data.links && data.links[e.id];
  if (L) {
    // v0.5.2：support（full 全工程・partial 一部の工程・concept_only 概念の確認だけ・unsupported 対応できない）
    const support = L.support || (L.category === 'none' ? 'unsupported' : L.scope === 'full' ? 'full' : 'partial');
    if (support === 'unsupported' || !L.tool) return null;
    const theme = data.themes.find(t => t.tools.includes(L.tool));
    const scope = support === 'full' ? 'full' : support === 'partial' ? 'part' : 'concept';
    return theme ? { theme, tool: L.tool, support, scope, category: L.category || null, target: L.step || L.target || null, note: L.note || null, qa: L.qa || null, curated: true } : null;
  }
  const t = themesForEntry(e, data.themes)[0];
  return t ? { theme: t, tool: toolForEntry(e, t), support: 'auto', scope: 'auto', category: 'auto', target: null, note: null, curated: false } : null;
}
// 法則 → テーマ（法則のページから「この法則を使う計算」へ）
export const themesForLaw = (lawId, themes) => themes.filter(t => (t.laws || []).includes(lawId));

// ---------------------------------------------------------------- 練習の記録（state.calc）
// { ツールID: { n, ok, u, last, g: [最近 10 回の評価], st（復習状態）, mark（復習に追加した印） } }
const rec = (state, id) => (state.calc[id] ||= { n: 0, ok: 0, u: 0, last: 0, g: [] });
// 計算ツールを使った（練習ではない）。同じ画面で何度計算しても 1 回
export function recordUse(state, id, now = Date.now()) {
  if (!state.calc) state.calc = {};
  const r = rec(state, id);
  r.u = (r.u || 0) + 1; r.last = Math.max(r.last || 0, now);
}
// 練習の結果：grade 1＝解けず（答えを見た）、2＝まちがえてから正解、3＝すべて 1 回で正解、4＝すべて 1 回で正解・ヒントなしで速い
export function recordPractice(state, id, grade, now = Date.now()) {
  if (!state.calc) state.calc = {};
  const r = rec(state, id);
  r.n += 1; if (grade >= 3) r.ok += 1;
  r.g = [...(r.g || []), grade].slice(-10);
  r.st = review(r.st || null, grade, now);
  r.last = now;
  delete r.mark;
  return r;
}
// 復習に追加（次に練習するまで「復習」に出す）
export function markReview(state, id, on = true, now = Date.now()) {
  if (!state.calc) state.calc = {};
  const r = rec(state, id);
  if (on) r.mark = true; else delete r.mark;
  r.last = Math.max(r.last || 0, now);
}
// 復習の時期が来たツール：記憶の見込みが下がったもの＋復習に追加したもの
export function dueTools(state, now = Date.now()) {
  return Object.entries(state.calc || {}).filter(([id, r]) => toolById.has(id) && (r.mark || (r.st && dueAt(r.st) <= now))).map(([id]) => id);
}
// テーマの得意度：最近の練習で 1 回で正解した割合（3 回以上練習したものだけ）
export function themeStats(state, theme) {
  const gs = theme.tools.flatMap(id => ((state.calc || {})[id] || {}).g || []);
  const n = theme.tools.reduce((a, id) => a + (((state.calc || {})[id] || {}).n || 0), 0);
  if (gs.length < 3) return { n, score: null };
  return { n, score: gs.filter(g => g >= 3).length / gs.length };
}
export function weakestTheme(state, themes) {
  let w = null;
  for (const t of themes) {
    const s = themeStats(state, t);
    if (s.score != null && s.score < 0.6 && (!w || s.score < w.score)) w = { t, ...s };
  }
  return w;
}
