# ALCHEMIA データ仕様（v0.1）

正規データ `content/`（マスター）→ `tools/build_data.py` → アプリ用データ `data/`。アプリが読むのは `data/` だけ。
JSON Schema は `tools/schema/`、Schema で見られない関係の検査は `tools/validate_content.py`。

## ID の規則

| ID | 形 | 規則 |
| --- | --- | --- |
| 問題ID | `INO-PPT-001` | `<分野3字>-<単元略号3字>-<番号>`。一度使ったら変えない・再利用しない |
| 分野ID | `THE` `INO` `ORG` `POL` | 理論化学・無機化学・有機化学・高分子化合物 |
| 単元ID | `INO-08` | `taxonomy.json` で固定。使わなくなったら `retired` に残し、再利用しない |
| 概念ID・法則ID | `normal-force` `newton-2nd` | 英小文字とハイフン |
| 誤概念ID | `MC-EQ-STOP` | `MC-` で始まる英大文字 |
| 図ID | `q-setup` `a-forces` | 問題の中で一意。英小文字とハイフン |

## 問題（`content/problems/<分野>/<問題ID>/problem.json`、`alchemia.problem/1`）

| 項目 | 必須 | 内容 |
| --- | --- | --- |
| `id` `schema` `field` `unit` | ○ | 問題ID、`"alchemia.problem/1"`、分野ID、単元ID |
| `topic` `course` `minutes` | | テーマ、`化学基礎`／`化学`、想定時間（分） |
| `level` | ○ | 0=基礎 1=標準 2=入試基礎 3=入試標準 4=入試発展 5=化学探究 |
| `format` | ○ | 出題形式：`qa` 一問一答・`equation` 反応式補完・`compare` 比較・`condition` 条件判断・`pathway` 反応経路・`calc` 計算・`structure` 構造決定・`written` 記述ほか（複数可）。ホームの「形式ごとに演習」はこれで選ぶ |
| `examStyle` | | `common-test` `national-2nd` `private` `original` |
| `statement.blocks` | ○ | 本文（下の「ブロック」） |
| `figures` | ○ | 図の一覧（下の「図」）。無ければ `[]` |
| `answer.parts` | ○ | 小問ごとの答え `{id, tex, grading?, wrong?}`。小問が無い問題は `id: "main"` 1つ |
| `solutions` | ○ | `{id: "main"|"alt1"|"note", kind, blocks}`。別解・補足を足せる |
| `idea` | | 核となる考え方 `{tex}` |
| `zukan` | | 解いたあとに開く図鑑のページ `{page, key?, label?}`。page は `ions` `reactions` `organic` `tests` `polymers` `elements` `laws`、key はイオン（`Cu^2+`）・反応ID・化合物ID・高分子ID・元素記号・法則ID |
| `choices` | | 選択問題の選択肢。誤答の選択肢に `misconception` を付けると、選んだときに誤概念として記録できる（Phase 5） |
| `value` | | 頻出度 1=低 2=中 3=高（無いときは中）。演習で未着手の問題を選ぶとき、高いものほど先に選ばれやすい。問題画面に「頻出度」のチップ |
| `concepts` `laws` `misconceptions` | ○ | 概念・法則・誤概念の ID（無ければ `[]`） |
| `tags` `provenance` `quality` | ○ | `quality.status` は `draft`／`review`／`published`／`hidden`。アプリに出るのは `published` だけ |

### ブロック

```json
{"type": "text", "tex": "文章（LaTeX。$...$ が数式）"}
{"type": "figure", "ref": "図ID", "placement": "block | float-right | side-by-side"}
{"type": "parts", "items": [{"id": "1", "tex": "…", "figures": ["図ID"]}]}
```

並びがそのまま表示順。図の位置も、ブロックの位置で決まる（`order` を手で管理しない）。

### 入力用の答え（`answer.parts[].grading`）

1行に1小問（`(1) …`）、小問の中の複数の欄は ` ; ` で区切り、`ラベル：` で欄の名前を付ける（Lemma・CELESTIA と同じ）。化学で足した書き方：

| 書き方 | 入力 | 採点 |
| --- | --- | --- |
| `語{アンモニア\|NH3}` | 文字（化学式は入力中に下付き・上付きで表示） | `\|` で区切ったどれかと一致。全角半角・ひらがなカタカナ・空白・`^ { } _`・中黒・下付き上付き文字の違いは無視。大文字小文字は区別（Co と CO） |
| `選ぶ{塩酸\|硫酸\|硝酸}=2` | ボタンで1つ選ぶ | `=` の後は何番目か |
| `すべて選ぶ{A\|B\|C\|D}=1,3` | ボタンで複数選ぶ | 過不足なく選んだときだけ正解 |
| `並べる{HF\|HCl\|HBr}=3>2>1` | タップした順に並ぶ | `=` の後に正しい順の番号を `>` でつなぐ |
| `約{2.24\|3} [L]` | 数値（`1.2e-3`・`1.2×10^-3` も可） | `\|` の後の有効数字の桁で、最後の桁の ±0.55 まで正解（省略すると2桁） |
| `2` | 数（係数など） | 整数だけの答えは小さな欄・数字キーボードになる |
| `記述` | なし | 自己採点 |

選択肢・並べかえの札には `$\ce{…}$` の数式を書ける。化学式だけの札（`HCl` など）は自動で化学式として表示する。

### 反応式

文章中の反応式は KaTeX の mhchem で `$\ce{2Na + 2H2O -> 2NaOH + H2}$` と書く。2価以上の電荷は `^`（`Cu^2+`、`SO4^2-`）、1価は `Ag+`・`OH-`。
`tools/validate_content.py` が、矢印が1つで `+` か係数のある完全な式について、原子の数と電荷のつり合いを調べる（空欄 `\boxed`・一般式の R・重合度 n を含む式は調べない）。

## 図

```json
{"id": "a-product", "role": "answer", "kind": "structure", "format": "svg", "src": "a-product.svg",
 "alt": "生成物 X の構造式：ベンゼン環にヒドロキシ基が1つ", "caption": "…",
 "smiles": "Oc1ccccc1"}
```

| 項目 | 内容 |
| --- | --- |
| `role` | `question`（問題用）／`answer`（解答用）／`both`。**解答用の図は問題文から参照できない**（検査でエラー）。アプリは答え合わせまで表示もファイルの読み込みもしない |
| `kind` | `diagram` `structure`（構造式） `scheme`（反応経路） `apparatus`（装置） `graph` `table` `photo` |
| `format` | `svg`（標準）、`png`／`webp`（写真） |
| `src` | 問題フォルダ内のファイル名。Base64 の埋め込みは不可 |
| `alt` | 代替テキスト（必須。図が見えない人が問題を解けるように） |

### 構造式の図

図に `"smiles": "Oc1ccccc1"` を書くと，`tools/structgen.py` が RDKit で構造式の SVG（`src` のファイル）を作る。`*` は高分子の鎖が続く印（波線）になる。

### 手描き・AI 生成の SVG の決まり

- `viewBox` を付ける。`script`・`foreignObject`・`on*` 属性・外部参照・埋め込み画像は使わない（検査でエラー）
- 色は `currentColor`（明暗の設定に合わせて変わる）。色を直接指定した図はダークモードでも白い紙の上に出る

## 概念・法則・誤概念

| ファイル | 1件の形 |
| --- | --- |
| `concepts.json` | `{id, name, field, requires: [前提の概念], laws: [法則]}`（前提関係の循環は検査でエラー） |
| `laws.json` | `{id, name, tex, conditions, concepts, origin, basis?, derivation?}`。`origin` は `fundamental`／`empirical`／`derived`／`definition`。`derived` は `derivation`（1段ずつ）が必須、`fundamental`・`empirical` は `basis` が必須 |
| `misconceptions.json` | `{id, wrong, right, concepts, remedy: [補強問題の ID]}` |

## 図鑑のデータ（`content/chem/`）

| ファイル | 中身 |
| --- | --- |
| `ions.json` | `cations[{id, name, aq, flame, group}]`、`reagents[{id, name, ion}]`、`results[イオン][試薬] = {kind, f?, color?, eq?, note?, name?}`（kind：`ppt` 沈殿／`dissolve` 過剰で溶ける／`remain` 溶けない／`solution` 溶液の色が変わる／`none` 変化なし／`na` 扱わない）、`systematic`（系統分析の6段階）、`colors`・`flameColors` |
| `reactions.json` | `reactions[{id, unit, cat: gas｜industry｜reaction, title, eq｜steps[{eq, note}], total?, cond, type, gas?, note?}]`、`gases{化学式: {name, color, smell, nature, sol, collect, dry, test}}`、`types` |
| `organic.json` | `compounds[{id, name, cf: 示性式, smiles, cls}]`、`reactions[{id, from, to, reagent, type, eq?, note?, map}]`、`maps{aliphatic｜aromatic: {pos{化合物: [列, 行]}}}` |
| `tests.json` | `tests[{id, name, reagent, obs, target, scope: [対象の化合物], pos{化合物: 補足}, tri{…}, neg_note{…}}]`（scope のうち pos・tri 以外は陰性） |
| `polymers.json` | `polymers[{id, unit, name, abbr?, cls, monomers[{name, smiles}], poly, repeat?: SMILES(*), rf?: 繰り返し単位の式, bond?, heat?, props, uses}]` |
| `elements.json` | `elements[{z, sym, ja, mass, exam?, group, period, block, cat, conf, orbitals, shells, en, ie1, radius, state}]` |

## アプリ用データ（`data/`、`alchemia.data/1`）

| ファイル | 中身 |
| --- | --- |
| `index.json` | `format` `dataVersion` `levels` `subjects`（分野の並び）`fields`（単元）`problems`（一覧：`id f lv t th tg fm c m zk in ok`） |
| `f-<単元ID>.json` | 本文：`q a s k`（HTML）、`figs`（図の情報）、`in`（入力用の答え）、`zk` `choices` `laws` `alt`（別解） |
| `knowledge.json` | 概念・法則・誤概念 |
| `zukan.json` | 図鑑のデータ（content/chem/ をまとめたもの）。`struct` は構造式 SVG の場所 |
| `search.json` `collections.json` | 検索の索引（概念名・法則名も入る）、問題セット |
| `assets/<問題ID>/` | 図のファイル。名前に中身のハッシュ（`q-setup-35755270.svg`）が付くので、図を直すとキャッシュも入れ替わる |

選択式の選択肢は `content/choices.json`（`node tools/make_choices.mjs` が入力用の答えから作る。手で編集しない）。`{問題ID: {spec, f: [[正解, 誤答, 誤答, 誤答] | null, …]}}` で、`spec` が今の入力用の答えと違う問題は使わない。 2026-11-11 より後に足した問題の語句は、前からある問題の誤答には使わない。非表示の問題の語句は候補に残す（どちらも、前からある問題の選択肢を変えないため）。 誤答を手で決めたい欄は `content/distractors.json` の `items` に `{問題ID: {正解の先頭の書き方 または "@欄の番号"（数値の欄、0 から）: [誤答 3 つ]}}` で書く。採点で不正解にならない・重なる・当たる欄が無いときは生成が止まる。前からある問題の誤答を変えたら、`tests/golden/content-revisions.json` の `choices.from` に基準のときの選択肢を残す（検査が、正解と本体の残りが変わっていないことを確かめる）。

## 計算ワークベンチ（`content/calc/themes.json` → `data/calc.json`）

計算そのもの（入力の検査・単位・計算・計算過程）は `js/calc/` の純粋な関数で、データにはテーマの説明だけを書く。

| 項目 | 中身 |
| --- | --- |
| `domains[{id, name, desc, ready}]` | 領域（A 物質量・化学量論／B 酸・塩基／C 化学平衡／D 酸化還元・電気化学／E 熱化学／F 気体）。`ready: false` はホームに「これから追加する領域」として出るだけ |
| `themes[].id` `domain` `name` | テーマ |
| `tools` | このテーマのツールの ID（`js/calc/registry.js` の `TOOLS`。無い ID は tests/calc.test.mjs で失敗） |
| `goals[{text, tool}]` | 「何を求めたい？」の目的と、開くツール |
| `units` `tags` `concepts` `laws` | 関連する問題を探す手がかり（単元が合い、タグが 1 つ以上重なる問題）。法則は法則のページへのリンクにも使う |
| `cards[{deck, label}]` `zukan[{href, label}]` | 暗記カードのデッキ・図鑑へのリンク |
| `levels[{lv, text}]` | 難易度 0〜5 の段階で、このテーマで何ができればよいか（6 つそろえる） |
| `tech` | `fastest` 最短 `standard` 標準 `simplify` 簡略化 `mental` 暗算 `mistakes[]` 典型的なミス `approx` 近似 `alt` 別解 `patterns[]` 出題パターン（すべて必須。`$…$` で数式）。v0.5 から任意で `derive` 導出から解く・`ratio` 比例関係で解く・`system` 連立方程式で解く・`check` 検算（あるものだけ表示） |
| `basics[{term, text, adv?}]` | 任意（v0.5）。「基本の考え方」に出す用語と説明。`adv: true` は高校の範囲を超える内容として「発展」の印を付ける |

問題 → ワークベンチ（v0.5）：解いたあとのボタンは `#calc=テーマ/ツール?from=問題ID`。テーマは単元・タグ・法則から（`themesForEntry`）、ツールは法則・タグから（`toolForEntry`）選ぶ。ワークベンチは問題の本文のうち `q`（問題文）だけを `js/calc/extract.js` に渡し、`$…\,\mathrm{単位}$` の数値・地の文の「27 ℃」などの数値・`\ce{…}` の反応式・「H−H 436」のような結合エネルギーの並び・条件のことばを取り出す。解答 `a`・解説 `s` は読まない。データの形は変えていない（取り出しは表示のときに行う）。

問題 → ツールの対応表（schema `alchemia.calc-links/3`、v0.5.3、`content/calc/links.json` → `data/calc.json` の `links`）：`problems.{問題ID}: { support, tool?, category?, step?, expected?, note?, origin, auto_tool?, check?, qa }`。`support` は `full`（問題全体をツールで解ける）・`partial`（一部の段階だけ）・`concept_only`（考え方の確認だけ。ボタンは問題の数値を渡さない）・`unsupported`（ボタンを出さない。`tool` を書かない）。`origin` は `auto`・`curated-v0.5.1`・`audit-v0.5.3` など判断した版。`check` は正答の再現条件 `{ tool, vals, pick: {result|ask}, expect, why?, aw?, also?, fix? }`（tests/calc-links.test.mjs が有効数字で丸めて比べる）。`qa` は互いに独立した確認項目 `{ ai_audit: 版|null, reproduced: bool（= check がある）, human: null|記録, expert: null|記録 }`。AI は `human`・`expert` を埋めない。対応表にある問題（THE-04/08/10 の 201 問）は自動の対応を使わない（`linkForEntry`）。検査：`support` の値、`unsupported` にツールがないこと、`full` に `check` があること。

参照データ（`js/calc/refdata.js`）：`SOURCES`（出典）、`WATER_VP`（水の飽和蒸気圧 kPa、0〜100 ℃・5 ℃ ごと）、`FORMATION`（標準生成エンタルピー kJ/mol、物質は `化学式(状態)`）、`BOND`（平均結合エネルギー kJ/mol と出典）、`MOLECULE_BONDS`（分子 1 個の結合の内訳）。値を足すときは出典も足す。

学習記録 `state.calc`（schema 3）：`{ ツールID: { n（練習の回数）, ok（1 回で正解した回数）, u（計算に使った回数）, last, g: [最近 10 回の評価 1〜4], st?（復習状態。js/scheduler.js）, mark?（復習に追加した印） } }`。同期ではツールごとに `last` の新しい方を採り、回数は多い方。

本文の HTML では、図は `<figure class="pfig" data-fig="図ID"></figure>` の空の枠で、`js/problem/figures.js` が中身を入れる。

## 版は3つを分ける（Lemma と同じ）

| 版 | 場所 | いつ上げるか |
| --- | --- | --- |
| コードの版 | 各 JS の `FILE_VERSION`、CSS の `--alchemia-version`、`sw.js` の `VERSION` | アプリを更新したとき（食い違うと赤い警告） |
| データ形式の版 | `index.json` の `format` | `data/` の項目の意味を変えたとき |
| 学習記録の版 | localStorage `alchemia.v1` の `schema`（今は 3。`js/store.js` の `MIGRATIONS` に移行を足す） | 学習記録の形を変えたとき |

## 解説の補足（`explain.json`、Phase 1、v0.6.0）

設計は [explanation-visualization-design.md](explanation-visualization-design.md)。

- 置き場所：問題フォルダの `content/problems/<分野>/<問題ID>/explain.json`（任意）。`problem.json` は変えない。
- スキーマ：`tools/schema/explain.schema.json`（`alchemia.explain/1`）。
  - `base.sha256`：もとの問題（問題文・答え・解説）のハッシュ（`tools/content_lib.py` の `explain_base_hash`）。もとの問題が変わると検査がエラーにする（補足を見直してから更新する）。
  - `provenance.by`：`ai` か `human`。`qa.human`・`qa.expert`：人・専門家の確認。AI は書かない（`null` のまま）。
  - `rights.text`：`original`（この補足のために書いた）か `derived`（`note` に出典）。
  - `sections[]`：部品。`type` は `organize`（問題の整理）・`prereq`（必要な基礎知識）・`laws`（使用する法則）・`strategy`（解法の選択理由）・`figure`・`graph`・`derivation`（公式の導出）・`steps`（解き方。`from: "solution"` でもとの解説をそのまま出す）・`check`（検算）・`pitfalls`（誤答の原因）・`advanced`（発展）・`related`（関連）。どれも任意で、`part` で小問に結べる。
  - `check.items[].verify`：機械で確かめる式。`expr` と `expect`（`rel` の許容で一致）、または `answer`（小問 ID。入力用の答えの `{値|有効数字}` と、その桁数で一致）。式は数と + − × ÷ ** と括弧だけ。
  - `steps.tool`：計算ワークベンチへの案内。`content/calc/links.json` でその問題とその道具が結ばれているときだけ使える。
  - `figures[]`：図（段階 2 以降）。`component`＋`spec`＋`data`（数値の出所：`problem`・`model`・`ref:<SOURCES のキー>`）か、`smiles`（構造式）。
- 既存の問題の本文を直したとき：`tests/golden/phase1-baseline.json` は書きかえず、`tests/golden/content-revisions.json`（改訂の台帳）に、直す前後のハッシュ・種類・理由・答えを変えたか・学習記録の扱いを足す。人が確認するまで `human` は `null`。答えの欄を変えた改訂は、ふつう学習記録を引き継げない（`history: "keep"` にできない）。例外は、答えの欄の誤りだけを直し、履歴を残すと利用者が決めたとき。その場合は `answer_changed: true` とし、`history_decision`（`by: "user"`・日付・内容）を書く。自動採点のある問題では、さらに `grading`（小問ごとの `part`・`from`・`to`）を書き、前に正解だった値がすべて今も正解になること（数値の欄だけ）を検査が確かめる。
- 問いそのものを作り直したとき：同じ ID のまま中身を入れかえない（古い学習記録が、同期やバックアップの読み込みで新しい問いに付くため）。前の問題は中身を変えずに `quality.status` を `hidden` にし、新しい問いを新しい ID で足して、`tests/golden/content-revisions.json` の `replaced`（前の ID → `to`・日付・理由・`history: "reset"`・`history_decision`）に書く。前の ID の学習記録は消さない。
- 新しい問題を足したとき：使ったことのない ID で足し、同じ台帳の `added`（ID → 日付・理由・`by`・`human`）に書いて、`python3 tools/validate_content.py --write-golden` で ID の台帳を更新する。
- 数値の等式：`tools/check_arithmetic.py` が書かれた式を計算し直す。問題のない食い違いは `tools/arithmetic_allow.json` に理由をつけて足す。
- 検査：`tools/check_schema.py`（スキーマ）、`tools/validate_content.py`（id・base のずれ・参照・小問・反応式のつり合い・verify・答えとの一致・計算ワークベンチの案内・図の参照と出所・人の確認の欄）、`tests/explain_validator_test.py`（わざと壊した補足を見逃さないか）。
- 本体（`data/f-*.json`）：補足のある問題だけ `x = { sec: [...], prov: {by, created, model}, qa: {human, expert}, figs? }` を足す。ほかのキーは変わらない（`tests/explain.test.mjs` が作業前の基準 `tests/golden/phase1-baseline.json` と比べる）。
- 表示：`js/problem/explain.js`。部品を決まった順（整理 → 基礎知識 → 法則 → 方針 → 図 → グラフ → 解き方 → 検算 → 誤答 → 導出 → 発展 → 関連）に並べ、もとの解説は必ず「解き方」として 1 回出す。AI 作成で人の確認が無いときは「補足：AI 作成・人の確認はまだ」を 1 回出す。補足の無い問題は今までどおり。


## 計算して描く図（Phase 2、v0.7.0）

補足の `figures[]` に `component` を書くと、アプリが開いたときに計算して描く（画像ファイルは作らない）。

- 部品：`js/viz/render.js` の `COMPONENT_NAMES`（`titration`・`energy-distribution`）。検査（`tools/validate_content.py`）はこの名前の一覧を読む。
- 計算：`js/viz/models.js`（酸塩基の滴定・マクスウェル・ボルツマン分布）。描画：`js/calc/chart.js` の `plot`（計算ワークベンチと同じグラフエンジン。新しい描画エンジンは作っていない）。共通の部品は `js/viz/svg.js`。
- `titration` の `spec`：`analyte { name, label?, short?, C [mol/L], V [mL], steps }`、`titrant { name, C }`、`Vmax [mL]`、`compare?: [{ label, short?, steps }]`、`table?: [体積…]`。`steps` は強い段 `{ "strong": true }` を先に、弱い段は `{ "key": "<refdata の ACID_KA のキー>" }` か `{ "Ka", "src": "<SOURCES のキー>" }`。`data: "problem"` のとき、C・V は問題文・答え・解説に出てくる値でなければならない。
- `energy-distribution` の `spec`：`T [K]` の並び、`assumedT`（問題にない温度を例として使うとき `true`。図にも「仮定」と出る）、`Emax [kJ/mol]`（(a) の横軸）、`Ea: [{ E [kJ/mol], label }]`（問題の値）。
- 緩衝領域（v0.7.1）：その段の共役な酸と塩基の濃度比 r が 0.1 ≤ r ≤ 10。はじめの比 r₀ < 0.1 なら 0.1 になる体積から、0.1 ≤ r₀ ≤ 10 なら 0 mL から（`fromStart: true`）、r₀ > 10 ならその段の緩衝領域はない。境界は含み、計算の丸め（相対 10⁻⁹）は境界の上とみなす。描く範囲の終わりまでに 10 に届かなければ終わりで切る（`toEnd: true`）。多価の酸は段ごとに判定する（`js/viz/models.js` の `bufferInterval`・`bufferRegions`）。
- 表示：枠の幅（300〜560 px）で描き、幅が変わったら描き直す（`ResizeObserver`）。文字は画面の px のまま。色は `--viz-1`〜`--viz-4`（ライト・ダーク）に加えて、線の種類と点の形を系列ごとに変える。図ごとに「数値で見る」の表と、計算条件・出典の注を付ける。
- 検証：`tools/verify_viz_models.py`（mpmath による別アルゴリズムの計算 → `tests/golden/viz-models.json`）、`tests/viz.test.mjs`（独立実装・教科書の値・極限・次元・数値安定性・規格化・収支・描いた図と計算の一致・色の対比）。

## 共有の図と図鑑のデータの参照（Phase 3-1、v0.8.0）

- 共有の図：`content/figures/<id>.json`（スキーマ `tools/schema/figure.schema.json`、`alchemia.figure/1`）。`id`（`fig-…`、ファイル名と同じ）、`title`、`component`、`spec`（既定の値）、`data`（`model` か `ref:<出典>`。問題の値は使う側が上書きする）、`overridable`（上書きできる spec の項目）、`alt`、`caption?`、`provenance`、`rights`、`qa`。
- 補足の図から使う：`{ "id": "x-…", "use": "<共有の図の id>", "alt": "…", "spec": { 上書き }, "data": "problem" }`。上書きは `overridable` の項目だけ（項目ごとに丸ごと置きかえ）。`component` は書かない。
- 部品ごとの spec の項目は `js/viz/render.js` の `COMPONENT_SPEC_KEYS`。共有の図・補足の図とも、これにない項目は検査でエラー。
- 図鑑のデータの参照：spec の中の `{ "$chem": "<集まり>:<id>" }` を、ビルド時に図鑑の項目（と `ref`）に置きかえる。集まりは `reaction`・`gas`・`cation`・`reagent`・`ion-result`・`separation-step`・`compound`・`organic-reaction`・`polymer`・`test`・`element`（`tools/figlib.py` の `CHEM_COLLECTIONS`）。本体には解決した値が入るので、アプリは図鑑のデータを読まずに描ける。
- 品質の状態：**共有の図の `qa` と、使う問題の補足の `qa` は独立**。ビルドは共有の図の `{id, prov, qa}` を本体の `x.figs[<図>].shared` に別に入れ、補足の `x.qa` には混ぜない（共有の図が確認済みになっても、使う問題の補足は確認済みにならない）。
- 検査：`tools/validate_content.py`（ID・ファイル名・部品・spec の項目・`overridable`・`data`・`$chem` の参照先・`use` の参照先・上書きの範囲・qa の確認者・使われていない図は警告）、`tools/check_schema.py`。使っている問題の一覧：`python3 tools/figlib.py`（`--json`）。
- 今の共有の図：`fig-mb-energy-distribution`（THE-EQL-057 が活性化エネルギー `Ea` を上書きして使う）。
