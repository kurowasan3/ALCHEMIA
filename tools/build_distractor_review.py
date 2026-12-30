#!/usr/bin/env python3
"""誤答の確認表（docs/distractors-review.html）を書き出す

    python3 tools/build_distractor_review.py                 # docs/ に書き出す
    python3 tools/build_distractor_review.py --standalone X  # KaTeX とフォントを中に入れ、1 ファイルで開ける版を X に書き出す

選択式の誤答を直した問題について、問い・正解・直す前と後の誤答を並べる。
直す前の選択肢は git の BASE（直す直前のコミット）から読み、台帳 content-revisions.json の choices.from と照合する。
読むだけで、content/・data/・台帳は変えない。人の確認の記録もしない。
"""
import json, re, subprocess, sys, unicodedata
from collections import Counter
from pathlib import Path
from build_revision_review import FIELD, ROOT, inline
from latex_html import esc, render

BASE = '0a96067'
OUT = ROOT / 'docs' / 'distractors-review.html'
KIND = {'word': '語', 'formula': '化学式', 'number': '数値'}
R = lambda s: render(s, {'id': '', 'unknown': set()})


def kind(o):
    if '$' in o:
        return 'number'
    return 'formula' if re.fullmatch(r'[A-Z\[(][A-Za-z0-9()\[\]+\-^·.=#]*', o) else 'word'


def option(o):
    """アプリ（js/app.js の optHTML と js/answer.js の ceFix）と同じ見え方にする"""
    if kind(o) != 'formula':
        return o if '$' in o else esc(o)
    s = re.sub(r'\s+', '', unicodedata.normalize('NFKC', o))
    if '^' not in o:
        s = re.sub(r'([A-Za-z)\]])(\d*[+-])$', r'\1^{\2}', s)
    return f'$\\ce{{{s}}}$'


def fields(p):
    """採点の欄を順に (小問, 欄の名前)"""
    out = []
    for a in p['answer']['parts']:
        for f in a['grading'].split(' ; ') if 'grading' in a else []:
            m = re.match(r'([^：{}]+)：', f)
            out.append(((f'({a["id"]})' if a['id'] != 'main' else ''), m[1] if m else ''))
    return out


def question(p, parts):
    """問題文と、誤答を直した小問だけ"""
    out = []
    for b in p['statement']['blocks']:
        if b['type'] == 'parts':
            out += [f'<p class="part"><b>({x["id"]})</b> {R(x["tex"])}</p>' for x in b['items'] if f'({x["id"]})' in parts]
        elif 'tex' in b:
            out.append(f'<div>{R(b["tex"])}</div>')
    return ''.join(out)


def main():
    old = json.loads(subprocess.run(['git', 'show', f'{BASE}:content/choices.json'], cwd=ROOT, capture_output=True, check=True).stdout)
    new = json.loads((ROOT / 'content/choices.json').read_text())
    ledger = json.loads((ROOT / 'tests/golden/content-revisions.json').read_text())['choices']
    hand = json.loads((ROOT / 'content/distractors.json').read_text())
    ids = sorted(i for i in new if i in old and new[i] != old[i])
    if set(ids) != {i for i in hand['items'] if i in old} or any(old[i]['f'] != f for i, f in ledger['from'].items()) or not set(ledger['from']) <= set(ids):
        sys.exit('台帳・distractors.json と、実際に変わった問題が合わない')
    rows, count, units = [], Counter(), Counter()
    for i in ids:
        p = json.loads((ROOT / 'content/problems' / i[:3] / i / 'problem.json').read_text())
        fs = fields(p)
        if len(fs) != len(new[i]['f']) or old[i]['spec'] != new[i]['spec']:
            sys.exit(f'{i}: 欄の数か採点の指定が合わない')
        body, parts, kinds = '', [], []
        for (part, name), a, b in zip(fs, old[i]['f'], new[i]['f']):
            if a == b:
                continue
            if a[0] != b[0] or len(b) != 4:
                sys.exit(f'{i}: 正解が変わっている')
            k = kind(b[0])
            kinds.append(k)
            count[k] += 1
            parts.append(part)
            cell = lambda xs, other: ''.join(f'<li{"" if x in other else " class=x"}>{option(x)}</li>' for x in xs)
            body += (f'<tr><th>{esc(part)} {R("$" + name + "$") if re.fullmatch("[A-Za-z]", name) else esc(name)}</th><td class="ok">{option(b[0])}</td>'
                     f'<td><ul class="old">{cell(a[1:], b)}</ul></td><td><ul class="new">{cell(b[1:], a)}</ul></td></tr>')
        units[p['field']] += 1
        tags = ''.join(f'<span class="tag">{KIND[k]}</span> ' for k in KIND if k in kinds)
        rows.append(f'<section data-f="{p["field"]}" data-k="{" ".join(sorted(set(kinds)))}" id="{i}"><h2>{i} <small>{R(p["topic"])}</small></h2>'
                    f'<p class="meta">{tags}{p["unit"]}　Lv {p["level"]}</p><div class="q">{question(p, parts)}</div>'
                    f'<table><thead><tr><th>小問</th><th>正解</th><th>直す前の誤答</th><th>直したあとの誤答</th></tr></thead><tbody>{body}</tbody></table></section>')
    n = sum(count.values())
    fopts = ''.join(f'<option value="{f}">{FIELD[f]}（{units[f]}）</option>' for f in FIELD if units[f])
    kopts = ''.join(f'<option value="{k}">{KIND[k]}</option>' for k in KIND)
    human = '人の確認の記録はまだありません。' if hand['human'] is None else '人の確認の記録があります。'
    page = (TEMPLATE.replace('@@N@@', str(len(rows))).replace('@@C@@', str(n)).replace('@@H@@', human)
                    .replace('@@F@@', fopts).replace('@@K@@', kopts).replace('@@ROWS@@', '\n'.join(rows)))
    if sys.argv[1:2] == ['--standalone']:
        Path(sys.argv[2]).write_text(inline(page))
    else:
        OUT.write_text(page)
    print(f'{len(rows)}問・{n}欄を書き出しました（{", ".join(f"{KIND[k]} {count[k]}" for k in KIND)}）')


TEMPLATE = r'''<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>誤答の確認表</title>
<link rel="stylesheet" href="../vendor/katex.min.css">
<script defer src="../vendor/katex.min.js"></script><script defer src="../vendor/mhchem.min.js"></script><script defer src="../vendor/auto-render.min.js"></script>
<style>
:root{color-scheme:light}
body{margin:0 auto;max-width:1100px;padding:16px;font:15px/1.7 -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1d2433;background:#fff}
h1{font-size:22px;margin:8px 0}h2{font-size:17px;margin:0}h2 small{font-weight:500;font-size:15px}
.bar{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #cfd5df;padding:10px 0;display:flex;gap:12px;flex-wrap:wrap;align-items:center}
select,input{font:inherit;padding:4px 8px;border:1px solid #9aa4b5;border-radius:6px;background:#fff;color:inherit}
section{padding:18px 0;border-bottom:1px solid #cfd5df;scroll-margin-top:60px}
.meta{margin:4px 0;color:#4d586b}.tag{font-size:13px;padding:1px 8px;border-radius:4px;background:#e6eaf1;color:#1d2433}
.q{max-width:62em;overflow-x:auto}.q p{margin:2px 0}.q table{border-collapse:collapse}.q td,.q th{border:1px solid #cfd5df;padding:2px 8px}
section>table{border-collapse:collapse;width:100%;table-layout:fixed;margin-top:8px}
section>table th{font-size:13px;font-weight:600;text-align:left;color:#4d586b;vertical-align:top;padding:6px 8px}
section>table>thead th:first-child{width:92px}section>table>thead th:nth-child(2){width:24%}
section>table td{vertical-align:top;padding:6px 12px;border:1px solid #cfd5df;overflow-x:auto}
td.ok{font-weight:600}ul{margin:0;padding:0;list-style:none}
.old .x{background:#fbdada}.new .x{background:#cfeed6}li{padding:0 6px;border-radius:3px;margin:1px 0}
.katex-display{overflow-x:auto;overflow-y:hidden;margin:.4em 0;padding:2px 0}
@media(max-width:640px){.bar{position:static}section{scroll-margin-top:0}section>table,section>table>tbody,section>table tr,section>table td,section>table tbody th{display:block}section>table>thead{display:none}
section>table td::before{display:block;font-size:13px;font-weight:400;color:#4d586b}td.ok::before{content:"正解"}section>table td:nth-child(3)::before{content:"直す前の誤答"}section>table td:nth-child(4)::before{content:"直したあとの誤答"}}
[hidden]{display:none!important}
</style></head><body>
<h1>誤答の確認表（@@N@@問・@@C@@欄）</h1>
<p>選択式の誤答を、直す前と後で並べています。赤が外した誤答、緑が新しく入れた誤答です。色のないものは前から残っています。問いと正解は変えていません。</p>
<p>見てほしいのは、<b>緑の誤答が「誤り」と言い切れるか</b>です。誤答を決めたのは AI です。@@H@@この表を見ただけでは記録は付きません。</p>
<div class="bar"><label>分野 <select id="f"><option value="">すべて</option>@@F@@</select></label>
<label>答えの種類 <select id="k"><option value="">すべて</option>@@K@@</select></label>
<label>検索 <input id="q" type="search" placeholder="番号・題・語"></label><span id="n" role="status"></span></div>
@@ROWS@@
<script>
const $=(i)=>document.getElementById(i),S=[...document.querySelectorAll('section')].map((e)=>[e,e.textContent.toLowerCase()]);
function go(){let n=0;const q=$('q').value.trim().toLowerCase();for(const[e,t]of S){const ok=(!$('f').value||e.dataset.f===$('f').value)&&(!$('k').value||e.dataset.k.split(' ').includes($('k').value))&&t.includes(q);e.hidden=!ok;n+=ok}$('n').textContent=n+'問を表示'}
for(const i of['f','k','q'])$(i).addEventListener('input',go);go();
addEventListener('DOMContentLoaded',()=>renderMathInElement(document.body,{delimiters:[{left:'\\[',right:'\\]',display:true},{left:'$',right:'$',display:false}],throwOnError:false,errorColor:'#c00000'}));
</script></body></html>
'''

if __name__ == '__main__':
    main()
