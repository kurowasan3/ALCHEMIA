#!/usr/bin/env python3
"""新しい問題の確認表（docs/new-problems-review.html）を書き出す

    python3 tools/build_new_problem_review.py                 # docs/ に書き出す
    python3 tools/build_new_problem_review.py --standalone X  # KaTeX とフォントを中に入れ、1 ファイルで開ける版を X に書き出す

台帳 content-revisions.json の added にある問題（AI が足した問題）について、問い・答え・選択肢・解説を全文並べる。
読むだけで、content/・data/・台帳は変えない。人の確認の記録もしない。
"""
import json, re, sys
from collections import Counter
from pathlib import Path
from build_distractor_review import R, TEMPLATE as BASE_PAGE, option
from build_revision_review import FIELD, ROOT, inline
from latex_html import esc

LEVEL = {2: '入試基礎', 5: '化学探究'}
OUT = ROOT / 'docs' / 'new-problems-review.html'


def options(xs, right, show):
    return '<ul>' + ''.join(f'<li{" class=ok" if k in right else ""}>{show(x)}</li>' for k, x in enumerate(xs, 1)) + '</ul>'


def field(i, g, ch):
    """採点の欄 1 つ → (答えの補足, 選択肢)。知らない書き方なら止める"""
    m = re.match(r'([^：{}]+)：', g)
    name, g = (m[1], g[m.end():]) if m else ('', g)
    head = f'<p class="name">{R(name)}</p>' if name else ''
    if m := re.fullmatch(r'(選ぶ|すべて選ぶ)\{(.*)\}=([\d,]+)', g):
        note = '<p class="name">すべて選ぶ</p>' if m[1] == 'すべて選ぶ' else ''
        return '', head + note + options(m[2].split('|'), {int(x) for x in m[3].split(',')}, R)
    if m := re.fullmatch(r'並べる\{(.*)\}=([\d>=]+)', g):
        xs = m[1].split('|')
        order = re.sub(r'\d+', lambda k: R(xs[int(k[0]) - 1]), m[2].replace('>', ' → '))
        return '', f'{head}<p class="name">並べる（正しい順）</p>{order}'
    if m := re.fullmatch(r'語\{(.*)\}', g):
        also = [option(x) for x in m[1].split('|')[1:]]
        note = f'<p class="also">{head and esc(name) + "："}{"、".join(also)} も正解</p>' if also else ''
        if not ch:
            sys.exit(f'{i}: 選択肢がない {g}')
        return note, head + options(ch, {1}, option)
    if m := re.fullmatch(r'(約|整数)\{(.*?)\}(?: \[.*\])?', g):
        return '', head + (options(ch, {1}, option) if ch else '<p class="name">数値を入力（選択肢なし）</p>')
    sys.exit(f'{i}: 読めない採点の指定 {g}')


def main():
    added = json.loads((ROOT / 'tests/golden/content-revisions.json').read_text())['added']
    choices = json.loads((ROOT / 'content/choices.json').read_text())
    rows, count, levels, n = [], Counter(), Counter(), 0
    for i in sorted(added):
        p = json.loads((ROOT / 'content/problems' / i[:3] / i / 'problem.json').read_text())
        parts = {x['id']: x['tex'] for b in p['statement']['blocks'] if b['type'] == 'parts' for x in b['items']}
        if p['figures'] or set(parts) != {a['id'] for a in p['answer']['parts']} or any(b['type'] not in ('text', 'parts') for b in p['statement']['blocks']):
            sys.exit(f'{i}: 図があるか、小問と答えが合わない')
        ch, k, body = choices.get(i, {}).get('f'), 0, ''
        for a in p['answer']['parts']:
            notes = cells = ''
            for g in a['grading'].split(' ; '):
                note, cell = field(i, g, ch[k] if ch else None)
                notes, cells, k = notes + note, cells + cell, k + 1
            n += 1
            body += f'<tr><td><b>({a["id"]})</b> {R(parts[a["id"]])}</td><td class="ans">{R(a["tex"])}{notes}</td><td>{cells}</td></tr>'
        if ch and k != len(ch):
            sys.exit(f'{i}: 欄の数が choices.json と合わない')
        count[p['field']] += 1
        levels[p['level']] += 1
        text = ''.join(f'<div>{R(b["tex"])}</div>' for b in p['statement']['blocks'] if b['type'] == 'text')
        sol = ''.join(f'<div class="s">{R(b["tex"])}</div>' for s in p['solutions'] for b in s['blocks'])
        human = '人の確認の記録なし' if added[i]['human'] is None else '人の確認の記録あり'
        rows.append(f'<section data-f="{p["field"]}" data-l="{p["level"]}" id="{i}"><h2>{i} <small>{R(p["topic"])}</small></h2>'
                    f'<p class="meta">{p["unit"]}　{LEVEL[p["level"]]}　{added[i]["date"]}　{human}</p><div class="q">{text}</div>'
                    f'<table><thead><tr><th>問い</th><th>答え</th><th>選択肢</th></tr></thead><tbody>{body}</tbody></table>'
                    f'<h3>解説</h3><div class="q">{sol}</div></section>')
    fopts = ''.join(f'<option value="{f}">{FIELD[f]}（{count[f]}）</option>' for f in FIELD if count[f])
    lopts = ''.join(f'<option value="{k}">{LEVEL[k]}（{levels[k]}）</option>' for k in sorted(levels))
    page = PAGE.replace('@@N@@', str(len(rows))).replace('@@C@@', str(n)).replace('@@F@@', fopts).replace('@@L@@', lopts).replace('@@ROWS@@', '\n'.join(rows))
    if sys.argv[1:2] == ['--standalone']:
        Path(sys.argv[2]).write_text(inline(page))
    else:
        OUT.write_text(page)
    print(f'{len(rows)}問・小問 {n} を書き出しました')


# 見出し・色・KaTeX の読みこみは誤答の確認表とそろえる
HEAD = BASE_PAGE[:BASE_PAGE.index('section>table{')].replace('誤答の確認表', '新しい問題の確認表')
PAGE = HEAD + r'''section>table{border-collapse:collapse;width:100%;table-layout:fixed;margin-top:8px}
section>table th{font-size:13px;font-weight:600;text-align:left;color:#4d586b;padding:6px 12px}
section>table th:first-child{width:36%}section>table th:nth-child(2){width:24%}
section>table td{vertical-align:top;padding:6px 12px;border:1px solid #cfd5df;overflow-x:auto}
td.ans{font-weight:600}.also,.name{font-size:13px;font-weight:400;color:#4d586b;margin:2px 0}
ul{margin:0 0 4px;padding:0;list-style:none}li{padding:0 6px;border-radius:3px;margin:1px 0}li.ok{background:#cfeed6}li.ok::after{content:"（正解）";font-size:13px}
h3{font-size:14px;margin:12px 0 2px;color:#4d586b}.s{margin:4px 0}
.katex-display{overflow-x:auto;overflow-y:hidden;margin:.4em 0;padding:2px 0}
@media(max-width:640px){.bar{position:static}section{scroll-margin-top:0}section>table,section>table>tbody,section>table tr,section>table td{display:block}section>table>thead{display:none}
section>table tr{margin-bottom:10px}section>table td:nth-child(n+2)::before{display:block;font-size:13px;font-weight:400;color:#4d586b;content:"答え"}section>table td:nth-child(3)::before{content:"選択肢"}}
[hidden]{display:none!important}
</style></head><body>
<h1>新しい問題の確認表（@@N@@問・小問 @@C@@）</h1>
<p>AI が足した問題の全文です。緑が正解の選択肢です。アプリでは、選択肢の順番が変わることがあります。</p>
<p>見てほしいのは、<b>問いの条件が足りているか、答えが 1 つに決まるか、緑以外の選択肢が「誤り」と言い切れるか、解説が教科書と合うか</b>です。この表を見ただけでは、確認の記録は付きません。</p>
<div class="bar"><label>分野 <select id="f"><option value="">すべて</option>@@F@@</select></label>
<label>難易度 <select id="l"><option value="">すべて</option>@@L@@</select></label>
<label>検索 <input id="q" type="search" placeholder="番号・題・語"></label><span id="n" role="status"></span></div>
@@ROWS@@
<script>
const $=(i)=>document.getElementById(i),S=[...document.querySelectorAll('section')].map((e)=>[e,e.textContent.toLowerCase()]);
function go(){let n=0;const q=$('q').value.trim().toLowerCase();for(const[e,t]of S){const ok=(!$('f').value||e.dataset.f===$('f').value)&&(!$('l').value||e.dataset.l===$('l').value)&&t.includes(q);e.hidden=!ok;n+=ok}$('n').textContent=n+'問を表示'}
for(const i of['f','l','q'])$(i).addEventListener('input',go);go();
addEventListener('DOMContentLoaded',()=>renderMathInElement(document.body,{delimiters:[{left:'\\[',right:'\\]',display:true},{left:'$',right:'$',display:false}],throwOnError:false,errorColor:'#c00000'}));
</script></body></html>
'''

if __name__ == '__main__':
    main()
