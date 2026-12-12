// 計算ワークベンチの目次：ツールの一覧・テーマと問題のつながり・練習の記録（画面を持たない純粋な関数）
import { TOOLS as STOICH } from './stoich.js';
import { review, dueAt } from '../scheduler.js';

export const FILE_VERSION = '0.4.0';

// 実装したツール（Phase 2：物質量・化学量論）。後の Phase で気体・熱化学・酸塩基・平衡・電気化学を足す
export const TOOLS = [...STOICH];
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
