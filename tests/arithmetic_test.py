#!/usr/bin/env python3
"""tools/check_arithmetic.py が、正しい式を通し、誤った式を見つけることを確かめる。"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import check_arithmetic as C  # noqa: E402

GOOD = [
    r'$\dfrac{2.00\times965}{9.65\times10^{4}}=2.00\times10^{-2}\,\mathrm{mol}$',
    r'$1.8\times10^{-5}/4.0\times10^{-10}=4.5\times10^{4}$',           # 数どうしの割り算
    r'$(12\times8+8)/1000\times10^{-4}=1.040\times10^{-5}$',
    r'$7-\log_{10}2^{1.5}=7-0.45=6.55$',
    r'$\sqrt{0.8}=\boldsymbol{0.89}$',
    r'$0.500\,\mathrm{L}=500\,\mathrm{mL}$',                            # 単位が違うものは比べない
    r'\[884+3\times32=980=888+92\]',
    r'$-2+717=715\,\mathrm{kJ/mol}$',
    r'$\mathrm{pH}+2.0=8.0$',                                           # 記号の入った辺は飛ばす
]
# 実際に見つかった誤りと、同じ型の誤り
BAD = [
    r'$8.0+32=36\,\mathrm{g}$',
    r'$2+717=715\,\mathrm{kJ/mol}$',
    r'$884+3\times32=976=888+92$',
    r'$(19.8-10.0)\times0.100=0.980\times10^{-3}\,\mathrm{mol}$',
    r'$0.800\times\dfrac{0.049}{1.049}\fallingdotseq0.038$',
    r'$\dfrac{2.00\times965}{9.65\times10^{4}}=2.00\times10^{-3}$',
    r'$\log_{10}4.4\fallingdotseq0.70$',
]
fail = 0
for t in GOOD:
    if C.check_text(t)[1]:
        fail += 1
        print('正しい式を誤りとした', t)
for t in BAD:
    if not C.check_text(t)[1]:
        fail += 1
        print('誤りを見逃した', t)
n, bad = C.scan()
if n < 7000:
    fail += 1
    print('比べた等式が少ない（読み取りが壊れていないか）', n)
allow = json.loads((ROOT / 'tools/arithmetic_allow.json').read_text(encoding='utf-8'))['allow']
if not all(e['why'] for es in allow.values() for e in es):
    fail += 1
    print('理由のない許容がある')
print(f'{len(GOOD) + len(BAD) + 2 - fail} 件成功、{fail} 件失敗')
sys.exit(1 if fail else 0)
