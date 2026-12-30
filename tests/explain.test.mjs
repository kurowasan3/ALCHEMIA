// 解説の補足（Phase 1）：既存データの保持と、補足の表示：node tests/explain.test.mjs
//   基準は tests/golden/phase1-baseline.json（作業前の v0.5.5 の値）。基準は書きかえない
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { explainHTML, ORDER, TITLE } = await import('../js/problem/explain.js');
const { parseSpec, checkField } = await import('../js/answer.js');
const G = JSON.parse(fs.readFileSync(path.join(root, 'tests/golden/phase1-baseline.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// Python の json.dumps(sort_keys=True, ensure_ascii=False, separators=(',', ':')) と同じ並べ方
const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v);
// Python は数の 1.0 を 1.0 と書くが、JS は 1 と書く。本体の数は整数だけなので、そのまま比べられる（違えば下のテストが落ちる）

// 理由があって直した問題の台帳（基準は書きかえず、直した問題だけを from → to で登録する）
const LEDGER = JSON.parse(fs.readFileSync(path.join(root, 'tests/golden/content-revisions.json'), 'utf8'));
const REV = LEDGER.revisions;
// 問いを作り直した問題：前の ID は非表示で残し、新しい ID を足す（学習記録は前の ID に付いたまま）
const GONE = LEDGER.replaced, NEW = LEDGER.added, ADDED = [...Object.values(GONE).map(r => r.to), ...Object.keys(NEW)];
// NEW は新しく足した問題（前の問題の代わりではない）

// 1. 既存の問題データ（problem.json）は、台帳にあるもの以外 1 バイトも変えていない
const dirs = [];
for (const f of fs.readdirSync(path.join(root, 'content/problems'))) for (const id of fs.readdirSync(path.join(root, 'content/problems', f))) dirs.push(path.join(root, 'content/problems', f, id));
let same = 0, changed = [];
for (const d of dirs) {
  const id = path.basename(d);
  if (ADDED.includes(id)) continue;
  let raw = fs.readFileSync(path.join(d, 'problem.json'), 'utf8');
  if (GONE[id]) {   // 非表示にしただけで、中身は前と同じ
    ok(JSON.parse(raw).quality.status === 'hidden', `${id}：作り直した前の問題は非表示`);
    raw = raw.replace('"status": "hidden"', '"status": "published"');
  }
  const h = sha(raw);
  const r = REV[id];
  if (h === (r ? r.to : G.problem_json[id]) && (!r || r.from === G.problem_json[id])) same++; else changed.push(id);
}
ok(dirs.length === 1861 + ADDED.length && same === 1861 && changed.length === 0, `problem.json 1861 件が作業前と同じか、台帳どおり（違う：${changed.slice(0, 5)}）`);
const GRADED = new Set(dirs.filter(d => !GONE[path.basename(d)]).filter(d => JSON.parse(fs.readFileSync(path.join(d, 'problem.json'), 'utf8')).answer.parts.some(p => 'grading' in p)).map(d => path.basename(d)));
const nIn = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).problems.filter(e => e.in).length;
ok(GRADED.size > 0 && GRADED.size === nIn, `自動採点のある問題を数え落としていない（${GRADED.size}・${nIn}）`);
// 数値の欄（約{値|桁}）で、前の指定で正解だった値（1つ下の桁までの全部）が、今の指定でも正解になるか
const gradingWidens = (from, to) => {
  const [a, b] = [from, to].map(s => { const f = parseSpec(s).parts.flatMap(p => p.fields); return f.length === 1 && f[0].kind === 'approx' ? f[0] : null; });
  if (!a || !b || a.unit !== b.unit || a.sig !== b.sig || !(a.value > 0)) return false;
  const u = 10 ** (Math.floor(Math.log10(a.value)) - a.sig), n0 = Math.round(a.value / u);
  const hit = (f, n) => checkField(f, { mode: 'plain', text: String(+(n * u).toPrecision(a.sig + 2)) }).ok;
  let seen = 0;
  for (let n = n0 - 30; n <= n0 + 30; n++) if (hit(a, n)) { seen++; if (!hit(b, n)) return false; }
  return seen > 0;
};
const keepsCorrect = (id, r) => {
  const parts = JSON.parse(fs.readFileSync(path.join(dirs.find(d => path.basename(d) === id), 'problem.json'), 'utf8')).answer.parts;
  return Array.isArray(r.grading) && r.grading.length > 0 && r.grading.every(g => parts.find(p => p.id === g.part)?.grading === g.to && gradingWidens(g.from, g.to));
};
ok(gradingWidens('約{105.5|3} [g]', '約{105.45|3} [g]') && !gradingWidens('約{105.5|3} [g]', '約{105|3} [g]') && !gradingWidens('約{105.5|3} [g]', '約{105.45|3} [kg]') && !gradingWidens('語{Na}', '語{K}'),
  '採点の指定の変更で、前の正解が不正解になるものを見逃さない');
for (const [id, r] of Object.entries(REV)) {
  ok(G.ids.includes(id) && r.from !== r.to && r.reason && r.date, `${id}：台帳に基準・今のハッシュ・理由・日付がある`);
  // 問いと答えが同じ改訂だけが、学習履歴をそのまま引き継ぐ
  // 例外：答えの欄の誤りだけを直したもの。履歴を残すと利用者が決めた記録があり、自動採点がないか、
  //       採点の指定を直しても、前に正解だった値がすべて今も正解になる問題に限る
  const textOnly = r.answer_changed === true && r.kind === 'error' && r.fields.includes('answer') && !r.fields.some(f => ['format', 'level'].includes(f))
    && r.history_decision?.by === 'user' && !!r.history_decision.date && !!r.history_decision.note && (!GRADED.has(id) || keepsCorrect(id, r));
  ok(r.history === 'keep' ? textOnly || (r.answer_changed === false && !r.fields.some(f => ['answer', 'format', 'level'].includes(f))) : r.history === 'reset', `${id}：学習履歴の扱いが改訂の中身と合う`);
  ok(r.by !== 'ai' || r.human === null, `${id}：AI の改訂を人の確認済みにしていない`);
}

for (const [id, r] of Object.entries(GONE)) {
  const n = dirs.find(d => path.basename(d) === r.to), p = n && JSON.parse(fs.readFileSync(path.join(n, 'problem.json'), 'utf8'));
  ok(G.ids.includes(id) && !G.ids.includes(r.to) && p && p.quality.status === 'published', `${id} → ${r.to}：新しい問いは、前に使っていない ID で出ている`);
  ok(r.history === 'reset' && r.history_decision?.by === 'user' && r.reason && r.date, `${id}：理由・日付と、履歴を引き継がないと決めた記録がある`);
  ok(r.by !== 'ai' || (r.human === null && !p.quality.checks.human && !p.quality.verified), `${r.to}：AI の作り直しを人の確認済みにしていない`);
}

for (const [id, r] of Object.entries(NEW)) {
  const n = dirs.find(d => path.basename(d) === id), p = n && JSON.parse(fs.readFileSync(path.join(n, 'problem.json'), 'utf8'));
  ok(!G.ids.includes(id) && p && r.reason && r.date, `${id}：足した問題は、前に使っていない ID で、理由と日付がある`);
  ok(r.by !== 'ai' || (r.human === null && !p.quality.checks.human && !p.quality.verified), `${id}：AI が足した問題を人の確認済みにしていない`);
}

// 2. 問題 ID の一覧が同じ（作り直した問題は、前の ID が消えて新しい ID が出る。足した問題は台帳の added）
const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8'));
ok(JSON.stringify(idx.problems.map(e => e.id)) === JSON.stringify([...G.ids.filter(id => !GONE[id]), ...ADDED].sort()), '問題 ID の一覧と並びが作業前と同じか、台帳どおり');

// 3. 本体：x 以外は作業前と同じ。x は explain.json のある問題だけ
const bodies = {};
for (const f of fs.readdirSync(path.join(root, 'data')).filter(f => /^f-.*\.json$/.test(f))) Object.assign(bodies, JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8')));
delete bodies._meta;
const withX = Object.keys(bodies).filter(id => bodies[id].x).sort();
const explains = dirs.filter(d => fs.existsSync(path.join(d, 'explain.json'))).map(d => path.basename(d)).sort();
ok(JSON.stringify(withX) === JSON.stringify(explains) && explains.length >= 2, `本体の x は explain.json のある問題だけ（${withX.join('・')}）`);
ok(LEDGER.choices.history === 'keep' && LEDGER.choices.human === null && Object.keys(LEDGER.choices.from).every(id => bodies[id]), '選択肢の改訂の台帳：履歴は残す、人の確認は空、どれも今ある問題');
// 図だけを直した問題：problem.json は変えない。図の版（ファイルの中身のハッシュ）が本体に入るので、本体のハッシュを台帳で受ける
const FIGS = LEDGER.figures;
for (const [id, f] of Object.entries(FIGS)) {
  const p = dirs.find(z => path.basename(z) === id);
  ok(p && !REV[id] && f.reason && f.date && f.from !== f.to && sha(fs.readFileSync(path.join(p, f.file))) === f.to, `${id}：図の台帳に前後のハッシュ・理由・日付があり、今の図と合う`);
  ok(f.history === 'keep' && f.by === 'ai' && f.human === null, `${id}：図の改訂は学習履歴を残し、人の確認は空`);
}
let bodySame = 0, bodyDiff = [];
for (const [id, b] of Object.entries(bodies)) {
  if (ADDED.includes(id)) continue;
  const { x, ...rest } = b;
  const ch0 = LEDGER.choices.from[id];
  if (ch0) {   // 誤答の選択肢だけを直した問題：正解と欄の数は同じ。前の選択肢にもどすと、本体は前と 1 バイトも違わない
    ok(b.ch && b.ch.length === ch0.length && b.ch.every((f, k) => (f === null) === (ch0[k] === null) && (f === null || f[0] === ch0[k][0])) && canon(b.ch) !== canon(ch0), `${id}：選択肢は誤答だけが変わっている`);
    rest.ch = ch0;
  }
  if (sha(canon(rest)) === ((REV[id] || FIGS[id])?.body_to || G.body[id])) bodySame++; else bodyDiff.push(id);
}
ok(bodySame === 1861 - Object.keys(GONE).length, `本体の x 以外（問題文・答え・解説・図・採点）が、作り直した問題のほかはすべて作業前と同じか、台帳どおり（違う：${bodyDiff.slice(0, 5)}）`);

// 4. 補足のデータ：AI 作成で、人・専門家の確認は空
for (const id of explains) {
  const d = dirs.find(z => path.basename(z) === id);
  const x = JSON.parse(fs.readFileSync(path.join(d, 'explain.json'), 'utf8'));
  ok(x.provenance.by === 'ai' && x.qa.human === null && x.qa.expert === null, `${id}：AI 作成、人・専門家の確認は空のまま`);
  ok(bodies[id].x.prov.by === 'ai' && bodies[id].x.qa.human === null, `${id}：本体の x にも出所と確認状態がある`);
}

// 5. 表示（explainHTML）
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const H = { esc, formatSolution: (s) => `[解説]${s}`, concept: (id) => ({ 'acid-base': '酸と塩基' }[id]), law: (id) => ({ neutralization: '中和の量的関係' }[id]), problem: (id) => (id === 'THE-ACB-007' ? '二段階の中和滴定' : ''), figure: (r) => `<figure data-fig="${r}"></figure>` };
const b3 = bodies['THE-ACB-003'];
const html = explainHTML(b3.x, b3, H);
const order = html.match(/data-sections="([^"]+)"/)[1].split(' ');
ok(order.join(' ') === order.slice().sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).join(' '), `部品は決まった順に並ぶ（${order.join(' ')}）`);
ok(html.includes(`[解説]${b3.s}`) && (html.match(/\[解説\]/g) || []).length === 1, 'もとの解説を、変えずに 1 回だけ「解き方」に出す');
ok(html.includes('補足：AI 作成・人の確認はまだ') && (html.match(/AI 作成/g) || []).length === 1, 'AI 作成・未確認の表示が 1 回だけ');
ok(['問題の整理', '使用する法則', '解法の選択理由', '解き方', '検算', '誤答の原因', '関連'].every(t => html.includes(t)), '部品の見出し');
ok(/<details class="xp-sec xp-check" open>/.test(html) && /<details class="xp-sec xp-pitfalls" open>/.test(html), '検算・誤答の原因は開閉式で、初めは開いている');
ok(html.includes('href="#law=neutralization"') && html.includes('href="#ids=THE-ACB-007"') && html.includes('二段階の中和滴定'), '法則・関連の問題へのリンク');
ok(html.includes('逆に代入') && html.includes('桁') && html.includes('答えとの照合'), '検算の種類の名前');
ok(!html.includes('href="#calc'), 'A5 の判断どおり、計算ワークベンチへの案内は出さない');
// 核となる考え方は、解法の選択理由のあとに 1 回
const kb = { ...b3, k: '<b>考え方</b>' };
const hk = explainHTML(b3.x, kb, H);
ok((hk.match(/核となる考え方/g) || []).length === 1 && hk.indexOf('核となる考え方') > hk.indexOf('解法の選択理由') && hk.indexOf('核となる考え方') < hk.indexOf('[解説]'), '核となる考え方は解法の選択理由と解き方のあいだに 1 回');
// steps の無い補足でも、もとの解説は必ず出る
const noSteps = { ...b3.x, sec: b3.x.sec.filter(s => s.t !== 'steps') };
ok(explainHTML(noSteps, b3, H).includes(`[解説]${b3.s}`), 'steps の部品が無くても、もとの解説は「解き方」として出る');
// 人の確認が付いたら AI の表示を消す（AI は付けない。表示の決まりだけ確かめる）
ok(!explainHTML({ ...b3.x, qa: { human: { by: '確認者', date: '2027-01-01' }, expert: null } }, b3, H).includes('AI 作成'), '人の確認があれば「人の確認はまだ」は出さない');
ok(Object.keys(TITLE).length === ORDER.length, 'すべての部品に見出しがある');
const h16 = explainHTML(bodies['INO-PPT-016'].x, bodies['INO-PPT-016'], H);
ok(h16.includes('もれ・重なり') && h16.includes('#zukan=ions/Zn%5E2%2B') && h16.includes('必要な基礎知識'), 'INO-PPT-016：もれ・重なりの検算、図鑑へのリンク、基礎知識');

console.log(`explain.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
