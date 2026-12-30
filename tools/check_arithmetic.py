#!/usr/bin/env python3
"""問題文・答え・解説の数値の等式（a = b、a ≒ b）を、KaTeX の式から読み取って計算し直す検査。

  python3 tools/check_arithmetic.py            検査（許容表にない食い違いがあれば終了コード 1）
  python3 tools/check_arithmetic.py --list     許容表にあるものも含めて全部出す

- 記号や化学式が入った辺は計算できないので飛ばす。＝でつながる両辺がどちらも数だけのときに比べる。
- 許す差：表示の最後の桁の丸め（0.51 目盛り）か、途中の値の丸めとして 1 %。足し算・引き算だけの式は末位の 1 目盛り。
- 単位が両辺に書いてあって違うもの（0.500 L = 500 mL、2.00 mol = 80.0 g）は数だけでは比べられないので飛ばす。
- 確かめたうえで問題ないとわかったものは tools/arithmetic_allow.json に理由つきで書く。
計算の筋道の正しさ（法則の選び方・条件）は、この検査ではわからない。
"""
import glob
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

UN=r'\\(?:mathrm|text|textrm|rm)\s*\{(?:[^{}]|\{[^{}]*\})*\}(?:\^\{?-?\d+\}?)?'
def grp(s,i):
    d=0
    for j in range(i,len(s)):
        if s[j]=='{':d+=1
        elif s[j]=='}':
            d-=1
            if d==0:return s[i+1:j],j+1
    raise ValueError
def conv(s):
    s=s.replace('\\left','').replace('\\right','').replace('\\bigl','').replace('\\bigr','').replace('\\Bigl','').replace('\\Bigr','').replace('\\dfrac','\\frac').replace('\\tfrac','\\frac')
    s=re.sub(r'\\boldsymbol|\\displaystyle|\\,|\\;|\\!|\\ |\\quad|~|&','',s)
    s=re.sub(r'\\(cancel|underline|boxed|mathbf|bm)(?=\{)','',s)
    if re.search(r'\\mathrm\{p[HKO]', s) or re.search(r'\\text\{[^{}]*[^\x00-\x7f倍個分秒時間日年本枚回約]', s):   # 記号や、物質名の入った辺
        raise ValueError(s)
    s=re.sub(UN,' ',s)
    out='';i=0
    while i<len(s):
        if s.startswith('\\frac',i):
            i+=5
            while s[i]==' ':i+=1
            if s[i]!='{':raise ValueError
            a,i=grp(s,i)
            while s[i]==' ':i+=1
            if s[i]!='{':raise ValueError
            b,i=grp(s,i); out+='(('+conv(a)+')/('+conv(b)+'))'
        elif s.startswith('\\sqrt',i):
            i+=5
            n='2'
            if s[i]=='[': k=s.index(']',i); n=s[i+1:k]; i=k+1
            a,i=grp(s,i); out+='(('+conv(a)+')**(1/('+n+')))'
        elif s[i]=='^':
            i+=1
            if s[i]=='{': a,i=grp(s,i)
            else: a=s[i];i+=1
            out+='**('+conv(a)+')'
        elif s[i]=='{': a,i=grp(s,i); out+='('+conv(a)+')'
        elif s.startswith('\\times',i): out+='*';i+=6
        elif s.startswith('\\cdot',i): out+='*';i+=5
        elif s.startswith('\\div',i): out+='/';i+=4
        elif s.startswith('\\log_{10}',i): out+=' L10 ';i+=9
        elif s.startswith('\\log',i): out+=' L10 ';i+=4
        elif s.startswith('\\ln',i): out+=' LN ';i+=3
        elif s[i] in '0123456789.+-*/() ': out+=s[i];i+=1
        elif s[i] in '−':out+='-';i+=1
        else: raise ValueError(s[i:i+10])
    return out
def ev(s):
    c=conv(s).strip()
    if not re.search(r'\d',c):raise ValueError
    c=re.sub(r'(L10|LN)\s*(\d+\.?\d*(?:\s*\*\s*10\*\*\(\s*-?\d+\s*\)|\*\*\([\d.]+\))?|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))',lambda m:('math.log10' if m[1]=='L10' else 'math.log')+'('+m[2]+')',c)
    if 'L10' in c or 'LN' in c: raise ValueError
    c=re.sub(r'(?<=[\d)])\s+(?=[\d(])','*',c) if re.search(r'[\d)]\s+\(',c) else c
    c=re.sub(r'(?<=[\d)])\s*(?=\()','*',c); c=re.sub(r'\)\s*(?=[\dm])',')*',c)
    c=re.sub(r'(?<=\d)\s*(?=math)','*',c).replace('log10*(','log10(').replace('log*(','log(')
    c=re.sub(r'(?<![\d.])0+(?=\d)','',c)
    c=re.sub(r'(?<![\d.*])([1-9](?:\.\d+)?)\s*\*\s*10\*\*\((\s*-?\d+)\)',r'(\1*10**(\2))',c)   # 1.8×10^-5/4.0×10^-10 は 2 つの数の割り算
    if re.search(r'\d\s+\d',c):raise ValueError
    v=eval(c,{'math':math,'__builtins__':{}})
    if isinstance(v,complex):raise ValueError
    return float(v)
def prec(s):
    """最終表記の相対誤差の許容。単独の数だけ"""
    t=re.sub(UN,'',s); t=re.sub(r'\\boldsymbol|\\,|\\;|[{}\s$]','',t)
    m=re.fullmatch(r'[-+]?(\d+\.?\d*)(?:\\times10\^?(-?\d+))?\.?',t)
    if not m:return None
    d=m[1]; dec=len(d.split('.')[1]) if '.' in d else 0
    if '.' not in d: 
        z=len(d)-len(d.rstrip('0')); ulp=10**z
    else: ulp=10**-dec
    return ulp/float(d) if float(d) else None

def add_ulp(s):
    """足し算・引き算だけの辺（2+717 など）なら、項の最後の桁の目盛りのうち最も粗いもの。ほかは None"""
    t = re.sub(UN, '', s)
    t = re.sub(r'\\boldsymbol|\\,|\\;|[{}\s]', '', t)
    if not re.fullmatch(r'[-+]?\d+\.?\d*(?:[-+]\d+\.?\d*)+', t):
        t = re.sub(r'\d+\\times\d+(?![.\d])', '1', t)   # 整数どうしの積は正確な値
        if not re.fullmatch(r'[-+]?\d+\.?\d*(?:[-+]\d+\.?\d*)+', t):
            return None
    return max(10 ** -len(x.split('.')[1]) if '.' in x else 1 for x in re.findall(r'\d+\.?\d*', t))


def plain(s):
    """数 1 個か、足し算・引き算だけの辺（掛け算と足し算が混ざる 884+3\\times32 も含む）"""
    return not re.search(r'frac|sqrt|log|/|\^|\.\d*\\times|\\times\d*\.', re.sub(UN, '', s))


def texts(o, k=''):
    if isinstance(o, dict):
        for a, b in o.items():
            yield from texts(b, f'{k}.{a}')
    elif isinstance(o, list):
        for a, b in enumerate(o):
            yield from texts(b, f'{k}.{a}')
    elif isinstance(o, str) and k.endswith('tex'):
        yield k, o


def units(s):
    """辺に書いてある単位（数の部分は除く）。書いていなければ空"""
    return ''.join(re.sub(r'[\\,;\s{}]|mathrm|textrm|text', '', u) for u in re.findall(UN, s))


MATH = re.compile(r'\\\[(.+?)\\\]|(?<!\\)\$(.+?)(?<!\\)\$', re.S)
LINE = re.compile(r'\\\\|\\qquad|\\quad|，|,\s|\\Rightarrow|\\therefore|;|&|\\text\{より\}|より')
EQ = re.compile(r'(=|\\approx|\\fallingdotseq|\\simeq|\\risingdotseq|≒)')


def check_text(t):
    """(比べた数, [(左の値, 右の値, 左の式, 右の式)])"""
    n, bad = 0, []
    for g in MATH.finditer(t):
        for line in LINE.split(g[1] or g[2]):
            parts, prev = EQ.split(line), None
            for s in parts[::2]:
                try:
                    v = ev(s)
                except Exception:   # 記号・化学式・文字の入った辺
                    prev = None
                    continue
                if prev is not None:
                    a, sa = prev
                    ua, ub = units(sa), units(s)
                    if not (ua and ub and ua != ub):
                        n += 1
                        tol = max([x for x in (prec(sa), prec(s)) if x] or [0]) * 0.51 + 1e-9
                        big = max(abs(a), abs(v))
                        u = add_ulp(sa) or add_ulp(s)
                        lim = max(tol * big, 1.01 * u) if u and plain(sa) and plain(s) else max(tol, 0.01) * big   # 和・差は末位の 1 目盛りまで
                        if abs(a - v) > lim:
                            bad.append((a, v, sa.strip(), s.strip()))
                prev = (v, s)
    return n, bad


def scan(content=ROOT / 'content'):
    n, out = 0, []
    for f in sorted(glob.glob(str(content / 'problems/*/*/problem.json'))):
        p = json.loads(Path(f).read_text(encoding='utf-8'))
        for k, t in texts({'statement': p['statement'], 'answer': p['answer'], 'solutions': p['solutions'], 'idea': p.get('idea')}):
            m, bad = check_text(t)
            n += m
            out += [(p['id'], *b) for b in bad]
    return n, out


def key(sa, sb):
    return re.sub(r'\s+', '', f'{sa}={sb}')


def main():
    allow = json.loads((ROOT / 'tools/arithmetic_allow.json').read_text(encoding='utf-8'))['allow']
    n, bad = scan()
    left = {(i, e['eq']) for i, es in allow.items() for e in es}
    rest = []
    for i, a, b, sa, sb in bad:
        k = (i, key(sa, sb))
        if k in left:
            left.discard(k)
        elif not any(e['eq'] == k[1] for e in allow.get(i, [])):
            rest.append((i, a, b, sa, sb))
    if '--list' in sys.argv:
        for i, a, b, sa, sb in bad:
            print(i, f'{a:.6g} / {b:.6g}', key(sa, sb))
    for i, a, b, sa, sb in rest:
        print(f'食い違い {i}：{a:.6g} と {b:.6g}　{key(sa, sb)}')
    for i, e in sorted(left):
        print(f'許容表にあるが、もう食い違わない {i}：{e}')
    print(f'数値の等式 {n} 件を再計算、食い違い {len(rest)} 件（許容表 {len(bad) - len(rest)} 件）')
    return 1 if rest or left else 0


if __name__ == '__main__':
    sys.exit(main())
