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


for pid in ('THE-ACB-003', 'INO-PPT-016'):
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
broken(A, lambda x: x.setdefault('figures', []).append({'id': 'x-curve', 'alt': '滴定曲線の図です', 'component': 'titration', 'spec': {}, 'data': 'model'})
       or x['sections'].append({'type': 'graph', 'ref': 'x-curve'}), 'まだありません', 'まだ無い図の部品')
broken(A, lambda x: x.setdefault('figures', []).append({'id': 'x-sol', 'alt': '溶解度曲線の図です', 'component': 'titration', 'spec': {}, 'data': 'ref:noSource'})
       or x['sections'].append({'type': 'graph', 'ref': 'x-sol'}), '出典 noSource', '登録していない出典')
broken(A, lambda x: x.setdefault('figures', []).append({'id': 'x-lone', 'alt': '使われない図です', 'smiles': 'CCO'}), 'どの部品からも', '参照されない図')
broken(A, lambda x: x['qa'].update(human={'date': '2026-12-19'}), '確認した人', '人の確認に確認者がない')
broken('INO-PPT-016', lambda x: sec(x, 'related').update(zukan={'page': 'ions', 'key': 'Xx^9+'}), '図鑑 ions に Xx^9+', '存在しない図鑑の項目')

print(f'explain_validator_test: {passed} 件 OK' + (f'、{failed} 件 失敗' if failed else ''))
sys.exit(1 if failed else 0)
