#!/usr/bin/env python3
"""解説の補足（explain.json）の検査が、誤りを見逃さないか：python3 tests/explain_validator_test.py
正しい補足（THE-ACB-003・INO-PPT-016）を少しずつ壊して、validate_content.check_explain がエラーを出すか確かめる。"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import validate_content as V  # noqa: E402
from content_lib import load_explain, load_knowledge, load_problems  # noqa: E402

K = load_knowledge()
probs = load_problems()
all_ids = {p['id'] for _, p in probs}
byid = {p['id']: (d, p) for d, p in probs}
passed = failed = 0


def run(pid, x, p=None):
    d, p0 = byid[pid]
    R = V.Report()
    V.check_explain(d, p or p0, x, K, all_ids, R)
    return R.errors


def ok(cond, msg):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print('FAIL', msg)


def broken(pid, fn, expect, msg):
    x = copy.deepcopy(load_explain(byid[pid][0]))
    r = fn(x)
    p = r if isinstance(r, dict) and 'statement' in r else None   # 問題を返したときだけ、もとの問題を差しかえる
    errs = run(pid, x, p)
    ok(any(expect in e for e in errs), f'{msg}（エラー：{errs[:2]}）')


for pid in ('THE-ACB-003', 'INO-PPT-016', 'THE-EQL-057'):
    ok(run(pid, load_explain(byid[pid][0])) == [], f'{pid}：正しい補足はエラーなし')


def sec(x, t):
    return next(s for s in x['sections'] if s['type'] == t)


A = 'THE-ACB-003'
broken(A, lambda x: x.update(id='THE-ACB-002'), 'フォルダの問題', 'id の食い違い')
broken(A, lambda x: x['base'].update(sha256='0' * 64), 'もとの問題', 'base のずれ')


def changed_problem(x):
    p = copy.deepcopy(byid[A][1])
    p['solutions'][0]['blocks'][0]['tex'] += '（追記）'
    return p


broken(A, changed_problem, 'もとの問題', 'もとの解説が変わったら知らせる')
broken(A, lambda x: sec(x, 'check')['items'][0]['verify'].update(expect='2*0.10*10.0/1000*1.01'), '検算が合いません', '検算の式の食い違い')
broken(A, lambda x: sec(x, 'check')['items'][2]['verify'].update(expr='0.10*10.0/12.5'), '入力用の答え', '答えと合わない検算（価数のかけ忘れ）')
broken(A, lambda x: sec(x, 'check')['items'][0]['verify'].update(expr='__import__("os")'), '計算できません', '数でない式を実行しない')
broken(A, lambda x: sec(x, 'check')['items'][0]['verify'].pop('expect'), 'expect か answer', 'verify に比べる相手がない')
broken(A, lambda x: sec(x, 'laws')['laws'].append('no-such-law'), '法則 no-such-law', '存在しない法則')
broken(A, lambda x: sec(x, 'related')['concepts'].append('no-such'), '概念 no-such', '存在しない概念')
broken(A, lambda x: sec(x, 'related')['problems'].append('THE-ACB-999'), '関連の問題 THE-ACB-999', '存在しない問題')
broken(A, lambda x: sec(x, 'related')['problems'].append(A), '自分自身', '関連に自分自身')
broken(A, lambda x: sec(x, 'pitfalls')['items'][0].update(misconception='MC-NO-SUCH'), '誤概念 MC-NO-SUCH', '存在しない誤概念')
broken(A, lambda x: sec(x, 'organize').update(part='9'), '小問 9', '問題に無い小問')
broken(A, lambda x: sec(x, 'laws').update(tex='$\\ce{H2SO4 -> H+ + SO4^2-}$'), '反応式', 'つり合わない反応式')
broken(A, lambda x: x['sections'].append({'type': 'steps', 'from': 'solution'}), '2 回', 'もとの解説を 2 回')
broken(A, lambda x: sec(x, 'steps').update(tool={'theme': 'stoich', 'tool': 'stoich'}), 'links.json', 'A5 で結んでいない計算ワークベンチへの案内')
broken(A, lambda x: x['sections'].append({'type': 'graph', 'ref': 'x-none'}), '図 x-none', '無い図の参照')
broken(A, lambda x: x.setdefault('figures', []).append({'id': 'x-curve', 'alt': '状態図の図です', 'component': 'phase-diagram', 'spec': {}, 'data': 'model'})
       or x['sections'].append({'type': 'graph', 'ref': 'x-curve'}), 'まだありません', 'まだ無い図の部品')
broken(A, lambda x: x.setdefault('figures', []).append({'id': 'x-sol', 'alt': '溶解度曲線の図です', 'component': 'phase-diagram', 'spec': {}, 'data': 'ref:noSource'})
       or x['sections'].append({'type': 'graph', 'ref': 'x-sol'}), '出典 noSource', '登録していない出典')


# Phase 2：図の部品の spec（問題の値・出典・仮定の明記）
def fig(x, i=0):
    return x['figures'][i]['spec']


broken(A, lambda x: fig(x)['titrant'].update(C=0.17), 'titrant.C = 0.17 が問題文', '問題にない滴定液の濃度')
broken(A, lambda x: fig(x)['analyte'].update(V=-1), 'analyte.V は正の数', '負の体積')
broken(A, lambda x: fig(x)['compare'][0]['steps'].__setitem__(1, {'Ka': 1e-2}), '出典 src', '出典のない電離定数')
broken(A, lambda x: fig(x)['compare'][0]['steps'].__setitem__(1, {'key': 'HNO2'}), 'ACID_KA にありません', '表にない酸')
broken(A, lambda x: fig(x)['analyte'].update(steps=[]), '段 steps', '酸の段がない')
broken(A, lambda x: fig(x).update(Vmax=0), 'Vmax', '描く範囲がない')
E = 'THE-EQL-057'
broken(E, lambda x: fig(x).update(assumedT=False), 'assumedT', '問題にない温度を仮定と書かない（共有の図の既定を上書き）')
broken(E, lambda x: fig(x)['Ea'][0].update(E=110), '活性化エネルギー 110', '問題にない活性化エネルギー')
broken(E, lambda x: fig(x).update(T=[0, 300]), '温度 T は正の数', '0 K')
broken(A, lambda x: x.setdefault('figures', []).append({'id': 'x-lone', 'alt': '使われない図です', 'smiles': 'CCO'}), 'どの部品からも', '参照されない図')
broken(A, lambda x: x['qa'].update(human={'date': '2026-12-19'}), '確認した人', '人の確認に確認者がない')
broken('INO-PPT-016', lambda x: sec(x, 'related').update(zukan={'page': 'ions', 'key': 'Xx^9+'}), '図鑑 ions に Xx^9+', '存在しない図鑑の項目')

print(f'explain_validator_test: {passed} 件 OK' + (f'、{failed} 件 失敗' if failed else ''))
sys.exit(1 if failed else 0)
