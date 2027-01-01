// ALCHEMIA の検査をまとめて実行する（GitHub Actions でも同じものを実行）
//   node tests/run.mjs          データと単体テスト
//   node tests/run.mjs --e2e    ブラウザでの通し操作も（Playwright が必要）
// どれか1つでも失敗したら終了コード 1。
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const py = process.env.PYTHON || 'python3';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alchemia-'));

const steps = [
  ['正規データの Schema（問題・概念・法則・誤概念・問題セット）', py, ['tools/check_schema.py']],
  ['正規データの整合（ID の台帳・図の参照と漏れ・SVG の安全性・反応式のつり合い・図鑑のデータ・参照・単位）', py, ['tools/validate_content.py']],
  ['構造式の SVG が SMILES から作り直したものと同じ（RDKit があるとき）', py, ['tools/structgen.py', '--check']],
  ['content/ から data/ を作り直すと同じになる', py, ['-c', `
import filecmp, sys
from pathlib import Path
sys.path.insert(0, 'tools')
import build_data as BD
t = Path(${JSON.stringify(path.join(tmp, 'data'))})
BD.build('content', t)
def files(d):
    return sorted(str(p.relative_to(d)) for p in Path(d).rglob('*') if p.is_file())
a, b = files('data'), files(t)
ok = a == b
if not ok:
    print('ファイルの違い：', sorted(set(a) ^ set(b))[:10])
for f in a:
    if f in b and not filecmp.cmp(Path('data') / f, t / f, shallow=False):
        print('中身が違う：', f); ok = False
if not ok:
    print('→ python3 tools/build_data.py を実行して data/ を作り直してください')
sys.exit(0 if ok else 1)`]],
  ['選択式の選択肢（content/choices.json）が入力用の答えから作り直したものと同じ', 'node', ['tools/make_choices.mjs', '--check']],
  ['入力用の答え（読める・正解を入れると正解になる）', 'node', ['tools/check_answers.mjs', 'data']],
  ['すべての数式を KaTeX で描画できる', 'node', ['tools/check_katex.cjs']],
  ['自動採点の回帰テスト', 'node', ['tests/answer.test.mjs']],
  ['catalog.js の単体テスト（共通ビュー・図・概念・図鑑・出題形式・検索・問題セット）', 'node', ['tests/catalog.test.mjs']],
  ['計算ワークベンチの計算エンジン（数と有効数字・単位・化学式と反応式・既知の計算・境界値・答え合わせ・KaTeX・記録）', 'node', ['tests/calc.test.mjs']],
  ['問題 → 計算ツールの対応表（物質量・気体・熱化学 201 問の分類、full と工程ごとの正答をツールで再現）', 'node', ['tests/calc-links.test.mjs']],
  ['問題の内容の版（台帳と点検・改題前の学習記録を復習・統計に使わない。Lemma v0.70.14 から移植）', 'node', ['tests/revisions.test.mjs']],
  ['解説の補足（Phase 1）：既存の problem.json・本体・ID が作業前と同じ、補足の表示', 'node', ['tests/explain.test.mjs']],
  ['解説の補足の検査が誤りを見逃さない（わざと壊した補足 31 通り。Phase 2 の図の spec を含む）', py, ['tests/explain_validator_test.py']],
  ['G1・G2（量の種類・水溶液の物質量・はじめ／反応／残り）・H1 の回帰・H2（希釈の適用範囲）', 'node', ['tests/g1-g2.test.mjs']],
  ['A5 酸・塩基の接続監査の記録（166 問の判定・代表問題の計算・見つけた既存ツールの性質。画面は未変更）', 'node', ['tests/audit-a5.test.mjs']],
  ['計算エンジンと、別に Python で書いた計算（tools/verify_calc_independent.py）の照合（境界・分数・逆向き・単位）', 'node', ['tests/calc-independent.test.mjs']],
  ['図の計算モデルの独立検算（tools/verify_viz_models.py：多項式の根・mpmath 50 桁、緩衝領域の端は式で直接）を再計算して保存値と一致', py, ['tools/verify_viz_models.py', '--check']],
  ['模式図の共通部品（Phase 3-1）：化学式・電荷・反応式（図鑑の全反応式）・矢印・箱・文字の置き場・ID を使わない', 'node', ['tests/viz-svg.test.mjs']],
  ['共有の図（Phase 3-1）：上書きできる項目・参照先・$chem・共有の図の qa を補足の qa に引き継がない・使っている問題の一覧', py, ['tests/figlib_test.py']],
  ['緩衝領域の境界条件（はじめの比 < 0.1・0.1〜10・> 10、境界 0.1・10 とその直前・直後、多価の酸の段ごとの判定）', 'node', ['tests/viz-buffer.test.mjs']],
  ['図の計算モデルと図の部品（Phase 2）：独立実装・教科書の値・極限・次元・数値安定性・規格化・収支・グラフと計算の一致・色の対比', 'node', ['tests/viz.test.mjs']],
  ['計算トレーニング（47 テンプレート × 150 種：問題文の数値から独立に解き直した値で採点・KaTeX・記録の合わせ方）', 'node', ['tests/drill.test.mjs']],
  ['学習記録の保存・点検・バックアップ・移行の単体テスト', 'node', ['tests/store.test.mjs']],
  ['同期の単体テスト（記録の合わせ方・にせ Supabase との通信）', 'node', ['tests/sync.test.mjs']],
  ['すべての JS モジュールを読み込める（構文エラーがない）', 'node', ['tests/syntax.test.mjs']],
  ['配信用のフォルダ（dist/）を作れる（sw.js のファイル・問題の図が揃い、配信しないものが入らない）', py, ['tools/build_dist.py', path.join(tmp, 'dist')]],
];
if (process.argv.includes('--e2e')) steps.push(['ブラウザでの通し操作', 'node', ['tests/e2e.mjs']]);

let failed = 0;
for (const [name, cmd, args] of steps) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  const ok = r.status === 0;
  const out = ((r.stdout || '') + (r.stderr || '')).split('\n')
    .filter(l => l.trim() && !/No character metrics|UserWarning|warn\(msg\)/.test(l));
  console.log(`${ok ? '✓' : '✗'} ${name}（${((Date.now() - t0) / 1000).toFixed(1)}秒）`);
  if (!ok) {
    failed++;
    console.log(out.slice(-25).map(l => '    ' + l).join('\n') || `    ${r.error || '終了コード ' + r.status}`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} 件失敗しました` : '\nすべて通りました');
process.exitCode = failed ? 1 : 0;
