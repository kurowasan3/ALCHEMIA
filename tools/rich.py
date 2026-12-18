"""くわしい解説（content/rich/<単元>.txt）を読み、検査し、アプリ用の HTML にする

1 問は「# 問題ID」で始まる。1 行に 1 つ（長い文も 1 行）：

    # THE-MOL-001
    方針: この問題で最初に見るところ（1〜3 文。必須）
    ## 手順の見出し
    本文。$…$ は数式、[[2H2 + O2 -> 2H2O]] は化学式・反応式
    図: {"gen": "hub", …, "cap": "説明", "alt": "図が見えない人のための説明"}
    表: 見出し|見出し // 行|行 // 行|行
    収支: 2H2 + O2 -> 2H2O        （原子の数を左右で数えた表を自動で作る）
    構造: phenol=フェノール, aniline=アニリン    （図鑑の構造式を並べる）
    なぜ: 疑問 | 答え               （たたんで出す）
    検算: @1 = 4.4/44              （(1) の答えと、式の値を自動で照らし合わせる。@2.1 は (2) の 1 つ目の欄。画面には出ない）
    検算: 1.0/22.4 ~ 0.0446        （式どうし。3 桁で一致するか）
    確かめ: 答えの妥当性を確かめる方法
    つまずき: よくある誤りと、その理由
    まとめ: 次に使える形で 1〜2 文

既存の解説（problem.json の solutions）は変えない。くわしい解説は AI が書いた下書きで、人の確認は content/rich/review.json に人が記録する。
"""
import json
import re
import sys
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chemlib import ARROW, check_equation, parse_formula, split_side  # noqa: E402
from latex_html import render  # noqa: E402
from richfig import Raw, calc, draw  # noqa: E402

KEYS = ('方針', '図', '表', '収支', '構造', 'なぜ', '検算', '確かめ', 'つまずき', 'まとめ')
LINE = re.compile(r'^(' + '|'.join(KEYS) + r')\s*[:：]\s*(.*)$')


def ce(t):
    """[[…]] → $\\ce{…}$"""
    return re.sub(r'\[\[(.+?)\]\](?!\])', lambda m: f'$\\ce{{{m.group(1)}}}$', t)


def parse(path):
    """→ {問題ID: {'id', 'line', 'items': [(種類, 内容)]}}"""
    out, cur, errs = {}, None, []
    for n, raw in enumerate(Path(path).read_text(encoding='utf-8').splitlines(), 1):
        s = raw.strip()
        where = f'{Path(path).name}:{n}'
        if not s or s.startswith('//'):
            continue
        if s.startswith('# '):
            pid = s[2:].strip()
            if pid in out:
                errs.append(f'{where} {pid} が 2 回あります')
            cur = out[pid] = {'id': pid, 'line': n, 'items': []}
            continue
        if cur is None:
            errs.append(f'{where} 「# 問題ID」の前に本文があります')
            continue
        if s.startswith('## '):
            cur['items'].append(('見出し', s[3:].strip()))
            continue
        m = LINE.match(s)
        cur['items'].append((m.group(1), m.group(2)) if m else ('本文', s))
    return out, errs


def load(content):
    """content/rich/*.txt をすべて読む → ({ID: …}, [エラー], {ID: 確認の記録})"""
    d = Path(content) / 'rich'
    docs, errs = {}, []
    for f in sorted(d.glob('*.txt')) if d.exists() else []:
        one, e = parse(f)
        errs += e
        for pid, x in one.items():
            if pid in docs:
                errs.append(f'{f.name} {pid} がほかのファイルにもあります')
            x['file'] = f.stem
            docs[pid] = x
    rv = d / 'review.json'
    review = json.loads(rv.read_text(encoding='utf-8'))['reviewed'] if rv.exists() else {}
    return docs, errs, review


def balance_table(eq):
    """反応式の左右の原子の数（と電荷）を数えた表。つり合っていなければ ValueError"""
    e = check_equation(eq)
    if e:
        raise ValueError(f'反応式 {eq} が{e}')
    m = ARROW.search(eq)
    sides = []
    for side in (eq[:m.start()], eq[m.end():]):
        tot, q, parts = {}, Fraction(0), []
        for k, f in split_side(side):
            c, z = parse_formula(f)
            q += k * z
            for el, v in c.items():
                tot[el] = tot.get(el, 0) + k * v
                parts.append((el, k, v))
        sides.append((tot, q, parts))
    els = list(dict.fromkeys(list(sides[0][0]) + list(sides[1][0])))

    def cell(sd, el):
        t = [(k, v) for e2, k, v in sd[2] if e2 == el]
        s = ' + '.join(f'{k} × {v}' if k != 1 else str(v) for k, v in t)
        return f'{s} = {sd[0][el]}' if len(t) > 1 or (t and t[0][0] != 1) else str(sd[0].get(el, 0))
    rows = [[el, cell(sides[0], el), cell(sides[1], el)] for el in els]
    if sides[0][1] or sides[1][1] or any(parse_formula(f)[1] for s in (eq[:m.start()], eq[m.end():]) for _, f in split_side(s)):
        z = lambda v: '0' if v == 0 else f'{"+" if v > 0 else "−"}{abs(v)}'
        rows.append(['電荷', z(sides[0][1]), z(sides[1][1])])
    return [['原子', '左辺', '右辺']] + rows


def grading_fields(p):
    """入力用の答えの数値：{'1': [(値, 桁)], …}。「約{2.24|3}」と「a：2」の両方"""
    out = {}
    for part in p['answer']['parts']:
        vals = []
        for f in (part.get('grading') or '').split(' ; '):
            m = re.search(r'約\{([^|{}]+)(?:\|(\d+))?\}', f)
            if m:
                vals.append((float(m.group(1)), int(m.group(2) or 2)))
            else:
                m = re.search(r'(?:^|[：:])\s*(-?\d+(?:\.\d+)?)\s*$', f.strip())
                vals.append((float(m.group(1)), None) if m else None)
        out[part['id']] = vals
    return out


def sig_eq(a, b, n):
    """b の n 桁目の ±0.55 まで同じとみなす（js/answer.js の採点と同じ幅）"""
    import math
    if b == 0:
        return abs(a) < 1e-12
    return abs(a - b) <= 0.55 * 10 ** (math.floor(math.log10(abs(b))) - n + 1) + 1e-12 * abs(b)


def check_line(body, p):
    """検算の行を確かめる。だめなら説明の文字列"""
    if '~' in body:
        a, b = (calc(x.strip()) for x in body.split('~', 1))
        return None if sig_eq(a, b, 3) else f'検算が合いません：{body}（{a:.5g} と {b:.5g}）'
    m = re.match(r'^@(main|\d+[a-z]?)(?:\.(\d+))?\s*=\s*(.+)$', body)
    if not m:
        return f'検算の書き方が違います：{body}'
    key = m.group(1)
    vals = grading_fields(p).get(key)
    k = int(m.group(2) or 1) - 1
    if not vals or k >= len(vals) or vals[k] is None:
        return f'({key}) に数値の答えがありません：{body}'
    want, n = vals[k]
    got = calc(m.group(3))
    ok = sig_eq(got, want, n) if n else abs(got - want) < 1e-9
    return None if ok else f'検算が正答と合いません：{body} は {got:.5g}、正答は {want:g}'


def esc(s):
    return str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


def table_html(rows, ctx):
    r = lambda c, t: f'<{t}>{render(ce(c), ctx)}</{t}>'
    return ('<div class="tbl"><table class="rtbl"><tr>' + ''.join(r(c, 'th') for c in rows[0]) + '</tr>'
            + ''.join('<tr>' + ''.join(r(c, 'td') for c in row) + '</tr>' for row in rows[1:]) + '</table></div>')


def compile_doc(doc, p, struct=None, errs=None):
    """1 問ぶんを {'html': …, 'figs': {id: {'svg'|'struct', alt, cap}}} に。errs にエラーを足す"""
    struct = struct or {}
    errs = [] if errs is None else errs
    where = f'{doc["file"]}.txt {doc["id"]}'
    ctx = {'id': doc['id'], 'unknown': set()}
    txt = lambda t: render(ce(t), ctx)
    head, steps, tail, figs = [], [], [], {}
    opened = False
    nchk = 0

    def put(h):
        (steps if opened else head).append(h)
    for kind, body in doc['items']:
        try:
            if kind == '方針':
                head.insert(0, f'<div class="rx-plan"><b>方針</b><div>{txt(body)}</div></div>')
            elif kind == '見出し':
                if opened:
                    steps.append('</section>')
                opened = True
                steps.append(f'<section class="rx-step"><h4>{txt(body)}</h4>')
            elif kind == '本文':
                put(f'<p>{txt(body)}</p>')
            elif kind == '図':
                spec = json.loads(body, parse_float=Raw)
                if not spec.get('alt') or not spec.get('cap'):
                    raise ValueError('図に alt（代替テキスト）と cap（説明）が要ります')
                fid = f'r{len(figs) + 1}'
                figs[fid] = {'svg': draw(spec), 'alt': spec['alt'], 'cap': spec['cap'], 'gen': spec['gen']}
                put(f'<figure class="pfig" data-fig="{fid}"></figure>')
            elif kind == '表':
                rows = [[c.strip() for c in r.split('|')] for r in body.split(' // ')]
                if len({len(r) for r in rows}) != 1:
                    raise ValueError(f'表の列の数がそろっていません：{body[:40]}')
                put(table_html(rows, ctx))
            elif kind == '収支':
                put(f'<p class="rx-eq">{txt("[[" + body + "]]")}</p>' + table_html(balance_table(body), ctx))
            elif kind == '構造':
                cells = []
                for it in body.split(','):
                    sid, _, nm = it.strip().partition('=')
                    if sid not in struct:
                        raise ValueError(f'構造式 {sid} が図鑑にありません')
                    fid = f'r{len(figs) + 1}'
                    figs[fid] = {'struct': sid, 'alt': f'{nm or sid} の構造式', 'cap': nm, 'gen': 'struct'}
                    cells.append(f'<figure class="pfig" data-fig="{fid}"></figure>')
                put(f'<div class="rx-structs">{"".join(cells)}</div>')
            elif kind == 'なぜ':
                q, sep, a = body.partition(' | ')
                if not sep:
                    raise ValueError(f'「なぜ」は「疑問 | 答え」と書きます：{body[:40]}')
                put(f'<details class="rx-why"><summary>{txt(q)}</summary><div>{txt(a)}</div></details>')
            elif kind == '検算':
                nchk += 1
                e = check_line(body, p)
                if e:
                    raise ValueError(e)
            else:
                cls = {'確かめ': 'check', 'つまずき': 'trap', 'まとめ': 'sum'}[kind]
                name = {'確かめ': '答えを確かめる', 'つまずき': 'つまずきやすいところ', 'まとめ': 'まとめ'}[kind]
                tail.append(f'<div class="rx-note rx-{cls}"><b>{name}</b><div>{txt(body)}</div></div>')
        except (ValueError, KeyError, TypeError, ZeroDivisionError, json.JSONDecodeError, SyntaxError) as e:
            errs.append(f'{where}：{kind}：{e}')
    if opened:
        steps.append('</section>')
    if not any(k == '方針' for k, _ in doc['items']):
        errs.append(f'{where}：方針がありません')
    if not opened:
        errs.append(f'{where}：手順（## 見出し）がありません')
    if ctx['unknown']:
        errs.append(f'{where}：未対応の命令 {sorted(ctx["unknown"])}')
    for k, b in doc['items']:
        for eq in re.findall(r'\[\[(.+?)\]\](?!\])', b) if k not in ('図', '検算') else []:
            if ARROW.search(eq) and not re.search(r'\\|\bR\b|\bn\b', eq):
                e = check_equation(re.sub(r'->\[[^\]]*\]', '->', eq))
                if e:
                    errs.append(f'{where}：反応式 {eq} が{e}')
    return {'html': ''.join(head + steps + tail), 'figs': figs, 'checks': nchk}


def check_all(content, problems, struct, R_err):
    """validate_content.py から：すべての原稿を組み立ててエラーを集める → 統計"""
    docs, errs, review = load(content)
    by = {p['id']: p for p in problems}
    st = {'n': 0, 'figs': 0, 'checks': 0}
    for pid, d in docs.items():
        if pid not in by:
            errs.append(f'{d["file"]}.txt {pid} という問題がありません')
            continue
        if not pid or by[pid]['unit'] != d['file']:
            errs.append(f'{d["file"]}.txt {pid} は単元 {by[pid]["unit"]} の問題です')
        r = compile_doc(d, by[pid], struct, errs)
        st['n'] += 1
        st['figs'] += len(r['figs'])
        st['checks'] += r['checks']
    for pid, r in review.items():
        who = str(r.get('reviewer', ''))
        if pid not in docs:
            errs.append(f'review.json の {pid} に、くわしい解説がありません')
        if not who or re.search(r'ai|claude|gpt|gemini', who, re.I) or not re.match(r'^\d{4}-\d\d-\d\d$', str(r.get('date', ''))):
            errs.append(f'review.json の {pid}：確認した人の名前と日付が要ります（AI の名前は使えません）')
    for e in errs:
        R_err('くわしい解説', e)
    return st


if __name__ == '__main__':
    from content_lib import CONTENT, load_problems
    S = {f.stem for f in (CONTENT / 'chem' / 'struct').glob('*.svg')}
    bad = []
    st = check_all(CONTENT, [p for _, p in load_problems(CONTENT)], S, lambda w, e: bad.append(e))
    print('\n'.join(bad) or 'エラーなし')
    print(f'くわしい解説 {st["n"]} 問・図 {st["figs"]} 枚・検算 {st["checks"]} 件')
    sys.exit(1 if bad else 0)
