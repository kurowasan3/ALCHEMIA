"""くわしい解説の図・グラフを、数値の指定から SVG にする（手描きの図ではなく、計算した図）

    draw({"gen": "plot", ...}) -> SVG の文字列

描き方の約束（tests/rich.test.mjs と validate で確かめる）
  - 軸・目盛り・単位・凡例を付ける。線の種類（実線・破線・点線）や斜線の模様でも区別し、色だけに頼らない
  - 色は CSS の変数（明るい・暗い表示の両方で読める）。SVG には色の値を書かない
  - 曲線は式・平衡の計算から作る（滴定曲線は電荷のつり合いを数値で解く）
  - 同じ指定からはいつも同じ SVG（ビルドの再現性）
"""
import ast
import math
import re

W = 360   # スマートフォンの幅で文字が 11px 以上になる大きさ


# ---------------------------------------------------------------- 式の計算（四則・べき・sqrt・log10・ln・exp だけ）
FUN = {'sqrt': math.sqrt, 'log10': math.log10, 'ln': math.log, 'exp': math.exp, 'abs': abs, 'pi': math.pi}


def calc(expr, **names):
    """「4.4/44」「sqrt(0.040*2.5e-5)」を安全に計算する"""
    src = str(expr).replace('^', '**').replace('×', '*').replace('÷', '/').replace('−', '-')
    env = {**FUN, **names}

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.Name) and n.id in env:
            return env[n.id]
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.BinOp):
            a, b = ev(n.left), ev(n.right)
            for t, f in ((ast.Add, lambda: a + b), (ast.Sub, lambda: a - b), (ast.Mult, lambda: a * b), (ast.Div, lambda: a / b), (ast.Pow, lambda: a ** b)):
                if isinstance(n.op, t):
                    return f()
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and callable(env.get(n.func.id)) and not n.keywords:
            return env[n.func.id](*[ev(x) for x in n.args])
        raise ValueError(f'計算できない式：{expr}')
    return ev(ast.parse(src, mode='eval'))


# ---------------------------------------------------------------- 滴定曲線（電荷のつり合いを二分法で解く。25 ℃、Kw = 1.0e-14）
def ph_solve(strong_cation, strong_anion, acids, bases, kw=1e-14):
    """acids: [(全濃度, [Ka1, Ka2, …])]、bases: [(全濃度, Kb)]。濃度は mol/L。pH を返す"""
    def charge(ph):
        h = 10 ** -ph
        q = h + strong_cation - kw / h - strong_anion
        for c, kas in acids:
            terms, t = [1.0], 1.0
            for k in kas:
                t *= k / h
                terms.append(t)
            s = sum(terms)
            q -= c * sum(i * x for i, x in enumerate(terms)) / s
        for c, kb in bases:
            ka = kw / kb
            q += c * h / (h + ka)
        return q
    lo, hi = -2.0, 16.0
    for _ in range(80):
        m = (lo + hi) / 2
        if charge(m) > 0:
            lo = m
        else:
            hi = m
    return (lo + hi) / 2


def titration(p):
    """p: {sample:{c, v, ka|kb|strong:'acid'|'base', co3?}, titrant:{c, type:'acid'|'base'}}、体積 mL → [(加えた体積, pH)]"""
    s, t = p['sample'], p['titrant']
    vmax = p['vmax']
    out = []
    n = 240
    for i in range(n + 1):
        v = vmax * i / n
        tot = s['v'] + v
        cat = an = 0.0
        acids, bases = [], []
        c = s['c'] * s['v'] / tot
        if s.get('ka'):
            acids.append((c, s['ka'] if isinstance(s['ka'], list) else [s['ka']]))
            cat += s.get('na', 0) * c          # 塩（Na₂CO₃ なら na = 2）の Na⁺
        elif s.get('kb'):
            bases.append((c, s['kb']))
        elif s.get('strong') == 'acid':
            an += c * s.get('z', 1)
        elif s.get('strong') == 'base':
            cat += c * s.get('z', 1)
        cat += s.get('naoh', 0) * s['v'] / tot   # いっしょに溶けている NaOH
        ct = t['c'] * v / tot
        if t['type'] == 'base':
            cat += ct
        else:
            an += ct
        out.append((v, ph_solve(cat, an, acids, bases)))
    return out


# ---------------------------------------------------------------- 部品
def esc(s):
    return str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


SUBS = str.maketrans('0123456789+-', '₀₁₂₃₄₅₆₇₈₉₊₋')
SUPS = str.maketrans('0123456789+-', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻')


def chem(s):
    """図の中の化学式：「{Cu^2+}」→ Cu²⁺、「{H2SO4}」→ H₂SO₄（かっこの中だけ変える）"""
    def f(m):
        t = m.group(1)
        t = re.sub(r'\.(?=\d*H2O)', '・', t)
        t = re.sub(r'\^(\d*[+-])', lambda k: k.group(1).translate(SUPS), t)
        t = re.sub(r'(?<=[A-Za-z0-9)\]])[+-]$', lambda k: k.group(0).translate(SUPS), t)
        return re.sub(r'(?<=[A-Za-z)\]])\d+', lambda k: k.group(0).translate(SUBS), t)
    return re.sub(r'\{([^{}]+)\}', f, str(s))


def width(s, size=12):
    return sum(size if ord(c) > 0x2E80 else size * 0.56 for c in str(s))


def text(x, y, s, size=12, anchor='start', cls='', bold=False, halo=False):
    s = chem(s)
    w = width(s, size)
    a = x - (w if anchor == 'end' else w / 2 if anchor == 'middle' else 0)
    if a < -4 or a + w > W + 4:
        raise ValueError(f'図の文字が枠からはみ出します（{s}）')
    s = esc(s)
    at = f' class="{cls}"' if cls else ''
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}"{"" if anchor == "start" else f""" text-anchor="{anchor}" """.rstrip()}'
            f'{" font-weight=" + chr(34) + "700" + chr(34) if bold else ""}{at}{" data-halo=" + chr(34) + "1" + chr(34) if halo else ""} fill="currentColor">{s}</text>')


def line(x1, y1, x2, y2, w=1.2, dash='', cls='', head=False):
    return (f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="currentColor" stroke-width="{w}"'
            f'{f""" stroke-dasharray="{dash}" """.rstrip() if dash else ""}{f""" class="{cls}" """.rstrip() if cls else ""}/>'
            + (arrowhead(x1, y1, x2, y2, cls) if head else ''))


def arrowhead(x1, y1, x2, y2, cls='', size=7):
    a = math.atan2(y2 - y1, x2 - x1)
    p = [(x2, y2)] + [(x2 - size * math.cos(a + d), y2 - size * math.sin(a + d)) for d in (0.45, -0.45)]
    return f'<polygon points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in p)}" fill="currentColor"{f""" class="{cls}" """.rstrip() if cls else ""}/>'


def rect(x, y, w, h, cls='', fill='none', sw=1.2, rx=0, op=None):
    return (f'<rect x="{x:.1f}" y="{y:.1f}" width="{max(0, w):.1f}" height="{max(0, h):.1f}" fill="{fill}" stroke="currentColor" stroke-width="{sw}"'
            f'{f""" rx="{rx}" """.rstrip() if rx else ""}{f""" fill-opacity="{op}" """.rstrip() if op is not None else ""}{f""" class="{cls}" """.rstrip() if cls else ""}/>')


def circle(x, y, r, cls='', fill='none', sw=1.2, op=None):
    return (f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="{fill}" stroke="currentColor" stroke-width="{sw}"'
            f'{f""" fill-opacity="{op}" """.rstrip() if op is not None else ""}{f""" class="{cls}" """.rstrip() if cls else ""}/>')


def mark(x, y, k=0, cls='f-d'):
    """点の形も変える（●■▲◆）"""
    k %= 4
    if k == 0:
        return circle(x, y, 4, cls, 'currentColor')
    r = 4.4
    p = {1: [(-r, -r), (r, -r), (r, r), (-r, r)], 2: [(0, -r - 1), (r + 1, r), (-r - 1, r)], 3: [(0, -r - 2), (r + 1, 0), (0, r + 2), (-r - 1, 0)]}[k]
    return f'<polygon points="{" ".join(f"{x + a:.1f},{y + b:.1f}" for a, b in p)}" fill="currentColor" class="{cls}"/>'


def svg(body, h, w=W):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" class="rf">{"".join(body)}</svg>\n'


def ticks(lo, hi, n=5):
    raw = (hi - lo) / n
    p = 10 ** math.floor(math.log10(raw))
    step = next((k * p for k in (1, 2, 2.5, 5, 10) if k * p >= raw * 0.999), 10 * p)
    v, out = math.ceil(lo / step - 1e-9) * step, []
    while v <= hi + step * 1e-6:
        out.append(round(v, 12) + 0.0)
        v += step
    return out


class Raw(float):
    """原稿に書いたとおりの桁を覚えている数（1.0 を 1 と書かない）"""
    def __new__(cls, s):
        o = float.__new__(cls, s)
        o.raw = s
        return o


def num(v):
    if isinstance(v, Raw) and 1e-3 <= abs(v) < 1e5:
        return v.raw.replace('-', '−')
    if v == 0:
        return '0'
    a = abs(v)
    if a >= 1e5 or a < 1e-3:
        e = math.floor(math.log10(a) + 1e-9)
        m = f'{v / 10 ** e:.3g}'
        return (f'{m}×' if m != '1' else '') + '10' + str(e).translate(SUPS)
    return f'{v:.4g}'.replace('-', '−')


CLS = ['f-a', 'f-b', 'f-c', 'f-d']
DASH = ['', '7 4', '2 3', '9 3 2 3']


# ---------------------------------------------------------------- グラフ
def g_plot(p):
    """x, y: [名前, 最小, 最大]（単位は名前に書く）。logy: true で対数目盛り
    series: [{name, fn:"x の式" | pts:[[x,y]] | titr:{…}, from?, to?}]、marks: [[x, y, 名前]]、
    v・h: [[値, 名前]]（補助線）、band: [[下, 上, 名前]]（横の帯。指示薬の変色域など）、fill: 系列の番号（下を塗る）、step: 棒状に"""
    xn, x0, x1 = p['x'][:3]
    yn, y0, y1 = p['y'][:3]
    logy = p.get('logy')
    H, L, R, T = p.get('H', 230), 46, 14, 24
    names = [s for s in p['series'] if s.get('name')]
    # 凡例（1 行に入るだけ並べる）
    leg, lx, ly = [], L, 0
    for i, s in enumerate(p['series']):
        if not s.get('name'):
            continue
        w = 30 + width(chem(s['name']), 11) + 10
        if lx + w > W - 4 and lx > L:
            lx, ly = L, ly + 16
        leg.append((i, s, lx, ly))
        lx += w
    LB = (ly + 18) if names and (len(names) > 1 or p.get('legend')) else 0
    B = 40 + LB
    H += LB
    ty = (lambda v: math.log10(v)) if logy else (lambda v: v)
    X = lambda v: L + (v - x0) / (x1 - x0) * (W - L - R)
    Y = lambda v: H - B - (ty(v) - ty(y0)) / (ty(y1) - ty(y0)) * (H - B - T)
    o = []
    for k, b in enumerate(p.get('band', [])):
        ya, yb = Y(min(b[1], y1)), Y(b[0])
        o.append(f'<rect x="{L}" y="{ya:.1f}" width="{W - L - R}" height="{yb - ya:.1f}" fill="currentColor" fill-opacity="0.16" class="{CLS[(k + 1) % 4]}"/>')
    e0, e1 = math.ceil(ty(y0) - 1e-9) if logy else 0, math.floor(ty(y1) + 1e-9) if logy else 0
    yt = [10.0 ** e for e in range(e0, e1 + 1, max(1, math.ceil((e1 - e0) / 8)))] if logy else ticks(y0, y1)
    for v in yt:
        o.append(line(L, Y(v), W - R, Y(v), 0.6, cls='f-grid') + text(L - 5, Y(v) + 4, num(v), 10.5, 'end', 'f-sub'))
    for v in ticks(x0, x1, 6):
        o.append(line(X(v), T, X(v), H - B, 0.6, cls='f-grid') + text(X(v), H - B + 14, num(v), 10.5, 'middle', 'f-sub'))
    o.append(line(L, H - B, W - R, H - B, 1.3) + line(L, T, L, H - B, 1.3))
    o.append(text((L + W - R) / 2, H - B + 30, xn, 11.5, 'middle') + text(4, 13, yn, 11.5))
    lab = []
    for v, n in p.get('v', []):
        o.append(line(X(v), T, X(v), H - B, 1, '3 3', 'f-sub'))
        if n:
            right = X(v) + width(chem(n), 10.5) + 6 < W - R
            lab.append(text(X(v) + (4 if right else -4), T + 10, n, 10.5, 'start' if right else 'end', halo=True))
    for v, n in p.get('h', []):
        o.append(line(L, Y(v), W - R, Y(v), 1, '3 3', 'f-sub'))
        if n:
            lab.append(text(W - R - 3, Y(v) - 4, n, 10.5, 'end', halo=True))
    for k, b in enumerate(p.get('band', [])):
        lab.append(text(L + 5, (Y(min(b[1], y1)) + Y(b[0])) / 2 + 4, b[2], 10.5, cls='', halo=True))
    for i, s in enumerate(p['series']):
        if s.get('pts'):
            pts = [tuple(q) for q in s['pts']]
        elif s.get('titr'):
            pts = titration(s['titr'])
        else:
            a, b = s.get('from', x0), s.get('to', x1)
            pts = []
            for j in range(161):
                x = a + (b - a) * j / 160
                try:
                    y = calc(s['fn'], x=x)
                except (ZeroDivisionError, ValueError, OverflowError):
                    continue
                if isinstance(y, (int, float)) and math.isfinite(y):
                    pts.append((x, y))
        # 枠の外に出た所で線を切る
        seg, segs, eps = [], [], (y1 - y0) * 1e-6 if not logy else 0
        for x, y in pts:
            if x0 - 1e-9 <= x <= x1 + 1e-9 and (y0 - eps) <= y <= (y1 + eps):
                seg.append((x, y))
            elif seg:
                segs.append(seg); seg = []
        if seg:
            segs.append(seg)
        c = CLS[i % 4]
        for sg in segs:
            d = ''.join(f'{"L" if j else "M"}{X(x):.1f},{Y(y):.1f}' for j, (x, y) in enumerate(sg))
            if p.get('fill') == i:
                o.append(f'<path d="{d}L{X(sg[-1][0]):.1f},{H - B}L{X(sg[0][0]):.1f},{H - B}Z" fill="currentColor" fill-opacity="0.15" class="{c}"/>')
            if s.get('dots'):
                o += [mark(X(x), Y(y), i, c) for x, y in sg]
            if not s.get('nolines'):
                o.append(f'<path d="{d}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"{f""" stroke-dasharray="{DASH[i % 4]}" """.rstrip() if DASH[i % 4] else ""} class="{c}"/>')
    for k, (x, y, n) in enumerate(p.get('marks', [])):
        o.append(mark(X(x), Y(y), k))
        if n:
            right = X(x) + 8 + width(chem(n), 11) < W - 4
            up = Y(y) - 8 > T + 6
            lab.append(text(X(x) + (8 if right else -8), Y(y) + (-7 if up else 15), n, 11, 'start' if right else 'end', bold=True, halo=True))
    o += lab
    if LB:
        for i, s, x, y in leg:
            yy = H - LB + 10 + y
            o.append(line(x, yy, x + 22, yy, 2.2, DASH[i % 4], CLS[i % 4]) + text(x + 27, yy + 4, s['name'], 11))
    return svg(o, H)


def hatch(x, y, w, h, gap=5, cls=''):
    """斜線の模様（pattern を使わず、線で描く：ID の重なりを避ける）"""
    out, k = [], gap
    while k < w + h:
        xa, ya = (x + k, y) if k <= w else (x + w, y + k - w)
        xb, yb = (x, y + k) if k <= h else (x + k - h, y + h)
        out.append(line(xa, ya, xb, yb, 0.9, cls=cls))
        k += gap
    return ''.join(out)


def g_bars(p):
    """items: [[名前, 値, 注?]]、unit、hi: 目立たせる番号、base: 0 以外から始めるときの値（軸に書く）、fmt"""
    items, unit = p['items'], p.get('unit', '')
    L = min(130, max(width(chem(n[0]), 12) for n in items) + 12)
    lo = p.get('base', min(0, min(v[1] for v in items)))
    hi = max(0, max(v[1] for v in items))
    vt = [str(v[2]) if len(v) > 2 and v[2] != '' else num(v[1]) for v in items]
    R = max(width(chem(t), 11.5) for t in vt) + 10
    S = lambda v: L + (v - lo) / (hi - lo) * (W - L - R)
    o = [text(4, 13, f'{p["name"]}{f"［{unit}］" if unit else ""}', 11.5)]
    y = 24
    for i, v in enumerate(items):
        a, b = S(max(lo, 0) if lo <= 0 else lo), S(v[1])
        on = i in p.get('hi', [])
        c = 'f-b' if on else 'f-a'
        o.append(text(L - 6, y + 14, v[0], 12, 'end', bold=on))
        o.append(rect(min(a, b), y + 2, abs(b - a), 16, c, 'currentColor', 1, op=0.28))
        if on:
            o.append(hatch(min(a, b), y + 2, abs(b - a), 16, 5, c))
        o.append(text(max(a, b) + 5, y + 14, vt[i], 11.5))   # 負の棒の値は 0 の線の右に書く
        y += 25
    z = S(max(lo, 0) if lo <= 0 else lo)
    o.append(line(z, 20, z, y, 1.2))
    if lo > 0:
        o.append(text(z, y + 13, f'（左端は {num(lo)}）', 10, 'middle', 'f-sub'))
        y += 16
    return svg(o, y + 6)


def g_stack(p):
    """rows: [[行の名前, [[区切りの名前, 値], …]], …]。同じ長さ＝同じ量。unit、note"""
    rows = p['rows']
    tot = max(sum(s[1] for s in r[1]) for r in rows)
    o, y = [text(4, 13, f'{p["name"]}{f"［{p["unit"]}］" if p.get("unit") else ""}', 11.5)], 24
    for r in rows:
        o.append(text(6, y + 11, r[0], 11.5, bold=True))
        y += 17
        x, small = 6, []
        for i, (n, v) in enumerate(r[1]):
            w = (W - 12) * v / tot
            c = CLS[i % 4]
            o.append(rect(x, y, w, 24, c, 'currentColor', 1.2, op=0.22))
            if i % 2:
                o.append(hatch(x, y, w, 24, 7, c))
            t = f'{n} {num(v)}'
            if width(chem(t), 11) + 6 < w:
                o.append(text(x + w / 2, y + 16, t, 11, 'middle', bold=True, halo=True))
            else:
                small.append((x + w / 2, t))
            x += w
        y += 24
        for sx, t in small:
            hw = width(chem(t), 11) / 2
            sx2 = min(max(sx, hw + 4), W - hw - 4)
            o.append(line(sx, y, sx2, y + 5, 0.8) + text(sx2, y + 16, t, 11, 'middle'))
            y += 18
        y += 8
    if p.get('note'):
        o.append(text(6, y + 10, p['note'], 11, cls='f-sub'))
        y += 16
    return svg(o, y + 2)


def g_scale(p):
    """数直線：min, max, marks: [[値, 名前]]、zones: [[下, 上, 名前]]、name、log（10 の累乗の指数を値にする）"""
    a, b = p['min'], p['max']
    X = lambda v: 18 + (v - a) / (b - a) * (W - 36)
    o = [text(4, 13, p['name'], 11.5)]
    # 名前は上下に振り分け、重なるものは段を変える
    rows, placed = [], []
    for k, (v, n) in enumerate(p['marks']):
        hw = width(chem(n), 11) / 2
        cx = min(max(X(v), hw + 4), W - hw - 4)
        r = 0
        while any(r == r2 and abs(cx - c2) < hw + h2 + 6 for r2, c2, h2 in rows):
            r += 1
        rows.append((r, cx, hw))
        placed.append((v, n, r, cx, k))
    top = 24 + 16 * (max([r for *_, r, _, _ in placed] or [0]) + 1)
    y = top + 8
    for k, z in enumerate(p.get('zones', [])):
        c = CLS[k % 4]
        o.append(rect(X(z[0]), y - 7, X(z[1]) - X(z[0]), 14, c, 'currentColor', 1, op=0.2))
        if k % 2:
            o.append(hatch(X(z[0]), y - 7, X(z[1]) - X(z[0]), 14, 6, c))
    o.append(line(14, y, W - 8, y, 1.6, head=True))
    for v in (p.get('ticks') or ticks(a, b, 7)):
        o.append(line(X(v), y - 4, X(v), y + 4, 1.1) + text(X(v), y + 19, ('10' + str(int(v)).translate(SUPS)) if p.get('log') else num(v), 10.5, 'middle', 'f-sub'))
    for v, n, r, cx, k in placed:
        ly = top - 12 - 16 * r
        o.append(line(X(v), y - 5, cx, ly + 4, 0.9, '2 2') + mark(X(v), y, k, CLS[k % 4]))
    for v, n, r, cx, k in placed:
        o.append(text(cx, top - 12 - 16 * r, n, 11, 'middle', bold=True, halo=True))
    y += 24
    for k, z in enumerate(p.get('zones', [])):
        o.append(rect(8, y + 5, 14, 9, CLS[k % 4], 'currentColor', 1, op=0.2) + (hatch(8, y + 5, 14, 9, 5, CLS[k % 4]) if k % 2 else '') + text(28, y + 14, z[2], 11))
        y += 17
    return svg(o, y + 8)


def g_energy(p):
    """エンタルピー図：levels: [[名前, 値(kJ)]]、arrows: [[番号から, 番号へ, 名前]]。上ほどエンタルピーが大きい"""
    lv = p['levels']
    lo, hi = min(v for _, v in lv), max(v for _, v in lv)
    H, T, B = p.get('H', 220), 36, 24
    Y = lambda v: T + (hi - v) / (hi - lo or 1) * (H - T - B)
    na = len(p['arrows'])
    XL = min(190, max(width(chem(n), 11.5) for n, _ in lv) + 14)
    o = [text(4, 13, 'エンタルピー（上ほど大きい）［kJ］', 11.5), line(8, H - 8, 8, 22, 1.3, head=True)]
    ys = []
    for n, v in sorted(lv, key=lambda q: -q[1]):
        y = Y(v)
        ty = y - 5
        if ys and ty < ys[-1] + 14:
            ty = y + 14
        ys.append(ty)
        o.append(line(14, y, W - 10, y, 1.8, cls='f-a') + text(18, ty, n, 11.5, bold=True, halo=True))
    for k, (i, j, n) in enumerate(p['arrows']):
        x = XL + (W - 14 - XL) * (k + 0.35) / na
        a, b = Y(lv[i][1]), Y(lv[j][1])
        o.append(line(x, a, x, b, 2, DASH[k % 4], CLS[(k + 1) % 4], head=True))
        over = x + 6 + width(chem(n), 11) > W - 4
        o.append(text(x + (-6 if over else 6), (a + b) / 2 + 4, n, 11, 'end' if over else 'start', halo=True))
    return svg(o, H)


def g_shell(p):
    """電子殻の図：atoms: [[名前, 原子核の電荷, [K, L, M, …]]]"""
    at = p['atoms']
    cw = W / len(at)
    nmax = max(len(a[2]) for a in at)
    r0 = 12
    dr = min(15, (cw / 2 - r0 - 8) / nmax)
    cy = 20 + r0 + dr * nmax
    o = []
    for k, (n, z, sh) in enumerate(at):
        cx = cw * (k + 0.5)
        o.append(circle(cx, cy, r0, 'f-b', 'currentColor', 1.2, 0.2) + text(cx, cy + 4, f'{z}+', 10.5, 'middle', bold=True))
        for i, e in enumerate(sh):
            r = r0 + dr * (i + 1)
            o.append(circle(cx, cy, r, 'f-sub'))
            last = i == len(sh) - 1
            for q in range(e):
                t = -math.pi / 2 + 2 * math.pi * q / e
                o.append(circle(cx + r * math.cos(t), cy + r * math.sin(t), 2.7, 'f-d' if last else 'f-a', 'currentColor', 0.6))
        o.append(text(cx, cy + r0 + dr * nmax + 20, n, 12, 'middle', bold=True))
        o.append(text(cx, cy + r0 + dr * nmax + 35, ' '.join(f'{"KLMN"[i]}{e}' for i, e in enumerate(sh)), 11, 'middle', 'f-sub'))
    return svg(o, cy + r0 + dr * nmax + 42)


def g_orbital(p):
    """軌道の箱：rows: [[名前, [[軌道, [各箱の電子の数]], …]], …]"""
    o, y = [], 8
    for n, orbs in p['rows']:
        o.append(text(6, y + 10, n, 12, bold=True))
        y += 18
        x = 10
        for nm, boxes in orbs:
            o.append(text(x + len(boxes) * 11, y + 38, nm, 11, 'middle', 'f-sub'))
            for e in boxes:
                o.append(rect(x, y, 22, 24))
                if e >= 1:
                    o.append(line(x + (7 if e == 2 else 11), y + 20, x + (7 if e == 2 else 11), y + 4, 1.4, cls='f-a', head=True))
                if e == 2:
                    o.append(line(x + 15, y + 4, x + 15, y + 20, 1.4, cls='f-d', head=True))
                x += 22
            x += 14
        y += 48
    return svg(o, y)


def g_shape(p):
    """分子の形：mols: [[式, 形]]。形：tetra・pyramid・bent・linear。非共有電子対を点の対で、極性を矢印で描く（dip: 合成した極性）"""
    ms = p['mols']
    cols = min(len(ms), 4) if len(ms) != 4 else 2
    cw, ch = W / cols, 132
    o = []
    def atom(x, y, s, r=12, c=''):
        return f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" class="f-bg"/>' + circle(x, y, r, c, 'currentColor', 1.3, 0.14) + text(x, y + 4, s, 11.5, 'middle', bold=True)
    def lone(x, y, ang):
        ax, ay = x + 21 * math.cos(ang), y + 21 * math.sin(ang)
        px, py = -math.sin(ang) * 4, math.cos(ang) * 4
        return circle(ax + px, ay + py, 2.1, 'f-d', 'currentColor') + circle(ax - px, ay - py, 2.1, 'f-d', 'currentColor')
    for k, m in enumerate(ms):
        cx, cy = cw * (k % cols + 0.5), ch * (k // cols) + 50
        c, e = m[2], m[3]
        kind = m[1]
        R = 36
        pos = {'linear': [(-R - 6, 0), (R + 6, 0)], 'bent': [(-29, 22), (29, 22)], 'pyramid': [(-33, 15), (4, 34), (33, 15)], 'tetra': [(0, -R), (-32, 17), (8, 32), (34, 12)]}[kind]
        for i, (dx, dy) in enumerate(pos):
            dbl = kind == 'linear' and m[4:] and m[4] == 2
            if dbl:
                o.append(line(cx, cy - 2.5, cx + dx, cy + dy - 2.5, 1.5) + line(cx, cy + 2.5, cx + dx, cy + dy + 2.5, 1.5))
            else:
                o.append(line(cx, cy, cx + dx, cy + dy, 1.5, '3 2' if (kind in ('tetra', 'pyramid') and i == len(pos) - 1) else ''))
        if kind == 'pyramid':
            o.append(lone(cx, cy, -math.pi / 2))
        if kind == 'bent':
            o.append(lone(cx, cy, -math.pi * 0.72) + lone(cx, cy, -math.pi * 0.28))
        o += [atom(cx + dx, cy + dy, e) for dx, dy in pos] + [atom(cx, cy, c, 14, 'f-a')]
        o.append(text(cx, cy + 64, f'{m[0]}　' + {'linear': '直線形', 'bent': '折れ線形', 'pyramid': '三角錐形', 'tetra': '正四面体形'}[kind], 11.5, 'middle', bold=True))
        if p.get('polar'):
            o.append(text(cx, cy + 78, '極性分子' if kind in ('bent', 'pyramid') else '無極性分子', 11, 'middle', 'f-d' if kind in ('bent', 'pyramid') else 'f-sub'))
    return svg(o, ch * math.ceil(len(ms) / cols) + 4)


def g_cell(p):
    """電池・電気分解の模式図：left・right: {el: 極板, name: 極の名前, ion: 液, rx: 反応（文字）}、mode: battery｜electro、sep: 仕切りの名前。負極・陽極（酸化が起こる極）を左に描く"""
    o = []
    l, r = p['left'], p['right']
    X0, X1, YT, YB = 40, W - 40, 62, 168
    o.append(f'<path d="M{X0},{YT + 14}V{YB}H{X1}V{YT + 14}" fill="none" stroke="currentColor" stroke-width="1.6"/>')
    o.append(f'<rect x="{X0}" y="{YT + 30}" width="{X1 - X0}" height="{YB - YT - 30}" fill="currentColor" fill-opacity="0.1" class="f-a"/>')
    if p.get('sep'):
        o.append(line(W / 2, YT + 8, W / 2, YB, 1.6, '4 3', 'f-b') + text(W / 2, YB + 14, p['sep'], 10.5, 'middle', 'f-b'))
    xs = (96, W - 96)
    for x, s in zip(xs, (l, r)):
        o.append(f'<rect x="{x - 7}" y="{YT - 6}" width="14" height="{YB - YT - 8}" class="f-bg"/>' + rect(x - 7, YT - 6, 14, YB - YT - 8, '', 'currentColor', 1.3, op=0.35))
        o.append(line(x, YT - 6, x, 24, 1.4))
        o.append(text(x, YB + 30, f'{s["name"]}（{s["el"]}）', 11.5, 'middle', bold=True))
        out = x < W / 2
        o.append(text(x + (14 if out else -14), YB - 12, s['ion'], 11, 'start' if out else 'end', halo=True))
        if s.get('gas'):
            for q, (dx, dy) in enumerate([(13, 20), (16, 4), (12, -10)]):
                o.append(circle(x + (dx if out else -dx), YT + 60 + dy, 2.6 + q * 0.4, 'f-c'))
            o.append(text(x + (22 if out else -22), YT + 50, s['gas'] + '↑', 11, 'start' if out else 'end', 'f-c', True, halo=True))
    o.append(line(xs[0], 24, xs[1], 24, 1.4))
    if p.get('mode') == 'electro':
        # 電源：長い線が正極
        m = W / 2
        plus_left = p.get('plus', 'left') == 'left'
        o.append(f'<rect x="{m - 6}" y="12" width="12" height="24" class="f-bg"/>')
        o.append(line(m - 5, 12 if plus_left else 17, m - 5, 36 if plus_left else 31, 2) + line(m + 5, 17 if plus_left else 12, m + 5, 31 if plus_left else 36, 2))
        o.append(text(m - 9, 10, '+' if plus_left else '−', 11, 'end') + text(m + 9, 10, '−' if plus_left else '+', 11))
    else:
        o.append(f'<circle cx="{W / 2}" cy="24" r="10" class="f-bg"/>' + circle(W / 2, 24, 10) + text(W / 2, 28, '負荷' if p.get('load') else 'V', 8.5 if p.get('load') else 11, 'middle'))
    # 電池：負極（左）→ 正極（右）。電気分解：陽極（左）→ 電源の正極、電源の負極 → 陰極（右）。どちらも左から右
    for a, b in [(118, 146), (214, 242)]:
        o.append(line(a, 40, b, 40, 1.8, cls='f-d', head=True))
        o.append(text((a + b) / 2, 54, '{e-}'.replace('{e-}', 'e⁻'), 11, 'middle', 'f-d', True))
    y = YB + 46
    for x, s in zip(xs, (l, r)):
        for i, t in enumerate(s['rx'] if isinstance(s['rx'], list) else [s['rx']]):
            size = 11 if width(chem(t), 11) < W / 2 - 4 else 9.5
            o.append(text(W / 4 if x < W / 2 else W * 3 / 4, y + 14 * i, t, size, 'middle'))
    nl = max(len(s['rx']) if isinstance(s['rx'], list) else 1 for s in (l, r))
    return svg(o, y + 14 * nl - 4)


def g_lattice(p):
    """単位格子：cell: bcc｜fcc｜nacl、diag: 接する方向を描く（face・body）。奥行きを斜めに描いた立方体"""
    S, ox, oy, dx, dy = 118, 40, 62, 46, -34
    P = lambda a, b, c: (ox + S * a + dx * c, oy + S * (1 - b) + dy * c)
    o = []
    for a, b in [((0, 0, 1), (1, 0, 1)), ((0, 0, 1), (0, 1, 1)), ((0, 0, 0), (0, 0, 1))]:
        o.append(line(*P(*a), *P(*b), 1, '4 3', 'f-sub'))
    for a, b in [((0, 0, 0), (1, 0, 0)), ((1, 0, 0), (1, 1, 0)), ((1, 1, 0), (0, 1, 0)), ((0, 1, 0), (0, 0, 0)), ((1, 0, 0), (1, 0, 1)), ((1, 1, 0), (1, 1, 1)), ((0, 1, 0), (0, 1, 1)), ((1, 0, 1), (1, 1, 1)), ((0, 1, 1), (1, 1, 1))]:
        o.append(line(*P(*a), *P(*b), 1.3))
    cor = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    face = [(.5, .5, 0), (.5, .5, 1), (.5, 0, .5), (.5, 1, .5), (0, .5, .5), (1, .5, .5)]
    edge = [(.5, b, c) for b in (0, 1) for c in (0, 1)] + [(a, .5, c) for a in (0, 1) for c in (0, 1)] + [(a, b, .5) for a in (0, 1) for b in (0, 1)]
    kind = p['cell']
    if p.get('diag') == 'face':
        o.append(line(*P(0, 0, 0), *P(1, 1, 0), 2.4, cls='f-d'))
    if p.get('diag') == 'body':
        o.append(line(*P(0, 0, 0), *P(1, 1, 1), 2.4, cls='f-d'))
    sets = {'bcc': [(cor, 'f-a', 8), ([(.5, .5, .5)], 'f-b', 9)], 'fcc': [(cor, 'f-a', 8), (face, 'f-b', 8)], 'nacl': [(cor + face, 'f-a', 6), (edge + [(.5, .5, .5)], 'f-b', 9)]}[kind]
    allp = sorted([(q, c, r) for pts, c, r in sets for q in pts], key=lambda t: -t[0][2])
    for q, c, r in allp:
        x, y = P(*q)
        o.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" class="f-bg"/>' + circle(x, y, r, c, 'currentColor', 1.2, 0.35 if c == 'f-a' else 0.75))
    tx, ty = 244, 48
    for i, (c, n, cnt) in enumerate(p['legend']):
        o.append(circle(tx, ty + i * 46, 6, c, 'currentColor', 1.2, 0.35 if c == 'f-a' else 0.75) + text(tx + 11, ty + 4 + i * 46, n, 11.5, bold=True))
        o.append(text(tx - 4, ty + 20 + i * 46, cnt, 11))
    if p.get('note'):
        for i, t in enumerate(p['note'].split('\n')):
            o.append(text(tx - 4, ty + len(p['legend']) * 46 + 4 + 15 * i, t, 11, cls='f-d'))
    return svg(o, 200)


def g_flow(p):
    """箱と矢印：nodes: [箱の文字（\\n で改行）]、edges: [矢印の文字]（箱の数 − 1）。縦に並べる。side: {番号: 右に添える文字}"""
    ns, es = p['nodes'], p.get('edges', [''] * (len(p['nodes']) - 1))
    side = {int(k): v for k, v in p.get('side', {}).items()}
    cx = 108 if side else W / 2
    bw = 200 if side else min(W - 20, max(width(chem(l), 12) for n in ns for l in n.split('\n')) + 28)
    o, y = [], 4
    for i, n in enumerate(ns):
        ls = n.split('\n')
        h = 16 * len(ls) + 10
        on = i in p.get('hi', [])
        o.append(rect(cx - bw / 2, y, bw, h, 'f-b' if on else 'f-a', 'currentColor', 1.6 if on else 1.2, 7, 0.14))
        o += [text(cx, y + 18 + 16 * j, t, 12, 'middle', bold=(j == 0)) for j, t in enumerate(ls)]
        if i in side:
            for j, t in enumerate(side[i].split('\n')):
                o.append(text(cx + bw / 2 + 8, y + 16 + 14 * j, t, 10.5, cls='f-d'))
        y += h
        if i < len(ns) - 1:
            el = es[i].split('\n') if es[i] else []
            gap = max(24, 14 * len(el) + 10)
            o.append(line(cx, y + 2, cx, y + gap - 1, 1.6, head=True))
            o += [text(cx + 9, y + gap / 2 + 4 + 14 * (j - (len(el) - 1) / 2), t, 11) for j, t in enumerate(el)]
            y += gap
    return svg(o, y + 4)


def g_piston(p):
    """容器の中の気体：boxes: [[名前, 体積の比 0〜1, 粒の数 | [[粒の種類の数…]], 下の説明]]。粒の数と体積の関係を見せる模式図"""
    bx = p['boxes']
    cw, H = W / len(bx), 118
    o = []
    for k, (n, vol, parts, cap) in enumerate(bx):
        x0, w = cw * k + 14, cw - 28
        base, h = 22 + H, H * vol
        o.append(f'<path d="M{x0},{22}V{base}H{x0 + w}V{22}" fill="none" stroke="currentColor" stroke-width="1.6"/>')
        o.append(rect(x0, base - h - 6, w, 6, '', 'currentColor', 1, op=0.5))
        kinds = parts if isinstance(parts, list) else [parts]
        tot = sum(kinds)
        cols = max(1, round(math.sqrt(tot * w / max(h, 8))))
        rowsn = math.ceil(tot / cols)
        seq = [i for i, c in enumerate(kinds) for _ in range(c)]
        # 種類が混ざって見えるよう、決まった順で並べかえる
        order = sorted(range(tot), key=lambda i: (i * 7) % tot if math.gcd(7, tot) == 1 else (i * 3 + i // max(1, tot // 3)) % tot)
        seq = [seq[i] for i in order]
        for i, t in enumerate(seq):
            r, c = divmod(i, cols)
            px = x0 + w * (c + 0.5 + (0.12 if r % 2 else -0.12)) / cols
            py = base - h * (r + 0.5) / rowsn
            rr = min(4.5, h / rowsn * 0.36)
            o.append(mark(px, py, 2, CLS[t % 4]) if t == 2 else circle(px, py, rr, CLS[t % 4], 'currentColor' if t % 2 == 0 else 'none', 1.5))
        o.append(text(cw * (k + 0.5), 13, n, 12, 'middle', bold=True))
        for j, t in enumerate(cap.split('\n')):
            o.append(text(cw * (k + 0.5), base + 17 + 14 * j, t, 11, 'middle'))
    y = 22 + H + 14 * max(len(b[3].split('\n')) for b in bx) + 8
    if p.get('kinds'):
        x = 10
        for i, n in enumerate(p['kinds']):
            o.append((mark(x + 5, y + 8, 2, CLS[i % 4]) if i == 2 else circle(x + 5, y + 8, 4.5, CLS[i % 4], 'currentColor' if i % 2 == 0 else 'none', 1.5)) + text(x + 14, y + 12, n, 11))
            x += 26 + width(chem(n), 11)
        y += 18
    return svg(o, y)


def g_hub(p):
    """物質量を中心にした換算の地図：hi: 使う道（mass・count・gas・soln）、vals: {mass: "4.4 g", …, mol: "0.10 mol"}"""
    v = p.get('vals', {})
    hi = p.get('hi', [])
    cx, cy = W / 2, 104
    o = []
    pos = {'mass': (62, 34, '質量', '÷ モル質量'), 'count': (W - 62, 34, '粒子の数', '÷ アボガドロ定数'), 'gas': (62, 174, '気体の体積', '÷ 22.4 L/mol'), 'soln': (W - 62, 174, '溶液の体積', '× モル濃度')}
    for k, (x, y, n, op) in pos.items():
        on = k in hi
        c = 'f-a' if on else 'f-sub'
        sx = cx + (-48 if x < cx else 48)
        sy = cy + (-14 if y < cy else 14)
        ex, ey = x + (44 if x < cx else -44), y + (14 if y < cy else -14)
        o.append(line(ex, ey, sx, sy, 2.4 if on else 1, '' if on else '3 3', c, head=on))
        o.append(f'<rect x="{x - 54}" y="{y - 18}" width="108" height="36" rx="8" class="f-bg"/>' + rect(x - 54, y - 18, 108, 36, c, 'currentColor', 1.8 if on else 1, 8, 0.16 if on else 0.04))
        o.append(text(x, y + (-2 if v.get(k) else 4), n, 11.5, 'middle', '' if on else 'f-sub', on))
        if v.get(k):
            o.append(text(x, y + 13, v[k], 11.5, 'middle', 'f-d', True))
        ly = cy - 32 if y < cy else cy + 42
        o.append(text(x, ly, op, 10.5, 'middle', '' if on else 'f-sub'))
    o.append(f'<rect x="{cx - 50}" y="{cy - 20}" width="100" height="40" rx="20" class="f-bg"/>' + rect(cx - 50, cy - 20, 100, 40, 'f-b', 'currentColor', 2, 20, 0.2))
    o.append(text(cx, cy + (-2 if v.get('mol') else 4), '物質量 n', 12, 'middle', bold=True))
    if v.get('mol'):
        o.append(text(cx, cy + 14, v['mol'], 11.5, 'middle', 'f-d', True))
    return svg(o, 200)


def g_ox(p):
    """酸化数の変化：items: [[原子の説明, 前, 後, 電子の説明]]。上ほど酸化数が大きい（上がる＝酸化、下がる＝還元）"""
    it = p['items']
    lo = min(min(a[1], a[2]) for a in it) - 1
    hi = max(max(a[1], a[2]) for a in it) + 1
    H, T, B, L = 190, 26, 44, 42
    Y = lambda v: T + (hi - v) / (hi - lo) * (H - T - B)
    o = [text(4, 13, '酸化数', 11.5)]
    step = 1 if hi - lo <= 8 else 2
    for v in range(lo, hi + 1):
        if (v - lo) % step == 0:
            o.append(line(L, Y(v), W - 8, Y(v), 0.6, cls='f-grid') + text(L - 5, Y(v) + 4, ('+' if v > 0 else '') + str(v).replace('-', '−'), 10.5, 'end', 'f-sub'))
    cw = (W - L - 8) / len(it)
    for k, (n, a, b, e) in enumerate(it):
        x = L + cw * (k + 0.38)
        up = b > a
        c = 'f-d' if up else 'f-a' if b < a else 'f-sub'
        o.append(mark(x, Y(a), 0, c))
        if a != b:
            o.append(line(x, Y(a), x, Y(b), 2.4, '' if up else '6 3', c, head=True))
        o.append(text(x + 8, (Y(a) + Y(b)) / 2 + 4, '酸化' if up else '還元' if b < a else '変化なし', 11, cls=c, bold=True, halo=True))
        o.append(text(L + cw * (k + 0.5), H - B + 20, n, 11.5, 'middle', bold=True) + text(L + cw * (k + 0.5), H - B + 35, e, 10.5, 'middle'))
    return svg(o, H)


def g_collect(p):
    """気体の捕集法（水上置換・上方置換・下方置換）の模式図と、それぞれで集める気体。show: 目立たせる方法の番号"""
    o = []
    names = [('水上置換', '水に溶けにくい'), ('上方置換', '溶けやすく、空気より軽い'), ('下方置換', '溶けやすく、空気より重い')]
    cw = W / 3
    for k, (n, why) in enumerate(names):
        cx = cw * (k + 0.5)
        on = k in p.get('show', [])
        c = 'f-b' if on else 'f-a'
        if on:
            o.append(rect(cw * k + 3, 3, cw - 6, 168 + 14 * 2, 'f-b', 'none', 1.8, 8))
        o.append(text(cx, 20, n, 12, 'middle', bold=True))
        if k == 0:
            o.append(f'<rect x="{cx - 42}" y="92" width="84" height="34" fill="currentColor" fill-opacity="0.14" class="f-a"/>' + f'<path d="M{cx - 42},80V126H{cx + 42}V80" fill="none" stroke="currentColor" stroke-width="1.4"/>')
            o.append(f'<path d="M{cx - 14},108V36Q{cx - 14},30 {cx - 8},30H{cx + 8}Q{cx + 14},30 {cx + 14},36V108" fill="none" stroke="currentColor" stroke-width="1.5"/>')
            o.append(f'<rect x="{cx - 14}" y="72" width="28" height="20" fill="currentColor" fill-opacity="0.14" class="f-a"/>')
            o.append(f'<path d="M{cx + 34},60V116H{cx + 2}V100" fill="none" stroke="currentColor" stroke-width="2.4" class="{c}"/>')
            o.append(circle(cx + 1, 84, 3, c) + circle(cx - 4, 64, 3.4, c) + circle(cx + 4, 48, 3.4, c))
        elif k == 1:
            o.append(f'<path d="M{cx - 16},116V44Q{cx - 16},36 {cx - 8},36H{cx + 8}Q{cx + 16},36 {cx + 16},44V116" fill="none" stroke="currentColor" stroke-width="1.5"/>')
            o.append(line(cx, 126, cx, 56, 2.4, cls=c, head=True))
            o += [circle(cx + a, b, 3.2, c) for a, b in ((-8, 48), (8, 46), (-9, 64), (9, 66))]
        else:
            o.append(f'<path d="M{cx - 16},44V116Q{cx - 16},124 {cx - 8},124H{cx + 8}Q{cx + 16},124 {cx + 16},116V44" fill="none" stroke="currentColor" stroke-width="1.5"/>')
            o.append(line(cx, 34, cx, 104, 2.4, cls=c, head=True))
            o += [circle(cx + a, b, 3.2, c) for a, b in ((-8, 114), (8, 115), (-9, 98), (9, 96))]
        ws = why.split('、')
        for j, t in enumerate(ws):
            o.append(text(cx, 142 + 13 * j, t, 10.5, 'middle'))
        for j, t in enumerate(p['gases'][k].split('\n')):
            o.append(text(cx, 142 + 13 * 2 + 4 + 14 * j, t, 11, 'middle', bold=True))
    return svg(o, 206)


def g_tubes(p):
    """試験管の色：items: [[試薬・イオン, 色の値(#rrggbb) | null, 名前, 沈殿 true/false]]。色の名前を必ず文字でも書く"""
    it = p['items']
    cols = min(4, len(it))
    cw = W / cols
    o = []
    for k, (n, col, cap, ppt) in enumerate(it):
        cx, y0 = cw * (k % cols + 0.5), 24 + 128 * (k // cols)
        o.append(text(cx, y0 - 8, n, 11.5, 'middle', bold=True))
        if col:
            if ppt:
                o.append(f'<path d="M{cx - 12},{y0 + 52}V{y0 + 62}Q{cx - 12},{y0 + 74} {cx},{y0 + 74}Q{cx + 12},{y0 + 74} {cx + 12},{y0 + 62}V{y0 + 52}Z" data-chem-color="{esc(col)}" style="fill:{esc(col)}" stroke="currentColor" stroke-width="0.8"/>')
            else:
                o.append(f'<path d="M{cx - 12},{y0 + 22}V{y0 + 62}Q{cx - 12},{y0 + 74} {cx},{y0 + 74}Q{cx + 12},{y0 + 74} {cx + 12},{y0 + 62}V{y0 + 22}Z" data-chem-color="{esc(col)}" style="fill:{esc(col)}"/>')
        o.append(f'<path d="M{cx - 13},{y0}V{y0 + 62}Q{cx - 13},{y0 + 75} {cx},{y0 + 75}Q{cx + 13},{y0 + 75} {cx + 13},{y0 + 62}V{y0}" fill="none" stroke="currentColor" stroke-width="1.4"/>' + line(cx - 13, y0 + 22, cx + 13, y0 + 22, 0.8))
        for j, t in enumerate(cap.split('\n')):
            o.append(text(cx, y0 + 90 + 13 * j, t, 11, 'middle'))
    return svg(o, 24 + 128 * math.ceil(len(it) / cols))


GEN = {k[2:]: v for k, v in list(globals().items()) if k.startswith('g_') and callable(v)}


def draw(spec):
    g = spec.get('gen')
    if g not in GEN:
        raise ValueError(f'図の種類 {g} がありません（{"・".join(GEN)}）')
    return GEN[g](spec)
