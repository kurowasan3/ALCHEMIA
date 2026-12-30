#!/usr/bin/env python3
"""計算エンジン（js/calc/）とは別に Python で書いた計算で、検証用の問題と期待値を作る。

  python3 tools/verify_calc_independent.py      → tests/golden/independent-cases.json を作り直す
  node tests/calc-independent.test.mjs          → JS のツールに同じ入力を与えて、期待値と照らす

方針
- JS のコードは読まない・呼ばない。使うのは「仕様」（高校化学の慣例と、アプリが文書で定める約束）と、
  図鑑の原子量（data/zukan.json の exam。データであって計算ではない）、CRC の水蒸気圧の表（出典から写した値）だけ。
  約束：1 atm = 1.013×10⁵ Pa、760 mmHg = 1 atm、t ℃ = t + 273 K、R = 8.31×10³ Pa·L/(K·mol)、標準状態 22.4 L/mol。
- 化学式の読み取り・連立方程式（分数で厳密に）・補間などは、ここで独立に書く。
- 境界の入力（分数の係数・逆向き・水の状態・負の温度差・0・負・単位）を多めに作る。乱数は固定（再現できる）。
"""
import json
import math
import random
import re
from fractions import Fraction as F
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'tests' / 'golden' / 'independent-cases.json'
rng = random.Random(20261212)

# ---------------------------------------------------------------- 原子量（データ）と化学式（独立の実装）
Z = json.loads((ROOT / 'data' / 'zukan.json').read_text(encoding='utf-8'))
AW = {e['sym']: (e['exam'] if e.get('exam') is not None else round(e['mass'], 1)) for e in Z['elements']['elements']}


def formula_atoms(s):
    s = re.sub(r'\((s|l|g|aq|黒鉛)\)$', '', s)
    stack = [{}]
    i = 0
    while i < len(s):
        c = s[i]
        if c == '(':
            stack.append({}); i += 1
        elif c == ')':
            i += 1
            m = re.match(r'\d+', s[i:]); k = int(m.group()) if m else 1; i += len(m.group()) if m else 0
            top = stack.pop()
            for el, n in top.items(): stack[-1][el] = stack[-1].get(el, 0) + n * k
        else:
            m = re.match(r'([A-Z][a-z]?)(\d*)', s[i:])
            el, n = m.group(1), int(m.group(2) or 1)
            stack[-1][el] = stack[-1].get(el, 0) + n
            i += len(m.group())
    return stack[0]


def M(s):
    return sum(AW[el] * n for el, n in formula_atoms(s).items())


def fr(x):
    """係数を文字列に：1 は省く、分数は a/b"""
    x = F(x)
    if x == 1: return ''
    return str(x.numerator) if x.denominator == 1 else f'{x.numerator}/{x.denominator}'


def parse_side(side):
    out = []
    for t in side.split(' + '):
        m = re.match(r'^(\d+/\d+|\d+)?(.+)$', t.strip())
        out.append((F(m.group(1)) if m.group(1) else F(1), m.group(2)))
    return out


def eq_vec(eq):
    L, R = eq.split(' -> ')
    v = {}
    for c, sp in parse_side(L): v[sp] = v.get(sp, 0) - c
    for c, sp in parse_side(R): v[sp] = v.get(sp, 0) + c
    return v


def vec_eq(v):
    L = [f'{fr(-c)}{k}' for k, c in v.items() if c < 0]
    R = [f'{fr(c)}{k}' for k, c in v.items() if c > 0]
    return ' + '.join(L) + ' -> ' + ' + '.join(R) if L and R else None


def rank(vecs):
    keys = sorted({k for v in vecs for k in v})
    A = [[F(v.get(k, 0)) for k in keys] for v in vecs]
    r = 0
    for c in range(len(keys)):
        p = next((i for i in range(r, len(A)) if A[i][c] != 0), None)
        if p is None: continue
        A[r], A[p] = A[p], A[r]
        for i in range(len(A)):
            if i != r and A[i][c] != 0:
                f = A[i][c] / A[r][c]
                A[i] = [a - f * b for a, b in zip(A[i], A[r])]
        r += 1
    return r


cases = []


def add(family, tool, vals, pick, expect, why, aw=None):
    c = {'family': family, 'tool': tool, 'vals': vals, 'pick': pick, 'expect': expect, 'why': why}
    if aw: c['aw'] = aw
    cases.append(c)


def num(x, sig=4):
    """入力欄に入れる数（有効数字 sig 桁）。指数のときは ×10^ の形"""
    if x == 0: return '0'
    e = math.floor(math.log10(abs(x)))
    if -3 <= e <= 4:
        d = max(0, sig - 1 - e)
        return f'{x:.{d}f}'
    m = x / 10 ** e
    return f'{m:.{sig - 1}f}×10^{e}'


def val(s):
    """num() の文字列を、JS が読むのと同じ数に戻す（期待値の計算は入力した値そのものを使う）"""
    s = s.replace('×10^', 'e')
    return float(s)


# ---------------------------------------------------------------- 1. 反応エンタルピーと反応量
RX = [
    ('2H2(g) + O2(g) -> 2H2O(l)', -572), ('H2(g) + 1/2O2(g) -> H2O(l)', -286), ('N2(g) + 3H2(g) -> 2NH3(g)', -92),
    ('CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', -891), ('C3H8(g) + 5O2(g) -> 3CO2(g) + 4H2O(l)', -2219),
    ('CaCO3(s) -> CaO(s) + CO2(g)', 178), ('2NO2(g) -> N2O4(g)', -57), ('C2H6(g) + 7/2O2(g) -> 2CO2(g) + 3H2O(l)', -1561),
]
GAS = {'H2', 'O2', 'N2', 'NH3', 'CH4', 'CO2', 'C3H8', 'NO2', 'C2H6'}   # N2O4 は沸点約 21 ℃ で、標準状態（0 ℃）では気体でない（ツールの判定が正しかった）
for k in range(48):
    eq, dH0 = rng.choice(RX)
    terms = [t for _, side in (('L', eq.split(' -> ')[0]), ('R', eq.split(' -> ')[1])) for t in parse_side(side)]
    i = rng.randrange(len(terms)); coef, spk = terms[i]; sp = re.sub(r'\(.*\)$', '', spk)
    unit = rng.choice(['kJ', 'kJ/mol'])
    D = dH0 if unit == 'kJ' else round(dH0 / float(coef))
    dHeq = D * (float(coef) if unit == 'kJ/mol' else 1)
    trans = rng.choice(['none', 'reverse', 'scale', 'both'])
    kk = rng.choice(['2', '1/2', '3/2', '3']) if trans in ('scale', 'both') else '1'
    s = -1 if trans in ('reverse', 'both') else 1
    vals = {'eq': eq, 'dH': str(D), 'dH@u': unit, 'trans': trans, 'k': kk, 'sp': str(i), 'amt': ''}
    add('rxnheat', 'rxnheat', dict(vals), {'result': '式の ΔH'}, dHeq * s * float(F(kk)), f'{eq}・{unit}（{sp} 基準）・{trans} {kk}')
    au = rng.choice(['mol', 'g'] + (['L'] if sp in GAS else []))
    amt = rng.choice([0.25, 0.50, 1.5, 2.0, 0.10])
    n = amt if au == 'mol' else (amt * 10 / M(sp) if au == 'g' else amt * 10 / 22.4)
    a_in = num(amt if au == 'mol' else amt * 10, 3)
    n = val(a_in) if au == 'mol' else (val(a_in) / M(sp) if au == 'g' else val(a_in) / 22.4)
    vals.update({'trans': 'none', 'amt': a_in, 'amt@u': au})
    add('rxnheat', 'rxnheat', vals, {'ask': 'q'}, dHeq * n / float(coef), f'{eq}・{sp} {a_in} {au}（式 1 組の ΔH × n ÷ 係数）')

# ---------------------------------------------------------------- 2. ヘスの法則（式の倍数を分数で作り、目的の式を組み立てる）
BASE = {
    'C': 'C(s) + O2(g) -> CO2(g)', 'H2': 'H2(g) + 1/2O2(g) -> H2O(l)', 'CO': 'CO(g) + 1/2O2(g) -> CO2(g)',
    'CH4': 'CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', 'C2H4': 'C2H4(g) + 3O2(g) -> 2CO2(g) + 2H2O(l)',
    'C2H6': 'C2H6(g) + 7/2O2(g) -> 2CO2(g) + 3H2O(l)', 'vap': 'H2O(l) -> H2O(g)', 'C2H2': 'C2H2(g) + 5/2O2(g) -> 2CO2(g) + H2O(l)',
}
COEFS = [F(1), F(-1), F(2), F(-2), F(1, 2), F(-1, 2), F(3, 2), F(-3, 2), F(3)]
made = 0
while made < 40:
    keys = rng.sample(list(BASE), rng.choice([2, 3]))
    vecs = [eq_vec(BASE[k]) for k in keys]
    if rank(vecs) < len(vecs): continue
    cs = [rng.choice(COEFS) for _ in keys]
    tgt = {}
    for c, v in zip(cs, vecs):
        for sp, x in v.items(): tgt[sp] = tgt.get(sp, 0) + c * x
    tgt = {k: x for k, x in tgt.items() if x != 0}
    te = vec_eq(tgt)
    if not te: continue
    hs = [rng.randint(-2500, 300) for _ in keys]
    vals = {'mode': 'eqs', 'target': te, 'e4': '', 'h4': ''}
    for j in range(3):
        vals[f'e{j + 1}'] = BASE[keys[j]] if j < len(keys) else ''
        vals[f'h{j + 1}'] = str(hs[j]) if j < len(keys) else ''
    add('hess', 'hess', vals, {'result': 'ΔH'}, float(sum(c * h for c, h in zip(cs, hs))), f'目的の式 = {" + ".join(f"({c})×{k}" for c, k in zip(cs, keys))}')
    made += 1
# 生成エンタルピーから（問題文の値）
FORM = [('CH4(g) + 2O2(g) -> CO2(g) + 2H2O(l)', {'CH4(g)': -75, 'CO2(g)': -394, 'H2O(l)': -286}),
        ('C2H5OH(l) + 3O2(g) -> 2CO2(g) + 3H2O(g)', {'C2H5OH(l)': -277, 'CO2(g)': -394, 'H2O(g)': -242}),
        ('4NH3(g) + 5O2(g) -> 4NO(g) + 6H2O(g)', {'NH3(g)': -46, 'NO(g)': 90, 'H2O(g)': -242}),
        ('2CO(g) + O2(g) -> 2CO2(g)', {'CO(g)': -111, 'CO2(g)': -394})]
for eq, ov in FORM:
    v = eq_vec(eq)
    add('hess', 'hess', {'mode': 'formation', 'target': eq, 'ov': ', '.join(f'{k}={x}' for k, x in ov.items())}, {'result': 'ΔH'},
        float(sum(c * ov.get(k, 0) for k, c in v.items())), f'Σ係数×ΔfH（単体 0）：{eq}')

# ---------------------------------------------------------------- 3. 結合エネルギー（構造式から数えた結合の数）
BONDS = {'H2': {'H-H': 1}, 'Cl2': {'Cl-Cl': 1}, 'HCl': {'H-Cl': 1}, 'N2': {'N#N': 1}, 'NH3': {'N-H': 3}, 'CH4': {'C-H': 4},
         'O2': {'O=O': 1}, 'CO2': {'C=O(CO2)': 2}, 'H2O': {'O-H': 2}, 'C2H4': {'C=C': 1, 'C-H': 4}, 'C2H6': {'C-C': 1, 'C-H': 6},
         'C2H2': {'C#C': 1, 'C-H': 2}, 'Br2': {'Br-Br': 1}, 'HBr': {'H-Br': 1}}
BRX = ['H2 + Cl2 -> 2HCl', 'N2 + 3H2 -> 2NH3', 'CH4 + 2O2 -> CO2 + 2H2O', 'C2H4 + H2 -> C2H6', '2H2 + O2 -> 2H2O',
       'C2H2 + 2H2 -> C2H6', '2C2H6 + 7O2 -> 4CO2 + 6H2O', 'H2 + Br2 -> 2HBr', 'C2H2 + H2 -> C2H4']
for k in range(30):
    eq = rng.choice(BRX)
    v = eq_vec(eq.replace(' -> ', ' -> '))
    used = sorted({b for sp in v for b in BONDS[sp]})
    E = {b: rng.randint(150, 1100) for b in used}
    brk = sum(-c * n * E[b] for sp, c in v.items() if c < 0 for b, n in BONDS[sp].items())
    frm = sum(c * n * E[b] for sp, c in v.items() if c > 0 for b, n in BONDS[sp].items())
    eqg = ' -> '.join(' + '.join(f'{t}(g)' for t in side.split(' + ')) for side in eq.split(' -> '))
    add('bond', 'bond', {'eq': eqg, 'ov': ', '.join(f'{b}={x}' for b, x in E.items())}, {'result': 'ΔH'}, float(brk - frm), f'{eq}：Σ切れる − Σ生じる')

# ---------------------------------------------------------------- 4. 気体の状態方程式（単位・R の単位系を変える）
PF = {'Pa': 1, 'kPa': 1e3, 'MPa': 1e6, 'atm': 1.013e5, 'mmHg': 1.013e5 / 760}
VF = {'L': 1, 'mL': 1e-3, 'm3': 1e3}
R0 = 8.31e3
for k in range(48):
    unk = rng.choice(['P', 'V', 'n', 'T'])
    sysk = rng.choice(['PaL', 'SI', 'atmL', 'custom'])
    R = 8.3e3 if sysk == 'custom' else R0
    P = rng.uniform(2e4, 8e5); V = rng.uniform(0.2, 40); T = rng.uniform(200, 900)
    vals = {'unk': unk, 'sys': sysk, 'nmode': 'mol'}
    if sysk == 'custom': vals['Rc'] = '8.3×10^3'
    pu, vu, tu = rng.choice(list(PF)), rng.choice(list(VF)), rng.choice(['K', 'C'])
    pin = num(P / PF[pu], 3); vin = num(V / VF[vu], 3); tin = num(T - 273 if tu == 'C' else T, 3)
    Pv, Vv, Tv = val(pin) * PF[pu], val(vin) * VF[vu], val(tin) + (273 if tu == 'C' else 0)
    nin = num(rng.uniform(0.01, 3), 3); nv = val(nin)
    if unk != 'P': vals.update({'P': pin, 'P@u': pu})
    if unk != 'V': vals.update({'V': vin, 'V@u': vu})
    if unk != 'T': vals.update({'T': tin, 'T@u': tu})
    if unk != 'n': vals.update({'n': nin, 'n@u': 'mol'})
    exp = {'P': nv * R * Tv / Vv, 'V': nv * R * Tv / Pv, 'n': Pv * Vv / (R * Tv), 'T': Pv * Vv / (nv * R)}[unk]
    label = {'P': '圧力', 'V': '体積', 'n': '物質量', 'T': '温度'}[unk]
    add('idealgas', 'idealgas', vals, {'result': label}, exp, f'{unk} を求める（P {pu}・V {vu}・T {tu}・R {sysk}）')

# ---------------------------------------------------------------- 5. 混合気体・分圧・水上置換
CRC = [(0, 0.61129), (5, 0.87260), (10, 1.2281), (15, 1.7056), (20, 2.3388), (25, 3.1690), (30, 4.2455), (35, 5.6267), (40, 7.3814), (45, 9.5898),
       (50, 12.344), (55, 15.752), (60, 19.932), (65, 25.022), (70, 31.176), (75, 38.563), (80, 47.373), (85, 57.815), (90, 70.117), (95, 84.529), (100, 101.32)]


def vp(t):  # CRC 84 の表、あいだは ln P を 1/T（T = t + 273.15）について直線で補間 [Pa]（v0.5.3 の仕様）
    for (t0, p0), (t1, p1) in zip(CRC, CRC[1:]):
        if t0 <= t <= t1:
            if t == t0: return p0 * 1e3
            if t == t1: return p1 * 1e3
            x0, x1, x = 1 / (t0 + 273.15), 1 / (t1 + 273.15), 1 / (t + 273.15)
            return math.exp(math.log(p0) + (math.log(p1) - math.log(p0)) * (x - x0) / (x1 - x0)) * 1e3


for k in range(16):
    a, b = rng.sample(['N2', 'O2', 'H2', 'CO2', 'Ar', 'CH4'], 2)
    ua, ub = rng.choice(['mol', 'g']), rng.choice(['mol', 'g'])
    ain, bin_ = num(rng.uniform(0.05, 1.0) * (M(a) if ua == 'g' else 1), 3), num(rng.uniform(0.05, 1.0) * (M(b) if ub == 'g' else 1), 3)
    na = val(ain) / (M(a) if ua == 'g' else 1); nb = val(bin_) / (M(b) if ub == 'g' else 1)
    vals = {'mode': 'mix', 'fA': a, 'nA': ain, 'nA@u': ua, 'fB': b, 'nB': bin_, 'nB@u': ub, 'fC': '', 'nC': ''}
    if k % 2:
        Pt = val(num(rng.uniform(5e4, 3e5), 3)); vals.update({'know': 'Pt', 'Pt': num(Pt, 3), 'Pt@u': 'Pa'})
    else:
        V, t = val(num(rng.uniform(1, 20), 3)), val(num(rng.uniform(0, 200), 3))
        vals.update({'know': 'VT', 'V': num(V, 3), 'V@u': 'L', 't': num(t, 3), 't@u': 'C'})
        Pt = (na + nb) * R0 * (t + 273) / V
    add('partial', 'partial', vals, {'result': f'{a} の分圧'}, Pt * na / (na + nb), f'分圧 = 全圧 × モル分率（{ua}・{ub}）')
for k in range(16):
    t = rng.choice([12, 18, 23, 25, 27, 31, 37, 48, 62, 83])
    Pt, V = val(num(rng.uniform(95, 103), 4)), val(num(rng.uniform(50, 900), 3))
    pg = Pt * 1e3 - vp(t)
    vals = {'mode': 'water', 'formula': '', 'Pt': num(Pt, 4), 'Pt@u': 'kPa', 't': str(t), 't@u': 'C', 'V': num(V, 3), 'V@u': 'mL', 'pw': ''}
    add('water', 'partial', vals, {'result': '物質量'}, pg * V * 1e-3 / (R0 * (t + 273)), f'水上置換 {t} ℃（CRC の表・補間）')
for k in range(8):
    Pi, V, t = val(num(rng.uniform(1e3, 9e4), 3)), val(num(rng.uniform(1, 10), 3)), rng.choice([0, 27, 127])
    vals = {'mode': 'back', 'formula': '', 'Pi': num(Pi, 3), 'Pi@u': 'Pa', 'V': num(V, 3), 'V@u': 'L', 't': str(t), 't@u': 'C', 'Pt': '', 'Rc': '8.3×10^3'}
    add('partial', 'partial', vals, {'result': '成分の物質量'}, Pi * V / (8.3e3 * (t + 273)), '分圧からの逆算（問題文の R = 8.3×10³）')

# ---------------------------------------------------------------- 6. 熱量・熱の収支・比熱・モル比熱
for k in range(16):
    cm = rng.choice(['c', 'C', 'Cm'])
    dT = rng.choice([12.5, -7.4, 30.0, -0.8, 55.0])
    vals = {'mode': 'q', 'cmode': cm, 'tmode': rng.choice(['tt', 'dT'])}
    if cm == 'c': m, c = val(num(rng.uniform(10, 500), 3)), rng.choice([4.2, 0.39, 2.1, 0.90]); vals.update({'m': num(m, 3), 'm@u': 'g', 'c': str(c), 'c@u': 'J/(g·K)'}); cap = m * c
    elif cm == 'C': C = val(num(rng.uniform(100, 2000), 3)); vals.update({'C': num(C, 3), 'C@u': 'J/K'}); cap = C
    else: n, Cm = val(num(rng.uniform(0.1, 3), 3)), rng.choice([75.3, 29.1, 25.0]); vals.update({'n': num(n, 3), 'n@u': 'mol', 'Cm': str(Cm), 'Cm@u': 'J/(mol·K)'}); cap = n * Cm
    if vals['tmode'] == 'dT': vals.update({'dT': str(dT), 'dT@u': 'dK'})
    else:
        t1 = rng.choice([20.0, 25.0, 0.0, -10.0]); vals.update({'t1': f'{t1:.1f}', 't1@u': 'C', 't2': f'{t1 + dT:.1f}', 't2@u': 'C'})
    add('heat', 'heat', vals, {'result': '熱量'}, cap * dT, f'Q = ({cm})×ΔT、ΔT = {dT}（{vals["tmode"]}）')
for k in range(8):
    m1, m2 = rng.choice([50, 100, 200]), rng.choice([50, 150, 250])
    c1, c2 = rng.choice([4.2, 0.39, 0.45]), 4.2
    t1, t2 = rng.choice([80.0, 95.0, 60.0]), rng.choice([10.0, 20.0, 0.0])
    vals = {'mode': 'mix', 'm1': str(m1), 'm1@u': 'g', 'c1': str(c1), 'c1@u': 'J/(g·K)', 't1': f'{t1:.1f}', 't1@u': 'C', 'm2': str(m2), 'm2@u': 'g', 'c2': str(c2), 'c2@u': 'J/(g·K)', 't2': f'{t2:.1f}', 't2@u': 'C'}
    add('heat', 'heat', vals, {'result': '混ぜた後'}, (m1 * c1 * t1 + m2 * c2 * t2) / (m1 * c1 + m2 * c2), '熱の収支 Σmc(t − tᵢ) = 0（℃ で）')
for k in range(8):
    f, M_ = rng.choice([('NaOH', None), ('KOH', None), ('NH4NO3', None), ('Mg', None)])
    g = rng.choice([1.0, 2.0, 4.0]); dT = rng.choice([6.6, -3.2, 11.2])
    m = rng.choice([50, 100, 216])
    vals = {'mode': 'rxn', 'tmode': 'dT', 'm': str(m), 'm@u': 'g', 'c': '4.18', 'c@u': 'J/(g·K)', 'dT': str(dT), 'dT@u': 'dK', 'formula': f, 'n': f'{g:.2f}', 'n@u': 'g'}
    add('heat', 'heat', vals, {'result': '反応エンタルピー'}, -(m * 4.18 * dT) / 1000 / (g / M(f)), f'ΔH = −mcΔT / n（{f} {g} g）')

# ---------------------------------------------------------------- 7. 収率・純度
YRX = [('CaCO3 -> CaO + CO2', 0, 1), ('2NaHCO3 -> Na2CO3 + H2O + CO2', 0, 1), ('2Mg + O2 -> 2MgO', 0, 2), ('Fe2O3 + 3CO -> 2Fe + 3CO2', 0, 2)]
for k in range(18):
    eq, ri, pi = rng.choice(YRX)
    terms = parse_side(eq.split(' -> ')[0]) + parse_side(eq.split(' -> ')[1])
    nr, rsp = terms[ri]; np_, psp = terms[pi]
    S = val(num(rng.uniform(5, 50), 3)); pur = rng.choice([80.0, 90.0, 95.0, 100.0]); Y = rng.choice([70.0, 85.0, 100.0])
    theo = S * pur / 100 / M(rsp) * float(np_ / nr) * M(psp)
    tgt = rng.choice(['purity', 'product', 'yield'])
    vals = {'eq': eq, 'target': tgt, 'r': str(ri), 'p': str(pi), 'sample': num(S, 3), 'sample@u': 'g'}
    if tgt == 'product':
        vals.update({'purity': f'{pur:.1f}', 'purity@u': '%', 'yield': f'{Y:.1f}', 'yield@u': '%'})
        add('yield', 'yield', vals, {'ask': 'm'}, theo * Y / 100, f'{eq}：純度 {pur} %・収率 {Y} %')
    elif tgt == 'yield':
        A = val(num(theo * Y / 100, 4)); vals.update({'purity': f'{pur:.1f}', 'purity@u': '%', 'actual': num(A, 4), 'actual@u': 'g'})
        add('yield', 'yield', vals, {'ask': 'Y'}, A / theo * 100, f'{eq}：収率 = 実際 / 理論 × 100')
    else:
        A = val(num(S / M(rsp) * float(np_ / nr) * M(psp) * pur / 100, 4)); vals.update({'actual': num(A, 4), 'actual@u': 'g'})
        add('yield', 'yield', vals, {'ask': 'pur'}, A / M(psp) * float(nr / np_) * M(rsp) / S * 100, f'{eq}：純度 = 反応した原料 / 試料 × 100')

# ---------------------------------------------------------------- 8. 計算しないはずの入力（境界）
ERR = [
    ('idealgas', {'unk': 'V', 'sys': 'PaL', 'nmode': 'mol', 'P': '1.0×10^5', 'P@u': 'Pa', 'n': '1.0', 'n@u': 'mol', 'T': '-274', 'T@u': 'C'}, '0 K 未満'),
    ('idealgas', {'unk': 'V', 'sys': 'PaL', 'nmode': 'mol', 'P': '0', 'P@u': 'Pa', 'n': '1.0', 'n@u': 'mol', 'T': '300', 'T@u': 'K'}, '圧力 0'),
    ('idealgas', {'unk': 'V', 'sys': 'PaL', 'nmode': 'mol', 'P': '1.0×10^5', 'P@u': 'Pa', 'n': '-1', 'n@u': 'mol', 'T': '300', 'T@u': 'K'}, '負の物質量'),
    ('idealgas', {'unk': 'V', 'sys': 'custom', 'Rc': '8.31', 'nmode': 'mol', 'P': '1.0×10^5', 'P@u': 'Pa', 'n': '1.0', 'n@u': 'mol', 'T': '300', 'T@u': 'K'}, 'R の単位の取り違え（8.31 を Pa·L として）'),
    ('heat', {'mode': 'q', 'cmode': 'c', 'tmode': 'dT', 'm': '100', 'm@u': 'g', 'c': '4.2', 'c@u': 'J/(g·K)', 'dT': '0', 'dT@u': 'dK'}, '温度変化 0'),
    ('heat', {'mode': 'q', 'cmode': 'c', 'tmode': 'tt', 'm': '-5', 'm@u': 'g', 'c': '4.2', 'c@u': 'J/(g·K)', 't1': '20', 't1@u': 'C', 't2': '30', 't2@u': 'C'}, '負の質量'),
    ('rxnheat', {'eq': '2H2(g) + O2(g) -> 2H2O(l)', 'dH': '-572', 'dH@u': 'kJ', 'trans': 'scale', 'k': '0', 'sp': '0', 'amt': ''}, '倍数 0'),
    ('rxnheat', {'eq': '2H2(g) + O2(g) -> 2H2O(l)', 'dH': '0', 'dH@u': 'kJ', 'trans': 'none', 'k': '1', 'sp': '0', 'amt': ''}, 'ΔH = 0'),
    ('partial', {'mode': 'water', 'formula': '', 'Pt': '3.0', 'Pt@u': 'kPa', 't': '27', 't@u': 'C', 'V': '100', 'V@u': 'mL', 'pw': ''}, '水蒸気圧 ≥ 全圧'),
    ('hess', {'mode': 'eqs', 'target': 'C(s) + O2(g) -> CO(g)', 'e1': 'C(s) + O2(g) -> CO2(g)', 'h1': '-394', 'e2': '', 'h2': ''}, 'つり合わない目的の式'),
    ('bond', {'eq': 'H2(g) + Cl2(g) -> 2HCl(g)', 'ov': 'H-H=0'}, '結合エネルギー 0'),
    ('gasvol', {'eq': '2H2 + O2 -> 2H2O', 'cond': 'same', 'v0': '-10', 'v0@u': 'mL', 'v1': '20', 'v1@u': 'mL'}, '負の体積'),
    ('yield', {'eq': 'CaCO3 -> CaO + CO2', 'target': 'yield', 'r': '0', 'p': '1', 'sample': '10', 'sample@u': 'g', 'purity': '', 'actual': '9.0', 'actual@u': 'g'}, '理論量（5.6 g）をこえる生成物（収率 > 100 %）'),
]
for tool, vals, why in ERR:
    add('error', tool, vals, None, 'error', why)

# ---------------------------------------------------------------- 9. 単位の換算と有効数字（readQty に直接）
QTY = [('101.3', 'kPa', 'pressure', 101300, 4), ('1.5', 'MPa', 'pressure', 1.5e6, 2), ('760', 'mmHg', 'pressure', 1.013e5, None), ('2.0', 'atm', 'pressure', 2.026e5, 2),
       ('2.50', 'kJ', 'energy', 2500, 3), ('250', 'mmol', 'amount', 0.25, None), ('500.', 'mL', 'volume', 0.5, 3), ('1.0×10^-3', 'm3', 'volume', 1.0, 2),
       ('27', 'C', 'temp', 300, 3), ('25.0', 'C', 'temp', 298, 3), ('-23', 'C', 'temp', 250, 3), ('0.0', 'C', 'temp', 273, 3), ('100.0', 'C', 'temp', 373, 3),
       ('6.7', 'dK', 'tempDiff', 6.7, 2), ('-5.0', 'dK', 'tempDiff', -5.0, 2), ('0.0250', 'mol', 'amount', 0.025, 3)]
for t, u, dim, v, sig in QTY:
    cases.append({'family': 'qty', 'text': t, 'unit': u, 'dim': dim, 'expect': v, 'sig': sig,
                  'why': f'{t} {u} → 基準の単位で {v}' + (f'（有効数字 {sig} 桁）' if sig else '')})

# ---------------------------------------------------------------- 10. 水溶液の物質量（G1）と反応する量・残る量（G2）（v0.5.4）
# 既存の 337 件を変えないよう、別の乱数列を使う
rng2 = random.Random(20261213)
CU = {'mol/L': 1.0, 'mmol/L': 1e-3}
VU = {'mL': 1e-3, 'L': 1.0}
# 中和の反応式と係数（JS の反応式の読み取りとは別に、ここで係数を書く）
NEUT = [('HCl + NaOH -> NaCl + H2O', [1, 1]), ('H2SO4 + 2NaOH -> Na2SO4 + 2H2O', [1, 2]), ('2HCl + Ca(OH)2 -> CaCl2 + 2H2O', [2, 1]),
        ('CH3COOH + NaOH -> CH3COONa + H2O', [1, 1]), ('H2SO4 + 2NH3 -> (NH4)2SO4', [1, 2]), ('(COOH)2 + 2NaOH -> (COONa)2 + 2H2O', [1, 2]),
        ('H3PO4 + 3NaOH -> Na3PO4 + 3H2O', [1, 3]), ('Na2CO3 + 2HCl -> 2NaCl + H2O + CO2', [1, 2])]
for k in range(24):
    eq, nu = NEUT[k % len(NEUT)]
    cu, vu = rng2.choice(list(CU)), rng2.choice(list(VU))
    c = rng2.choice([0.0500, 0.100, 0.125, 0.200, 0.500, 1.00]) / CU[cu]
    ml = rng2.choice([10.0, 12.5, 20.0, 25.0, 50.0])
    vol = ml if vu == 'mL' else ml / 1000   # 同じ量を mL か L で入れる
    cs, vs = num(c, 3), num(vol, 3)
    n = val(cs) * CU[cu] * val(vs) * VU[vu]
    vals = {'eq': eq, 'a0k': 'soln', 'a0c': cs, 'a0c@u': cu, 'a0': vs, 'a0@u': vu}
    add('soln', 'stoich', dict(vals), {'ask': 'n0'}, n, f'{eq}：{cs} {cu} × {vs} {vu} の物質量 n = cV')
    if k % 2 == 0:   # 一方だけ：相手の反応する量 = 係数の比
        add('react', 'stoich', dict(vals), {'ask': 'd1'}, n / nu[0] * nu[1], f'{eq}：一方だけ与えたとき、必要な {eq.split(" + ")[1].split(" ->")[0]} の量（係数の比 {nu[0]}:{nu[1]}）')
    else:            # 両方：限定反応物から反応する量、残る量
        m = n / nu[0] * nu[1] * rng2.choice([0.5, 0.8, 1.25, 2.0])
        ms = num(m * 1e3, 3)
        v2 = dict(vals, a1k='amount', a1=ms, **{'a1@u': 'mmol'})
        mm = val(ms) * 1e-3
        xi = min(n / nu[0], mm / nu[1])
        add('react', 'stoich', dict(v2), {'ask': 'c0'}, xi * nu[0], f'{eq}：両方の量から、反応する酸の量')
        add('react', 'stoich', dict(v2), {'ask': 'c1'}, xi * nu[1], f'{eq}：両方の量から、反応する塩基の量')
        rest = (0, n - xi * nu[0]) if n / nu[0] > mm / nu[1] else (1, mm - xi * nu[1])
        if rest[1] > 1e-12: add('react', 'stoich', dict(v2), {'ask': f'r{rest[0]}'}, rest[1], f'{eq}：残る量 = はじめ − 反応する量')
        if rest[1] > 1e-12:   # 不足分：過剰な方がすべて反応するのに、限定反応物があと必要な量
            lim, ex, nl, ne = (1, 0, mm, n) if rest[0] == 0 else (0, 1, n, mm)
            add('react', 'stoich', dict(v2), {'ask': f's{lim}'}, ne / nu[ex] * nu[lim] - nl, f'{eq}：不足分 = 過剰な方の量 ÷ 係数 × 係数 − 限定反応物の量')
for f, cs, cu, vs, vu in [('NaCl', '0.200', 'mol/L', '500', 'mL'), ('NaOH', '0.100', 'mol/L', '250.0', 'mL'), ('CuSO4', '50.0', 'mmol/L', '2.00', 'L'), ('HCl', '1.00', 'mol/L', '22.4', 'mL')]:
    n = val(cs) * CU[cu] * val(vs) * VU[vu]
    add('soln', 'mole', {'formula': f, 'kind': 'soln', 'c': cs, 'c@u': cu, 'q': vs, 'q@u': vu}, {'ask': 'm'}, n * M(f), f'{f} {cs} {cu} × {vs} {vu} の溶質の質量 = cV × M')

# ---------------------------------------------------------------- 11. 電気分解・電池（v0.9.0）
# 既存の件を変えないよう、別の乱数列を使う。反応ごとの「電子 1 mol あたりの変化」を、ここで手で書いた係数から計算する
rng3 = random.Random(20261226)
FC = 96500.0
# (反応式, 装置, 物質, 電子の係数, 物質の係数, 気体か, 電極の固体の増減 [(化学式, 係数)] または None, 極)
HALVES = [('Cu^2+ + 2e- -> Cu', 'elec', 'Cu', 2, 1, False, [('Cu', 1)], '陰極'), ('Ag+ + e- -> Ag', 'elec', 'Ag', 1, 1, False, [('Ag', 1)], '陰極'),
          ('Al^3+ + 3e- -> Al', 'elec', 'Al', 3, 1, False, [('Al', 1)], '陰極'), ('Cu -> Cu^2+ + 2e-', 'elec', 'Cu', 2, 1, False, [('Cu', -1)], '陽極'),
          ('2H2O -> O2 + 4H+ + 4e-', 'elec', 'O2', 4, 1, True, None, '陽極'), ('2Cl- -> Cl2 + 2e-', 'elec', 'Cl2', 2, 1, True, None, '陽極'),
          ('2H2O + 2e- -> H2 + 2OH-', 'elec', 'H2O', 2, 2, False, None, '陰極'), ('1/2O2 + H2O + 2e- -> 2OH-', 'cell', 'O2', 2, F(1, 2), True, None, '正極'),
          ('Pb + SO4^2- -> PbSO4 + 2e-', 'cell', 'PbSO4', 2, 1, False, [('PbSO4', 1), ('Pb', -1)], '負極'),
          ('PbO2 + 4H+ + SO4^2- + 2e- -> PbSO4 + 2H2O', 'cell', 'PbO2', 2, 1, False, [('PbSO4', 1), ('PbO2', -1)], '正極'),
          ('Ag2O + H2O + 2e- -> 2Ag + 2OH-', 'cell', 'Ag', 2, 2, False, [('Ag', 2), ('Ag2O', -1)], '正極')]
IU = {'A': 1.0, 'mA': 1e-3}
for k in range(66):
    eq, dev, sp, z, nu, gas, solid, pole = HALVES[k % len(HALVES)]
    iu = rng3.choice(list(IU)); amp = rng3.choice([0.200, 0.500, 1.00, 2.50, 9.65]); istr = num(amp / IU[iu], 3)
    sec = rng3.choice([600, 965, 1930, 3661, 7720, 9000]); form = rng3.choice(['s', 'min', 'h', 'jp'])
    if form == 's': ts, tu = str(sec), 's'
    elif form == 'min': sec = 60 * (sec // 60); ts, tu = str(sec // 60), 'min'
    elif form == 'h': sec = 3600 * max(1, sec // 3600); ts, tu = str(sec // 3600), 'h'
    else: ts, tu = (f'{sec // 3600}時間' if sec >= 3600 else '') + f'{sec % 3600 // 60}分{sec % 60}秒', 's'
    eff = rng3.choice([None, None, 90.0, 62.5])
    charge = val(istr) * IU[iu] * sec
    used = charge * (eff / 100 if eff else 1)
    ne = used / FC
    n = ne * float(F(nu) / z)
    vals = {'dev': dev, 'eq': eq, 'sp': sp, 'dir': 'fwd', 'src': 'It', 'I': istr, 'I@u': iu, 't': ts, 't@u': tu, 'eff': num(eff, 3) if eff else ''}
    lab = f'{eq}：{istr} {iu} × {ts} {tu}' + (f'、電流効率 {eff} %' if eff else '')
    add('electro', 'faraday', dict(vals), {'ask': 'Q'}, charge, lab + ' の電気量')
    add('electro', 'faraday', dict(vals), {'ask': 'n'}, n, lab + f' の {sp} の物質量')
    add('electro', 'faraday', dict(vals), {'ask': 'm'}, n * M(sp), lab + f' の {sp} の質量')
    if gas: add('electro', 'faraday', dict(vals), {'ask': 'V'}, n * 22.4, lab + f' の {sp} の体積')
    if solid: add('electro', 'faraday', dict(vals), {'result': f'{pole}の質量変化'}, ne / z * sum(a * M(f) for f, a in solid), lab + f' の{pole}の質量変化')
    # 逆算：量 → 時間・電流・電流効率
    g = num(n * M(sp), 4); need = val(g) / M(sp) * float(F(z) / F(nu)) * FC
    inv = dict(vals, dir='inv', a=g, **{'a@u': 'g'})
    if k % 3 == 0: add('electro', 'faraday', dict(inv, t=''), {'ask': 't'}, need / (eff / 100 if eff else 1) / (val(istr) * IU[iu]), lab + ' を逆算した時間')
    if k % 3 == 1: add('electro', 'faraday', dict(inv, I=''), {'ask': 'I'}, need / (eff / 100 if eff else 1) / sec, lab + ' を逆算した電流')
    if k % 3 == 2: add('electro', 'faraday', dict(inv, eff=''), {'ask': 'eff'}, need / charge * 100, lab + ' から求めた電流効率')
for k in range(30):
    a, b = rng3.sample(HALVES, 2)
    g = num(rng3.choice([0.108, 0.635, 1.08, 2.54, 5.00]), 3)
    e = val(g) / M(a[2]) * float(F(a[3]) / F(a[4])); n2 = e * float(F(b[4]) / F(b[3]))
    vals = {'eq1': a[0], 's1': a[2], 'a': g, 'a@u': 'g', 'eq2': b[0], 's2': b[2]}
    add('electro', 'series', dict(vals), {'ask': 'ne'}, e, f'直列：{a[2]} {g} g の電子（{a[0]}）')
    add('electro', 'series', dict(vals), {'ask': 'm2'}, n2 * M(b[2]), f'直列：{a[2]} {g} g → {b[2]} の質量（{b[0]}）')
for vals, why in [({'eq': 'Cu^2+ + e- -> Cu'}, '電荷がつり合わない'), ({'eq': 'Zn + Cu^2+ -> Zn^2+ + Cu'}, '電子がない'), ({'eq': 'Cu^2+ + 2e- -> Cu', 'I': '0'}, '電流 0'), ({'eq': 'Cu^2+ + 2e- -> Cu', 'eff': '100.1'}, '電流効率 > 100 %')]:
    add('error', 'faraday', {'dev': 'elec', 'dir': 'fwd', 'src': 'It', 'I': '1.0', 'I@u': 'A', 't': '100', 't@u': 's', 'eff': '', **vals}, None, 'error', why)

OUT.write_text(json.dumps({'generator': 'tools/verify_calc_independent.py', 'seed': 20261212, 'cases': cases}, ensure_ascii=False, indent=1), encoding='utf-8')
from collections import Counter
print(f'{len(cases)} 件を {OUT.relative_to(ROOT)} に書きました', dict(Counter(c['family'] for c in cases)))
