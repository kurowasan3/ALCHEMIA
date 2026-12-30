#!/usr/bin/env python3
"""直した問題の確認表（docs/content-revisions-review.html）を書き出す

    python3 tools/build_revision_review.py                 # docs/ に書き出す
    python3 tools/build_revision_review.py --standalone X  # KaTeX とフォントを中に入れ、1 ファイルで開ける版を X に書き出す

台帳 tests/golden/content-revisions.json の全問について、変更前後の変わった段落と理由を並べる。
変更前は git の BASE（v0.5.5 の内容のコミット）から読み、台帳の from・to のハッシュと照合する。
読むだけで、content/・data/・台帳は変えない。人の確認の記録もしない。
docs/ の版は数式を vendor/ の KaTeX で描くので、リポジトリの中に置いたままブラウザで開く。
"""
import base64, difflib, hashlib, json, re, subprocess, sys
from collections import Counter
from pathlib import Path
from latex_html import esc, render

ROOT = Path(__file__).resolve().parent.parent
BASE = 'bdec82a'
OUT = ROOT / 'docs' / 'content-revisions-review.html'
ON, OFF = '\ue000', '\ue001'
FIELD = {'THE': '理論', 'INO': '無機', 'ORG': '有機', 'POL': '高分子'}
LABEL = {'topic': '題', 'statement': '問題文', 'answer': '答え', 'solutions': '解説', 'idea': 'ねらい'}
MATH_ENV = r'(?:align|gather|equation|eqnarray)\*?'


def leaves(v, path=()):
    """JSON の中の文字列を (場所, 値) で全部出す"""
    if isinstance(v, dict):
        for k, x in v.items():
            yield from leaves(x, path + (k,))
    elif isinstance(v, list):
        for k, x in enumerate(v):
            yield from leaves(x, path + (x['id'] if isinstance(x, dict) and 'id' in x else k,))
    else:
        yield path, v


def math_end(s, i):
    """s[i] から始まる数式の終わり。数式でなければ None"""
    if s.startswith('\\[', i):
        return s.index('\\]', i) + 2
    m = re.compile(r'\\begin\{(' + MATH_ENV + r')\}').match(s, i)
    if m:
        end = '\\end{%s}' % m[1]
        return s.index(end, i) + len(end)
    if s[i] == '$':
        j, depth = i + 1, 0
        while s[j] != '$' or depth:
            if s[j] == '\\':
                j += 1
            elif s[j] in '{}':
                depth += 1 if s[j] == '{' else -1
            j += 1
        return j + 1


def tokens(s):
    """数式と命令は 1 つのかたまり、ほかは 1 文字ずつ"""
    out, i = [], 0
    cmd = re.compile(r'\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?(?:\{[^}]*\})?|\\[a-zA-Z]+\*?\s*\{?|\\.|[0-9.]+|[A-Za-z]+|\s+', re.S)
    while i < len(s):
        j = math_end(s, i)
        if j is None:
            m = cmd.match(s, i)
            j = m.end() if m else i + 1
        out.append(s[i:j])
        i = j
    return out


def paragraphs(s):
    """空行で段落に分ける（数式の中では分けない）"""
    out = ['']
    for t in tokens(s):
        if t.isspace() and t.count('\n') > 1:
            out.append('')
        else:
            out[-1] += t
    return [p for p in out if p.strip()]


def mark(a, b):
    """変わったかたまりを ON・OFF ではさむ"""
    x, y = tokens(a), tokens(b)
    ra, rb = [], []
    for op, i, j, k, l in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes():
        for out, part in ((ra, x[i:j]), (rb, y[k:l])):
            out += part if op == 'equal' or not part else [ON, *part, OFF]
    return ''.join(ra), ''.join(rb)


def html(src, tag):
    """HTML に直し、印を tag に置きかえる（要素の境目ではいったん閉じる）"""
    out, on = [], False
    for t in re.split(r'(<[a-zA-Z/][^>]*>|[\ue000\ue001])', render(src, {'id': '', 'unknown': set()})):
        if t in (ON, OFF):
            on = t == ON
        elif t:
            out.append(f'<{tag}>{t}</{tag}>' if on and t.strip() and not re.match(r'<[a-zA-Z/]', t) else t)
    return ''.join(out)


def label(path):
    name = LABEL.get(path[0], path[0])
    if path[0] == 'answer' and len(path) > 2:
        name += f'（{path[2]}）'
    if path[0] == 'solutions' and path[1] != 'main':
        name += f'（{path[1]}）'
    return name


def changes(p0, p1):
    a, b = dict(leaves(p0)), dict(leaves(p1))
    for path in list(dict.fromkeys([*a, *b])):
        if a.get(path) == b.get(path):
            continue
        x, y = paragraphs(str(a.get(path, ''))), paragraphs(str(b.get(path, '')))
        for op, i, j, k, l in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes():
            if op != 'equal':
                m, n = mark('\n\n'.join(x[i:j]), '\n\n'.join(y[k:l]))
                yield path[0], label(path), html(m, 'del'), html(n, 'ins')


def inline(page):
    """vendor/ の CSS・フォント・JS をページの中に入れる"""
    v = ROOT / 'vendor'
    font = lambda m: f'url(data:font/woff2;base64,{base64.b64encode((v / m[1]).read_bytes()).decode()})'
    css = re.sub(r'url\((fonts/[^)]*\.woff2)\)', font, (v / 'katex.min.css').read_text())
    page = page.replace('<link rel="stylesheet" href="../vendor/katex.min.css">', f'<style>{css}</style>')
    return re.sub(r'<script defer src="\.\./vendor/([^"]+)"></script>',
                  lambda m: '<script>' + (v / m[1]).read_text().replace('</script', '<\\/script') + '</script>', page)


def main():
    ledger = json.loads((ROOT / 'tests/golden/content-revisions.json').read_text())
    revs, figs = ledger['revisions'], ledger['figures']
    paths = {p.parent.name: p for p in (ROOT / 'content/problems').glob('*/*/problem.json')}
    units = {}
    rows = []
    sha = lambda b: hashlib.sha256(b).hexdigest()
    for i in sorted(revs):
        r, p = revs[i], paths[i]
        old = subprocess.run(['git', 'show', f'{BASE}:{p.relative_to(ROOT).as_posix()}'], cwd=ROOT, capture_output=True, check=True).stdout
        new = p.read_bytes()
        if sha(old) != r['from'] or sha(new) != r['to']:
            sys.exit(f'{i}: 台帳のハッシュと合わない')
        p0, p1 = json.loads(old), json.loads(new)
        ch = list(changes(p0, p1))
        if {c[0] for c in ch} != set(r['fields']):
            sys.exit(f'{i}: 台帳の fields と実際の変更が合わない {sorted({c[0] for c in ch})}')
        kind = 'answer' if r['answer_changed'] else r['kind']
        units.setdefault(p1['field'], []).append(kind)
        body = ''.join(f'<tr><th>{esc(n)}</th><td>{x or "（なし）"}</td><td>{y or "（なし）"}</td></tr>' for _, n, x, y in ch)
        reason = ''.join(f'<p>{esc(x)}</p>' for x in r['reason'].split('／') if x)
        kinds = {'answer': '答えの文も直した', 'error': '誤り', 'rounding': '途中の丸め'}[kind]
        human = '' if r['human'] is None else ' <span class="tag">人の確認の記録あり</span>'
        rows.append(f'<section data-f="{p1["field"]}" data-k="{kind}" id="{i}"><h2>{i} <small>{html(p1["topic"], "ins")}</small></h2>'
                    f'<p class="meta"><span class="tag {kind}">{kinds}</span> {p1["unit"]}　Lv {p1["level"]}{human}</p>'
                    f'<div class="why">{reason}</div>'
                    f'<table><thead><tr><th></th><th>変更前</th><th>変更後</th></tr></thead><tbody>{body}</tbody></table></section>')
    img = lambda b: f'<img alt="" src="data:image/svg+xml;base64,{base64.b64encode(b).decode()}">'
    for i, r in sorted(figs.items()):
        p, p1 = paths[i].parent / r['file'], json.loads(paths[i].read_bytes())
        old = subprocess.run(['git', 'show', f'{BASE}:{p.relative_to(ROOT).as_posix()}'], cwd=ROOT, capture_output=True, check=True).stdout
        new = p.read_bytes()
        if sha(old) != r['from'] or sha(new) != r['to']:
            sys.exit(f'{i}: 台帳のハッシュと図が合わない')
        units.setdefault(p1['field'], []).append('figure')
        human = '' if r['human'] is None else ' <span class="tag">人の確認の記録あり</span>'
        rows.append(f'<section data-f="{p1["field"]}" data-k="figure" id="{i}"><h2>{i} <small>{html(p1["topic"], "ins")}</small></h2>'
                    f'<p class="meta"><span class="tag">図だけ</span> {p1["unit"]}　Lv {p1["level"]}{human}</p>'
                    f'<div class="why"><p>{esc(r["reason"])}</p></div>'
                    f'<table><thead><tr><th></th><th>変更前</th><th>変更後</th></tr></thead><tbody><tr><th>図</th><td>{img(old)}</td><td>{img(new)}</td></tr></tbody></table></section>')
    kinds = Counter(k for ks in units.values() for k in ks)
    unread = sum(r['human'] is None for r in [*revs.values(), *figs.values()])
    fopts = ''.join(f'<option value="{f}">{FIELD[f]}（{len(units[f])}）</option>' for f in FIELD if f in units)
    kopts = ''.join(f'<option value="{k}">{n}（{kinds[k]}）</option>' for k, n in (('answer', '答えの文も直した'), ('error', '誤り'), ('rounding', '途中の丸め'), ('figure', '図だけ')))
    page = (TEMPLATE.replace('@@N@@', str(len(rows))).replace('@@U@@', str(unread)).replace('@@F@@', fopts)
                   .replace('@@K@@', kopts).replace('@@ROWS@@', '\n'.join(rows)))
    if sys.argv[1:2] == ['--standalone']:
        Path(sys.argv[2]).write_text(inline(page))
    else:
        OUT.write_text(page)
    print(f'{len(rows)}問、{sum(r.count("<tr><th>") for r in rows)}か所を書き出しました（{dict(kinds)}、人の確認なし {unread}問）')


TEMPLATE = r'''<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>直した問題の確認表</title>
<link rel="stylesheet" href="../vendor/katex.min.css">
<script defer src="../vendor/katex.min.js"></script><script defer src="../vendor/mhchem.min.js"></script><script defer src="../vendor/auto-render.min.js"></script>
<style>
:root{color-scheme:light}
body{margin:0 auto;max-width:1200px;padding:16px;font:15px/1.75 -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1d2433;background:#fff}
h1{font-size:22px;margin:8px 0}h2{font-size:17px;margin:0}h2 small{font-weight:500;font-size:15px}
.bar{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #cfd5df;padding:10px 0;display:flex;gap:12px;flex-wrap:wrap;align-items:center}
select,input{font:inherit;padding:4px 8px;border:1px solid #9aa4b5;border-radius:6px;background:#fff;color:inherit}
section{padding:20px 0;border-bottom:1px solid #cfd5df;scroll-margin-top:60px}
.meta{margin:4px 0;color:#4d586b}.tag{font-size:13px;padding:1px 8px;border-radius:4px;background:#e6eaf1;color:#1d2433}
.tag.error{background:#fde3c8}.tag.answer{background:#f8d0d0}.why p{margin:4px 0;max-width:62em}
td>img{width:100%;height:auto}table{border-collapse:collapse}section>table{width:100%;table-layout:fixed;margin-top:10px}
section>table>thead th,section>table>tbody>tr>th{font-size:13px;font-weight:600;text-align:left;color:#4d586b;vertical-align:top;padding:8px}
section>table>thead th:first-child{width:76px}
section>table>tbody>tr>td{vertical-align:top;padding:8px 12px;border:1px solid #cfd5df;overflow-x:auto}
td td,td th{border:1px solid #cfd5df;padding:2px 8px}
del{background:#fbdada;text-decoration:none}ins{background:#cfeed6;text-decoration:none}
.katex-display{overflow-x:auto;overflow-y:hidden;margin:.5em 0;padding:2px 0}
@media(max-width:720px){section>table,section>table>tbody,section>table>tbody>tr,section>table>tbody>tr>td,section>table>tbody>tr>th{display:block}section>table>thead{display:none}
section>table>tbody>tr>td:nth-child(2)::before{content:"変更前";font-size:13px;color:#4d586b;display:block}section>table>tbody>tr>td:nth-child(3)::before{content:"変更後";font-size:13px;color:#4d586b;display:block}}
[hidden]{display:none!important}
</style></head><body>
<h1>直した問題の確認表（@@N@@問）</h1>
<p>変わった段落だけを、変更前と変更後で並べています。赤が消えた部分、緑が入った部分です。数式は、一部でも変わると全体に色が付きます。</p>
<p>直したのも理由を書いたのも AI です。人の確認の記録がないものは @@U@@ 問です。この表を見ただけでは記録は付きません。</p>
<div class="bar"><label>分野 <select id="f"><option value="">すべて</option>@@F@@</select></label>
<label>種類 <select id="k"><option value="">すべて</option>@@K@@</select></label>
<label>検索 <input id="q" type="search" placeholder="番号・題・理由"></label><span id="n" role="status"></span></div>
@@ROWS@@
<script>
const $=(i)=>document.getElementById(i),S=[...document.querySelectorAll('section')].map((e)=>[e,(e.querySelector('h2').textContent+e.querySelector('.why').textContent).toLowerCase()]);
function go(){let n=0;const q=$('q').value.trim().toLowerCase();for(const[e,t]of S){const ok=(!$('f').value||e.dataset.f===$('f').value)&&(!$('k').value||e.dataset.k===$('k').value)&&t.includes(q);e.hidden=!ok;n+=ok}$('n').textContent=n+'問を表示'}
for(const i of['f','k','q'])$(i).addEventListener('input',go);go();
addEventListener('DOMContentLoaded',()=>renderMathInElement(document.body,{delimiters:[{left:'\\[',right:'\\]',display:true},{left:'$',right:'$',display:false}],throwOnError:false,errorColor:'#c00000'}));
</script></body></html>
'''

if __name__ == '__main__':
    main()
