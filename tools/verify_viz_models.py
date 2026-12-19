#!/usr/bin/env python3
"""図の計算モデル（js/viz/models.js）の独立検算：python3 tools/verify_viz_models.py
JS とは別のアルゴリズムで同じ量を計算し、tests/golden/viz-models.json に書く（JS の tests/viz.test.mjs が照合する）。

滴定（JS：log[H⁺] の二分法）
  電荷収支 h + CB − Kw/h − CA·n̄(h) = 0 に h·D(h) をかけた多項式（D は弱酸の段の分配関数）を作り、
  mpmath の polyroots（50 桁）で根を求め、正の実根（ただ 1 つ）を選ぶ。
分布（JS：級数と連分数で正則化不完全ガンマ関数）
  mpmath.gammainc(3/2, x, inf, regularized=True)（50 桁）、規格化・平均・最確値は mpmath.quad（数値積分）と微分。

  --check  書かずに、いまの tests/golden/viz-models.json と同じ値になるかだけを確かめる（tests/run.mjs から）

必要：pip3 install mpmath（検証だけに使う。アプリは使わない）
"""
import json
import random
import sys
from pathlib import Path

CHECK = '--check' in sys.argv
try:
    import mpmath as mp
except ImportError:
    if CHECK:
        print('mpmath がないので独立検算の再計算を省きました（pip3 install mpmath）。照合は tests/viz.test.mjs が保存済みの値で行います')
        sys.exit(0)
    sys.exit('mpmath が必要です： pip3 install mpmath')

mp.mp.dps = 50
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'tests' / 'golden' / 'viz-models.json'


# ---------------------------------------------------------------- 滴定
def solve_h(CA, CB, steps, Kw):
    """steps：[{'strong': True} | {'Ka': 数}]。多項式の正の実根"""
    s = sum(1 for x in steps if x.get('strong'))
    Ks = [mp.mpf(x['Ka']) for x in steps if not x.get('strong')]
    m = len(Ks)
    CA, CB, Kw = mp.mpf(CA), mp.mpf(CB), mp.mpf(Kw)
    # D(h) = Σ_j (Π_{i≤j} K_i)·h^(m−j)、N(h) = Σ_j j·(Π_{i≤j} K_i)·h^(m−j)。係数は h の高い次数から
    prod = [mp.mpf(1)]
    for K in Ks:
        prod.append(prod[-1] * K)
    D = [prod[j] for j in range(m + 1)]            # h^(m−j) の係数 → 次数 m−j
    N = [j * prod[j] for j in range(m + 1)]

    def poly_from(coeffs_by_power):                # {次数: 係数} → 高い次数からの列
        deg = max(coeffs_by_power)
        return [coeffs_by_power.get(d, mp.mpf(0)) for d in range(deg, -1, -1)]

    P = {}

    def add(power, c):
        P[power] = P.get(power, mp.mpf(0)) + c
    # h·D·(h + CB) − Kw·D − CA·h·(s·D + N) = 0
    for j in range(m + 1):
        p = m - j
        add(p + 2, D[j])
        add(p + 1, CB * D[j])
        add(p, -Kw * D[j])
        add(p + 1, -CA * (s * D[j] + N[j]))
    coeffs = poly_from(P)
    while coeffs and coeffs[0] == 0:
        coeffs.pop(0)
    roots = mp.polyroots(coeffs, maxsteps=400, extraprec=200)
    pos = [r.real for r in roots if abs(r.imag) < mp.mpf('1e-30') * max(1, abs(r.real)) and r.real > 0]
    if len(pos) != 1:
        raise RuntimeError(f'正の実根が {len(pos)} 個（CA={CA}, CB={CB}, steps={steps}）')
    return pos[0]


def point(acid, base, Vb, Kw):
    V = mp.mpf(acid['V']) + Vb
    CA = mp.mpf(acid['C']) * acid['V'] / V
    CB = mp.mpf(base['C']) * Vb / V
    h = solve_h(CA, CB, acid['steps'], Kw)
    return float(-mp.log10(h))


# 酸の例（電離定数は OpenStax『Chemistry 2e』付録 H、25 ℃。テストの入力としてだけ使う）
ACIDS = {
    'HCl': [{'strong': True}],
    'H2SO4(高校)': [{'strong': True}, {'strong': True}],
    'H2SO4(Ka2)': [{'strong': True}, {'Ka': 1.2e-2}],
    'CH3COOH': [{'Ka': 1.8e-5}],
    'HF': [{'Ka': 6.4e-4}],
    'H2CO3': [{'Ka': 4.3e-7}, {'Ka': 4.7e-11}],
    'H3PO4': [{'Ka': 7.5e-3}, {'Ka': 6.2e-8}, {'Ka': 4.2e-13}],
    'HCN': [{'Ka': 4.9e-10}],
}

cases = []
# 教科書の例（OpenStax 14.7 Example 14.21・14.22、表 14.2 の体積）
for name in ('HCl', 'CH3COOH'):
    for Vb in (0, 5, 10, 12.5, 15, 20, 22, 24, 24.5, 24.9, 25, 25.1, 25.5, 26, 28, 30, 35, 37.5, 40, 45, 50):
        acid = {'C': 0.100, 'V': 25.00, 'steps': ACIDS[name]}
        cases.append({'kind': 'titration', 'acid': acid, 'base': {'C': 0.100}, 'Vb': Vb, 'Kw': 1.0e-14, 'pH': point(acid, {'C': 0.100}, Vb, 1.0e-14), 'why': f'{name} 25.00 mL・0.100 mol/L を 0.100 mol/L NaOH で'})
# THE-ACB-003 の条件
for name in ('H2SO4(高校)', 'H2SO4(Ka2)'):
    acid = {'C': 0.10, 'V': 10.0, 'steps': ACIDS[name]}
    for Vb in (0, 3.125, 6.25, 9.375, 11.0, 12.0, 12.4, 12.5, 12.6, 13.0, 15.0, 20.0):
        cases.append({'kind': 'titration', 'acid': acid, 'base': {'C': 0.16}, 'Vb': Vb, 'Kw': 1.0e-14, 'pH': point(acid, {'C': 0.16}, Vb, 1.0e-14), 'why': f'THE-ACB-003：{name} 0.10 mol/L・10.0 mL を 0.16 mol/L NaOH で'})
# ばらつかせた条件（濃度 10⁻⁵〜1 mol/L、中和点の前後）
rng = random.Random(20261219)
for k in range(60):
    name = rng.choice(list(ACIDS))
    acid = {'C': float(f'{10 ** rng.uniform(-5, 0):.3g}'), 'V': rng.choice([10.0, 20.0, 25.0]), 'steps': ACIDS[name]}
    base = {'C': float(f'{10 ** rng.uniform(-5, 0):.3g}')}
    Veq = len(ACIDS[name]) * acid['C'] * acid['V'] / base['C']
    Vb = float(f'{Veq * rng.uniform(0, 1.6):.4g}')
    cases.append({'kind': 'titration', 'acid': acid, 'base': base, 'Vb': Vb, 'Kw': 1.0e-14, 'pH': point(acid, base, Vb, 1.0e-14), 'why': f'ばらつき {name}'})

# ---------------------------------------------------------------- 分布
def Q(x):
    return mp.gammainc(mp.mpf(3) / 2, x, mp.inf, regularized=True)


def g(x):
    return 2 * mp.sqrt(x / mp.pi) * mp.e ** (-x)


norm = mp.quad(g, [0, 1, 10, mp.inf])
mean = mp.quad(lambda x: x * g(x), [0, 1, 10, mp.inf])
peak = mp.findroot(lambda x: mp.diff(g, x), 0.4)
mb = {'kind': 'mb', 'norm': float(norm), 'mean': float(mean), 'peak': float(peak), 'peakHeightReduced': float(g(peak)),
      'Q': [], 'why': 'mpmath（50 桁）：数値積分・微分・不完全ガンマ関数'}
for x in (0.01, 0.1, 0.5, 1, 1.5, 2, 3, 5, 10, 20, 30, 48.1, 54.1, 72.2, 100, 200):
    mb['Q'].append([x, float(Q(x))])
R = mp.mpf('1.380649e-23') * mp.mpf('6.02214076e23')
for T in (300, 400):
    for Ea in (120e3, 180e3):
        x = Ea / (R * T)
        mb['Q'].append([float(x), float(Q(x))])
mb['R'] = float(R)

# ---------------------------------------------------------------- 緩衝領域の端（JS は比の二分法。ここは式で直接）
# 隣り合う化学種の比は r_j = K_j / h なので、r = 0.1 になるのは h = 10·K_j、r = 10 になるのは h = K_j/10。
# その h になる滴下量は、電荷収支を Vb について解いた式（Vb の 1 次式）で求まる：
#   Vb = Va·(Ca·n̄(h) − h + Kw/h) / (Cb + h − Kw/h)
def nbar(h, steps):
    s = sum(1 for x in steps if x.get('strong'))
    Ks = [mp.mpf(x['Ka']) for x in steps if not x.get('strong')]
    w = [mp.mpf(1)]
    for j, K in enumerate(Ks):
        w.append(w[-1] * K / h)
    tot = sum(w)
    return s + sum(j * wj for j, wj in enumerate(w)) / tot


def vb_at(h, acid, base, Kw):
    h, Kw = mp.mpf(h), mp.mpf(Kw)
    return acid['V'] * (acid['C'] * nbar(h, acid['steps']) - h + Kw / h) / (base['C'] + h - Kw / h)


def buffer_regions(acid, base, Vend, Kw=1.0e-14):
    out = []
    weak = [i for i, x in enumerate(acid['steps']) if not x.get('strong')]
    h0 = solve_h(acid['C'], 0, acid['steps'], Kw)
    for i in weak:
        K = mp.mpf(acid['steps'][i]['Ka'])
        r0 = K / h0
        if r0 > 10:
            continue
        V0 = mp.mpf(0) if r0 >= mp.mpf('0.1') else vb_at(10 * K, acid, base, Kw)
        if V0 > Vend:
            continue
        V1 = mp.mpf(0) if r0 >= 10 else vb_at(K / 10, acid, base, Kw)
        toEnd = bool(V1 > Vend or V1 < 0)                # 範囲の中で 10 に届かない（h = K/10 が強塩基でも作れないときは負になる）
        out.append({'step': i + 1, 'V0': float(V0), 'V1': float(Vend if toEnd else V1), 'fromStart': bool(r0 >= mp.mpf('0.1')), 'toEnd': toEnd, 'r0': float(r0)})
    return out


buffers = []
for why, acid, base, Vend in [
    ('リン酸 0.1 mol/L・10 mL、NaOH 0.1、〜40 mL', {'C': 0.1, 'V': 10, 'steps': ACIDS['H3PO4']}, {'C': 0.1}, 40),
    ('リン酸 〜100 mL', {'C': 0.1, 'V': 10, 'steps': ACIDS['H3PO4']}, {'C': 0.1}, 100),
    ('炭酸 0.1 mol/L・10 mL', {'C': 0.1, 'V': 10, 'steps': ACIDS['H2CO3']}, {'C': 0.1}, 30),
    ('THE-ACB-003 硫酸（Ka2）', {'C': 0.10, 'V': 10.0, 'steps': ACIDS['H2SO4(Ka2)']}, {'C': 0.16}, 20),
    ('酢酸 0.1 mol/L・25 mL', {'C': 0.100, 'V': 25.0, 'steps': ACIDS['CH3COOH']}, {'C': 0.100}, 50),
    ('HF 0.01 mol/L・20 mL', {'C': 0.01, 'V': 20.0, 'steps': ACIDS['HF']}, {'C': 0.02}, 20),
    ('HCN 0.1 mol/L・10 mL', {'C': 0.1, 'V': 10.0, 'steps': ACIDS['HCN']}, {'C': 0.1}, 20),
    ('Ka₁ = 100 の 2 価の酸 1.0×10⁻³ mol/L', {'C': 1e-3, 'V': 10.0, 'steps': [{'Ka': 1e2}, {'Ka': 1e-7}]}, {'C': 1e-3}, 40),
]:
    buffers.append({'why': why, 'acid': acid, 'base': base, 'Vmax': Vend, 'regions': buffer_regions(acid, base, mp.mpf(Vend))})

new = {'generator': 'tools/verify_viz_models.py', 'cases': cases, 'mb': mb, 'buffers': buffers}
if CHECK:
    old = json.loads(OUT.read_text(encoding='utf-8'))
    bad = [c['why'] + f' Vb={c["Vb"]}' for c, o in zip(new['cases'], old['cases']) if abs(c['pH'] - o['pH']) > 1e-12 or c['Vb'] != o['Vb']]
    bad += [f'Q({a})' for (a, q), (b, r) in zip(new['mb']['Q'], old['mb']['Q']) if abs(q - r) > 1e-14 * abs(r) or a != b]
    for nb, ob in zip(new['buffers'], old.get('buffers', [])):
        if len(nb['regions']) != len(ob['regions']) or any(a['step'] != b['step'] or a['fromStart'] != b['fromStart'] or a['toEnd'] != b['toEnd'] or abs(a['V0'] - b['V0']) > 1e-12 * max(1, abs(b['V0'])) or abs(a['V1'] - b['V1']) > 1e-12 * max(1, abs(b['V1'])) for a, b in zip(nb['regions'], ob['regions'])):
            bad.append('緩衝領域 ' + nb['why'])
    if len(new['cases']) != len(old['cases']) or len(new['mb']['Q']) != len(old['mb']['Q']) or len(new['buffers']) != len(old.get('buffers', [])) or bad:
        sys.exit('tests/golden/viz-models.json が再計算と合いません：' + '、'.join(bad[:5]))
    print(f'再計算が保存済みの値と一致（滴定 {len(cases)} 件・Q {len(mb["Q"])} 点・緩衝領域 {len(buffers)} 件）')
    sys.exit(0)
OUT.write_text(json.dumps(new, ensure_ascii=False, indent=0), encoding='utf-8')
print(f'滴定 {len(cases)} 件・分布（規格化 {float(norm):.15f}・平均 {float(mean):.15f}・最確 {float(peak):.15f}・Q {len(mb["Q"])} 点）・緩衝領域 {len(buffers)} 件を {OUT.relative_to(ROOT)} に書きました')
