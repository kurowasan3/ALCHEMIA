// 問題の内容の版と学習記録の整合性（v0.8.3。js/revisions.js・tools/check_revisions.py・store.js の版つきの合わせ方）
//   node tests/revisions.test.mjs
// Lemma v0.70.14 の tests/revisions.test.mjs を移植（解法の習熟度とサーバー側の確認は ALCHEMIA に無いので除いた）
//   1. 軽微な修正（版が変わらない）では、過去の学習記録がそのまま使われる
//   2. 本質的な改題では、旧版の記録が新しい問題の正答率・解いた回数・「済」に使われない（記録は消えない）
//   3. ブックマークが消えない（版で分けない・合わせても消えない）
//   4. 旧版の復習スケジュールが引き継がれない（復習の対象にならない・新しく解くと復習を初めから始める）
//   5. 古い版（版の印 v の無い）の記録を読める（移行・点検・バックアップ）
//   6. 2台の記録をどちらの向きに合わせても同じ
//   7. オフラインで解いた後の同期で記録が壊れない（版の違う復習状態の合わせ方）
//   ほか：実データの台帳（content/revisions.json）と data/index.json の版が一致する・台帳の点検ツールが未分類の変更で失敗する
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { currentView, archivedOf, isCurrentLog, currentStat, logTag, statTag, epochOf } from '../js/revisions.js';
import { review, retrievability } from '../js/scheduler.js';
import * as ST from '../js/store.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ' + m); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const D = 86400000;
const now = Date.UTC(2026, 11, 20);
const RS = Date.UTC(2026, 11, 12, 8, 24, 22);   // 改題の公開時刻

// 架空の問題：r1・r2 は改題した問題（版 2）、a1〜a3 は改題していない問題（版 1）
const E = new Map([
  ['r1', { id: 'r1', f: 'f1', lv: 3, ep: 2, rs: RS }], ['r2', { id: 'r2', f: 'f1', lv: 3, ep: 2, rs: RS }],
  ['a1', { id: 'a1', f: 'f1', lv: 3 }], ['a2', { id: 'a2', f: 'f2', lv: 3 }], ['a3', { id: 'a3', f: 'f2', lv: 3 }],
]);
// アプリの recordResult と同じ書き方で記録を作る
function answer(s, pid, g, t, { legacy = false } = {}) {
  const e = E.get(pid);
  if (legacy) {   // v0.8.2 までのアプリの書き方（版の印なし・旧版の状態をそのまま続ける）
    s.pstat[pid] = review(s.pstat[pid], g, t);
    s.problems[pid] = { last: t, n: ((s.problems[pid] || {}).n || 0) + 1 };
    s.log.push({ p: pid, t, g });
  } else {
    s.pstat[pid] = { ...review(currentStat(s.pstat[pid], e), g, t), ...statTag(e) };
    s.problems[pid] = { last: t, n: ((s.problems[pid] || {}).n || 0) + 1, ...statTag(e) };
    s.log.push({ p: pid, t, g, ...logTag(e) });
  }
  s.log.sort((x, y) => x.t - y.t);
  return s;
}
const fresh = () => ({ ...ST.freshState(), log: [], pstat: {}, problems: {}, bookmarks: {} });

// ---------------------------------------------------------------- 1. 軽微な修正
{
  // 版 1 の問題（軽微な修正は版を変えない）：v の無い古い記録も v:1 の記録も今の版
  const s = fresh();
  answer(s, 'a1', 4, RS - 10 * D, { legacy: true });
  answer(s, 'a1', 3, RS + 2 * D);
  const v = currentView(s, E);
  ok(v.log.filter(l => l.p === 'a1').length === 2, '1. 軽微な修正：改題前後の記録がすべて残って使われる');
  ok(v.pstat.a1 === s.pstat.a1 && v.problems.a1.n === 2, '1. 軽微な修正：復習状態・解いた回数はそのまま');
  ok(currentView(s, new Map([['a1', E.get('a1')]])) === s, '1. 改題した問題が無ければ記録をそのまま返す（作り直さない）');
  ok(archivedOf(s, E.get('a1')) === null, '1. 改題していない問題に旧版の注記は出ない');
}

// ---------------------------------------------------------------- 2. 本質的な改題
{
  const s = fresh();
  for (let i = 0; i < 4; i++) answer(s, 'r1', 4, RS - (20 - i) * D, { legacy: true });   // 旧版で4回完答
  answer(s, 'r2', 4, RS - 5 * D, { legacy: true });
  const before = clone(s);
  const v = currentView(s, E);
  ok(!v.log.some(l => l.p === 'r1' || l.p === 'r2'), '2. 本質的な改題：旧版の解答の記録は見かけの記録に入らない');
  ok(!v.pstat.r1 && !v.problems.r1, '2. 旧版の復習状態・解いた回数も使わない');
  ok(JSON.stringify(s) === JSON.stringify(before), '2. 保存されている記録は書きかえない（消さない）');
  const ar = archivedOf(s, E.get('r1'));
  ok(ar && ar.count === 4 && ar.since === RS && ar.epoch === 2, '2. 旧版の記録の数と改題の時刻が分かる（画面の注記）');
  const fullN = (st) => st.log.filter(l => l.g >= 3).length;
  ok(fullN(s) === 5 && fullN(v) === 0, '2. 完答の数に旧版の記録を数えない（保存上は残る）');
  ok(!v.problems.r1 && !v.problems.r2, '2. 「済」の印も旧版の記録では付かない（未着手に戻る）');
  // 新しい問題を解くと、その記録だけが数えられる
  answer(s, 'r1', 2, RS + 1 * D);
  const v2 = currentView(s, E);
  ok(v2.log.filter(l => l.p === 'r1').length === 1 && v2.problems.r1.n === 1, '2. 改題後の記録だけを数える（解いた回数は 1）');
  ok(s.problems.r1.n === 5, '2. 保存上の解いた回数は減らさない（同期サーバーが減らす書き込みを拒むため）');
  ok(v2.log.filter(l => l.p === 'r1').pop().g === 2, '2. 最後の結果は改題後の記録');
  // 版は時刻ではなく印 v で決める：v の無い記録（v0.8.2 までのアプリ）は、改題の時刻より後でも旧版
  ok(!isCurrentLog({ p: 'r1', t: RS + 1 }, E.get('r1')) && !isCurrentLog({ p: 'r1', t: RS - 1 }, E.get('r1')), '2. 版の印の無い記録は、改題の時刻の前後によらず旧版');
  ok(!isCurrentLog({ p: 'r1', t: RS + D, v: 1 }, E.get('r1')) && isCurrentLog({ p: 'r1', t: RS - D, v: 2 }, E.get('r1')), '2. 版の印 v で決める（時刻は見ない）');
}

// ---------------------------------------------------------------- 3. ブックマーク
{
  const s = fresh();
  s.bookmarks = { r1: { on: true, t: RS - 3 * D }, a1: { on: true, t: RS - 2 * D }, a2: { on: false, t: RS - D } };
  answer(s, 'r1', 4, RS - 4 * D, { legacy: true });
  const v = currentView(s, E);
  ok(JSON.stringify(v.bookmarks) === JSON.stringify(s.bookmarks), '3. 改題した問題のブックマークも見かけの記録に残る');
  const other = clone(s); other.bookmarks.a3 = { on: true, t: RS + D };
  const m = ST.mergeState(clone(s), other);
  ok(m.bookmarks.r1.on && m.bookmarks.a1.on && m.bookmarks.a3.on && m.bookmarks.a2.on === false, '3. 合わせてもブックマーク（外した印も）が消えない');
}

// ---------------------------------------------------------------- 4. 復習スケジュール
{
  const s = fresh();
  answer(s, 'r1', 1, RS - 30 * D, { legacy: true });   // 旧版で解けず → とっくに復習の時期
  answer(s, 'a1', 1, RS - 30 * D, { legacy: true });
  const due = (st) => Object.keys(st.pstat).filter(k => retrievability(st.pstat[k], now) < 0.9);
  ok(due(s).includes('r1'), '（前提）保存されている旧版の復習状態は復習の時期');
  const v = currentView(s, E);
  ok(!due(v).includes('r1') && due(v).includes('a1'), '4. 旧版の復習状態は復習の対象にしない（改題していない問題は対象のまま）');
  ok(currentStat(s.pstat.r1, E.get('r1')) === undefined, '4. 書きこむ前の復習状態は「まだ無い」とみなす');
  const old = s.pstat.r1;
  answer(s, 'r1', 4, RS + 2 * D);
  const expect = { ...review(undefined, 4, RS + 2 * D), v: 2 };
  ok(JSON.stringify(s.pstat.r1) === JSON.stringify(expect), '4. 新しく解くと復習を初めから始める（旧版の S・reps を続けない）');
  ok(s.pstat.r1.reps === 1 && old.reps === 1 && s.pstat.r1.last > old.last, '4. 復習状態の時刻は進む（サーバーの「時刻を戻さない」規則に合う）');
  // 再採点（regrade）：前の状態は「今の版の」状態から計算し直す
  const prev = currentStat(s.pstat.r1, E.get('r1'));
  ok(prev && prev.v === 2, '4. 改題後の復習状態は今の版として扱う');
}

// ---------------------------------------------------------------- 5. 古い版の記録を読める
{
  // v0.8.2 までの形（版の印なし）の記録を、移行・点検・バックアップの読み込みに通す
  const s = fresh();
  answer(s, 'r1', 3, RS - 10 * D, { legacy: true });
  answer(s, 'a1', 4, RS - 9 * D, { legacy: true });
  const m = ST.migrate(clone(s));
  ok(m.state.log.length === 2 && !m.newer, '5. 版の印の無い記録を移行できる');
  const rep = ST.audit(m.state, { problemIds: new Set(E.keys()), now });
  ok(rep.errors.length === 0, '5. 点検で誤りにならない');
  // 新しい形（版の印あり）も点検・バックアップを通る
  answer(m.state, 'r1', 4, RS + D);
  const rep2 = ST.audit(m.state, { problemIds: new Set(E.keys()), now });
  ok(rep2.errors.length === 0, '5. 版の印 v のある記録も点検で誤りにならない');
  const bk = ST.makeBackup(m.state, 'test', now);
  const back = ST.readBackup(JSON.parse(JSON.stringify(bk)), { now });
  ok(back.state.log.some(l => l.v === 2) && back.state.pstat.r1.v === 2 && back.state.problems.r1.v === 2, '5. バックアップに版の印が残る');
  // schema 1 の記録（v0.1）も読める（版の印は無い）
  const s1 = { schema: 1, log: [{ p: 'r1', t: RS - 40 * D, g: 4 }], problems: { r1: { last: RS - 40 * D, n: 1 } }, pstat: {}, practice: { size: 6 } };
  const m1 = ST.migrate(s1);
  ok(currentView(m1.state, E).log.length === 0, '5. schema 1 の古い記録も読め、旧版として扱われる');
}

// ---------------------------------------------------------------- 6. Web と iOS（同じ記録から同じ結果）
{
  // 2台は同じ js/revisions.js と同じ data/index.json の版を使う。
  // 同じ記録なら同じ見かけの記録になり、2台の記録はどちらの向きに合わせても同じ見かけの記録になる
  const web = fresh(), ios = fresh();
  answer(web, 'r1', 4, RS - 10 * D, { legacy: true }); answer(ios, 'r1', 4, RS - 10 * D, { legacy: true });
  answer(web, 'r1', 2, RS + 1 * D);
  answer(ios, 'r1', 4, RS + 3 * D);
  answer(ios, 'a2', 3, RS + 4 * D);
  const a = ST.mergeState(clone(web), clone(ios)), b = ST.mergeState(clone(ios), clone(web));
  const va = currentView(a, E), vb = currentView(b, E);
  ok(JSON.stringify(va.log) === JSON.stringify(vb.log), '6. 合わせる向きによらず同じ解答の記録');
  ok(JSON.stringify(va.problems.r1) === JSON.stringify(vb.problems.r1) && va.problems.r1.n === 2, '6. 合わせる向きによらず今の版の解いた回数が同じ（2回）');
  ok(va.pstat.r1 && vb.pstat.r1 && va.pstat.r1.v === 2 && vb.pstat.r1.v === 2, '6. どちらの向きでも復習状態は今の版のもの');
  ok(JSON.stringify(currentView(clone(a), E)) === JSON.stringify(va), '6. 同じ記録から何度作っても同じ');
}

// ---------------------------------------------------------------- 7. オフライン後の同期
{
  // 端末A：オフラインのまま新しいアプリで改題後の問題を解く（版 2 の復習状態）
  // 端末B：更新前の古いアプリのまま、旧版の復習状態を持っている（版の印なし。改題前に解いた）
  const base = fresh();
  answer(base, 'r1', 3, RS - 20 * D, { legacy: true });
  const A = clone(base), B = clone(base);
  answer(A, 'r1', 1, RS + 5 * D);                 // オフライン中に解けず
  answer(B, 'a1', 4, RS + 6 * D, { legacy: true }); // 古いアプリで別の問題
  const m1 = ST.mergeState(clone(A), clone(B)), m2 = ST.mergeState(clone(B), clone(A));
  for (const [m, name] of [[m1, 'A←B'], [m2, 'B←A']]) {
    ok(m.pstat.r1.v === 2 && m.pstat.r1.reps === 1, `7. ${name}：版の違う復習状態は新しい版を採る（旧版の続きとして計算し直さない）`);
    ok(m.problems.r1.v === 2 && m.problems.r1.n === 2, `7. ${name}：解いた回数の版の印が残り、回数は減らない`);
    ok(m.log.length === 3 && m.log.some(l => l.p === 'r1' && l.v === 2), `7. ${name}：解答の記録はすべて残り、版の印も残る`);
    ok(ST.audit(m, { problemIds: new Set(E.keys()), now }).errors.length === 0, `7. ${name}：合わせた記録が点検を通る`);
  }
  // 同じ版どうしで計算し直すときも版の印を残す
  const P = fresh(), Q = fresh();
  answer(P, 'r1', 3, RS + 1 * D); const Q0 = clone(P);
  answer(P, 'r1', 4, RS + 3 * D);
  Object.assign(Q, clone(Q0)); answer(Q, 'r1', 2, RS + 2 * D);
  const pm = ST.mergePstat(P.pstat, Q.pstat, ST.mergeState(clone(P), clone(Q)).log);
  ok(pm.r1.v === 2, '7. 同じ版の復習状態を計算し直しても版の印が残る');
}

// ---------------------------------------------------------------- 実データ：台帳と data/index.json
{
  const led = JSON.parse(fs.readFileSync(path.join(root, 'content/revisions.json'), 'utf8'));
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8'));
  const byId = new Map(idx.problems.map(e => [e.id, e]));
  const majors = Object.entries(led.problems).filter(([, r]) => r.epoch > 1);
  ok(majors.length > 0 && majors.every(([id, r]) => !byId.has(id) || (byId.get(id).ep === r.epoch && byId.get(id).rs === Date.parse(r.since))), 'data/index.json の版 ep・時刻 rs が台帳と一致');
  ok(idx.problems.filter(e => e.ep).length === majors.filter(([id]) => byId.has(id)).length, '台帳で改題した問題だけに版が付く');
  ok(idx.problems.every(e => epochOf(e) >= 1), 'すべての問題の版が 1 以上');
  // v0.8.3：類題点検で C と判定して作り直した 376 問（docs/ruidai-c-rewrite-2026-12-31.md）が本質的な改題として記録されている
  const b1 = majors.filter(([, r]) => r.history.some(h => h.level === 'major' && h.at === '2026-12-31T06:31:26Z'));
  ok(b1.length === 376, `2026-12-31 に作り直した 376 問が本質的な改題として記録されている（${b1.length}問）`);
}

// ---------------------------------------------------------------- 台帳の点検ツール（tools/check_revisions.py）
{
  const py = process.env.PYTHON || 'python3';
  const run = (args, cwd) => { try { return { code: 0, out: execFileSync(py, [path.join(root, 'tools/check_revisions.py'), ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }) }; } catch (x) { return { code: x.status, out: String(x.stdout || '') + String(x.stderr || '') }; } };
  ok(run([], root).code === 0, '台帳が今の問題データと一致する（CI）');
  // 一時的な複製で：内容を変えると失敗し、minor・major で記録すると通る
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alchemia-rev-'));
  fs.mkdirSync(path.join(tmp, 'content/problems'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'tools'), { recursive: true });
  fs.copyFileSync(path.join(root, 'tools/check_revisions.py'), path.join(tmp, 'tools/check_revisions.py'));
  const probs = [{ id: 'z1', statement: { blocks: [{ type: 'text', tex: 'A' }] }, answer: { parts: [{ tex: '1' }] }, figures: [] }, { id: 'z2', statement: { blocks: [{ type: 'text', tex: 'B' }] }, answer: { parts: [{ tex: '2' }] }, figures: [] }];
  const write = () => {
    fs.rmSync(path.join(tmp, 'content/problems'), { recursive: true, force: true });
    for (const p of probs) { const d = path.join(tmp, 'content/problems/X', p.id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'problem.json'), JSON.stringify(p)); }
  };
  write();
  const tr = (args) => { try { return { code: 0, out: execFileSync(py, [path.join(tmp, 'tools/check_revisions.py'), ...args], { encoding: 'utf8', stdio: 'pipe' }) }; } catch (x) { return { code: x.status, out: String(x.stdout || '') + String(x.stderr || '') }; } };
  ok(tr(['--init']).code === 0 && tr([]).code === 0, '台帳を作ると点検が通る');
  probs[0].statement.blocks[0].tex = 'A（誤字を直した）'; write();
  ok(tr([]).code === 1, '内容が変わって未分類なら点検が失敗する');
  ok(tr(['--record', 'minor', 'z1']).code !== 0, '理由の無い記録は断る');
  ok(tr(['--record', 'minor', 'z1', '--reason', '誤字']).code === 0 && tr([]).code === 0, '軽微な修正として記録すると通る');
  let L = JSON.parse(fs.readFileSync(path.join(tmp, 'content/revisions.json'), 'utf8'));
  ok(L.problems.z1.epoch === 1 && !('since' in L.problems.z1), '軽微な修正では版が変わらない');
  probs[1].answer.parts[0].tex = '3'; write();
  ok(tr(['--record', 'major', 'z2', '--reason', '答えの変更', '--at', '2026-12-13T00:00:00Z']).code === 0 && tr([]).code === 0, '本質的な改題として記録すると通る');
  L = JSON.parse(fs.readFileSync(path.join(tmp, 'content/revisions.json'), 'utf8'));
  ok(L.problems.z2.epoch === 2 && L.problems.z2.since === '2026-12-13T00:00:00Z', '本質的な改題で版が 2 になり、時刻が記録される');
  probs.push({ id: 'z3', statement: { blocks: [{ type: 'text', tex: 'C' }] }, answer: { parts: [{ tex: '4' }] }, figures: [] }); write();
  ok(tr([]).code === 1 && tr(['--record', 'new', 'z3']).code === 0 && tr([]).code === 0, '新しい問題は台帳に載せるまで点検が失敗する');
  probs.pop(); write();
  ok(tr([]).code === 1, '台帳にある問題を消すと点検が失敗する（ID は消さず非公開にする）');
  // 図（SVG）の中身だけを描き直しても内容の変更として見つかる
  probs.push({ id: 'z3', statement: { blocks: [{ type: 'text', tex: 'C' }] }, answer: { parts: [{ tex: '4' }] }, figures: [] }); write();
  ok(tr([]).code === 0, '（前提）消した問題を戻すと点検が通る');
  fs.writeFileSync(path.join(tmp, 'content/problems/X/z1/q-fig.svg'), '<svg/>');
  ok(tr([]).code === 1, '図（SVG）だけを変えても点検が失敗する');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`revisions: ${pass} OK${fail ? `, ${fail} NG` : ''}`);
if (fail) process.exit(1);
