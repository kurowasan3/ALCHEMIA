#!/usr/bin/env python3
"""共有の図（content/figures/）と図鑑のデータの参照（$chem）の検査：python3 tests/figlib_test.py（Phase 3-1）
- 上書きできる項目だけが上書きされる・参照先が無ければエラー
- 共有の図の qa は、使う問題の補足の qa に引き継がれない（本体では figs[id].shared.qa に別に入る）
- 共有の図そのものの検査（ID・ファイル名・部品・spec の項目・overridable・data・qa・使われていない図）
- 使っている問題の一覧
人の確認済みの状態は、このテストの中の一時的なデータ（写し）にだけ作る。content/ のファイルは変えない。"""
import copy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import figlib as F  # noqa: E402
import build_data as B  # noqa: E402
import validate_content as V  # noqa: E402
from content_lib import load_explain, load_knowledge, load_problems  # noqa: E402

passed = failed = 0


def ok(cond, msg):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print('FAIL', msg)


SHARED = F.load_shared()
S0 = SHARED['fig-mb-energy-distribution']
ok(S0['qa']['human'] is None and S0['qa']['expert'] is None and S0['provenance']['by'] == 'ai', '共有の図 fig-mb-energy-distribution は AI 作成・人と専門家の確認なし')

# ---------------------------------------------------------------- 解決
use = {'id': 'x-a', 'use': 'fig-mb-energy-distribution', 'alt': '代替テキストです', 'spec': {'Ea': [{'E': 50, 'label': 'E_a'}]}, 'data': 'problem'}
errs = []
r, info = F.resolve_figure(use, SHARED, errs)
ok(not errs and r['component'] == 'energy-distribution' and r['spec']['Ea'][0]['E'] == 50 and r['spec']['T'] == [300, 400] and r['data'] == 'problem',
   '上書き（Ea）は置きかわり、ほかの項目（T）は共有の図のまま。data は使う側の値')
ok(S0['spec']['Ea'] == [], '解決しても共有の図そのものは変わらない（写しに上書きする）')
ok(info and info['id'] == 'fig-mb-energy-distribution' and info['over'] == ['Ea'] and info['qa'] == {'human': None, 'expert': None}, '共有の図の情報（id・上書きした項目・qa）を別に返す')

errs = []
F.resolve_figure({**use, 'spec': {'component': 'x', 'Ea': []}}, SHARED, errs)
ok(any('component は上書きできません' in e for e in errs), '上書きできない項目（overridable にないもの）はエラー')
errs = []
F.resolve_figure({**use, 'use': 'fig-nothing'}, SHARED, errs)
ok(any('fig-nothing が content/figures/ にありません' in e for e in errs), '無い共有の図を使うとエラー')
errs = []
F.resolve_figure({**use, 'component': 'titration'}, SHARED, errs)
ok(any('component は書けません' in e for e in errs), '共有の図を使う図に部品の名前を書くとエラー')
sh2 = copy.deepcopy(SHARED)
sh2['fig-mb-energy-distribution']['overridable'] = ['Ea']
errs = []
F.resolve_figure({**use, 'spec': {'T': [500, 600]}}, sh2, errs)
ok(any('T は上書きできません' in e for e in errs), 'overridable を狭めると、その項目の上書きはエラー')

# ---------------------------------------------------------------- 図鑑のデータの参照（$chem）
errs = []
x = F.resolve_chem({'a': {'$chem': 'reaction:hal-kbr-cl2'}, 'b': [{'$chem': 'cation:Cu^2+'}, {'$chem': 'ion-result:Ag+'}], 'c': {'$chem': 'separation-step:1'}, 'd': 3}, errs)
ok(not errs and x['a']['eq'] == '2KBr + Cl2 -> 2KCl + Br2' and x['a']['ref'] == 'reaction:hal-kbr-cl2' and x['b'][0]['name'] == '銅(II)イオン'
   and x['b'][1]['Cl']['f'] == 'AgCl' and x['c']['group'] == '第1属' and x['d'] == 3, '$chem を図鑑の項目（反応・陽イオン・沈殿の結果・系統分析の段）に置きかえる')
for coll in F.CHEM_COLLECTIONS:
    file, where, idk = F.CHEM_COLLECTIONS[coll]
    data = F.load_chem()[file][where]
    key = next(iter(data)) if idk is None else str(data[0][idk])
    ok(F.chem_lookup(f'{coll}:{key}') is not None, f'集まり {coll} の最初の項目 {key} を引ける')
errs = []
F.resolve_chem({'a': {'$chem': 'reaction:no-such'}, 'b': {'$chem': 'nope:x'}, 'c': {'$chem': 'reaction:'}}, errs)
ok(len(errs) == 3, f'無い参照先（無い ID・無い集まり・ID なし）は 3 つともエラー（{len(errs)}）')
ok(F.resolve_chem({'$chem': 'reaction:hal-kbr-cl2', 'x': 1}, []) == {'$chem': 'reaction:hal-kbr-cl2', 'x': 1}, '$chem と別の項目が並ぶ辞書は参照とみなさない（そのまま）')

# ---------------------------------------------------------------- qa は独立（本体）
K = load_knowledge()
probs = {p['id']: (d, p) for d, p in load_problems()}
d, p = probs['THE-EQL-057']
xe = load_explain(d)
ctx = {'id': p['id'], 'unknown': set()}
body = B.explain_body(xe, K, ctx)
ok(body['qa'] == {'human': None, 'expert': None} and body['figs']['x-mb']['shared']['qa'] == {'human': None, 'expert': None}, '本体：補足の qa と共有の図の qa は別の場所にあり、どちらも人の確認なし')
# 一時的な写しで、共有の図だけを人が確認した状態にする
fake = copy.deepcopy(SHARED)
fake['fig-mb-energy-distribution']['qa']['human'] = {'by': 'テスト用の仮の確認者', 'date': '2026-12-19'}
saved = B.SHARED_FIGS
B.SHARED_FIGS = fake
try:
    body2 = B.explain_body(xe, K, ctx)
finally:
    B.SHARED_FIGS = saved
ok(body2['qa'] == {'human': None, 'expert': None}, '共有の図が人の確認済みでも、使う問題の補足の qa は人の確認なしのまま（引き継がない）')
ok(body2['figs']['x-mb']['shared']['qa']['human'] == {'by': 'テスト用の仮の確認者', 'date': '2026-12-19'}, '共有の図の確認は、本体の figs[id].shared.qa にだけ入る')
ok(xe['qa']['human'] is None and SHARED['fig-mb-energy-distribution']['qa']['human'] is None, '実際のデータ（補足・共有の図）は人の確認なしのまま')
ok({k: v for k, v in body['figs']['x-mb'].items() if k != 'shared'} == {k: v for k, v in body2['figs']['x-mb'].items() if k != 'shared'}, '共有の図の qa は描く内容（spec）に影響しない')

# ---------------------------------------------------------------- 共有の図そのものの検査
def shared_errors(mutate, name='fig-mb-energy-distribution'):
    sh = copy.deepcopy(SHARED)
    mutate(sh[name])
    E, W = [], []
    F.check_shared(sh, lambda w, m: E.append(m), lambda w, m: W.append(m), components=set(F.COMPONENT_SPEC_KEYS))
    return E, W


E, W = shared_errors(lambda s: None)
ok(not E and not W, f'今の共有の図は検査を通る（{E + W}）')
cases = [
    (lambda s: s.update(id='mb'), 'fig-… の形'),
    (lambda s: s.update(_file='other.json'), 'ファイル名は'),
    (lambda s: s.update(component='no-such'), '部品 no-such'),
    (lambda s: s['spec'].update(color='red'), 'spec の color'),
    (lambda s: s['overridable'].append('color'), 'overridable の color'),
    (lambda s: s.update(data='problem'), 'data は model か'),
    (lambda s: s['qa'].update(human={'date': '2026-12-19'}), 'qa.human に確認した人'),
    (lambda s: s['spec'].update(Ea=[{'$chem': 'reaction:no-such'}]), 'reaction:no-such'),
]
for mut, want in cases:
    E, _ = shared_errors(mut)
    ok(any(want in e for e in E), f'共有の図の誤り「{want}」を見つける（{E[:2]}）')
sh = copy.deepcopy(SHARED)
sh['fig-unused-example'] = {**copy.deepcopy(SHARED['fig-mb-energy-distribution']), 'id': 'fig-unused-example', '_file': 'fig-unused-example.json'}
W = []
F.check_shared(sh, lambda w, m: None, lambda w, m: W.append(m), components=set(F.COMPONENT_SPEC_KEYS))
ok(any('fig-unused-example はどの問題でも使われていません' in w for w in W), 'どの問題でも使われていない共有の図は警告')

# ---------------------------------------------------------------- 使っている問題の一覧
u = F.usage()
ok(u.get('fig-mb-energy-distribution') == [('THE-EQL-057', 'x-mb', ['Ea'])], f'使っている問題の一覧：THE-EQL-057 の x-mb（上書き Ea）（{u}）')

# ---------------------------------------------------------------- 補足の検査（validate_content）に組み込まれている
byid = probs
all_ids = set(byid)


def run(pid, x):
    d, p = byid[pid]
    R = V.Report()
    V.check_explain(d, p, x, K, all_ids, R)
    return R.errors


ok(run('THE-EQL-057', xe) == [], 'THE-EQL-057 の補足（共有の図を使う）は検査を通る')
x2 = copy.deepcopy(xe)
x2['figures'][0]['spec']['Ea'][0]['E'] = 110
ok(any('活性化エネルギー 110' in e for e in run('THE-EQL-057', x2)), '共有の図を使っても、上書きした問題の値（Ea）は問題文と照らす')
x3 = copy.deepcopy(xe)
x3['figures'][0]['spec']['color'] = 'red'
ok(any('color は上書きできません' in e for e in run('THE-EQL-057', x3)), '補足の検査：上書きできない項目はエラー')
x4 = copy.deepcopy(xe)
x4['figures'][0]['use'] = 'fig-nothing'
ok(any('fig-nothing' in e for e in run('THE-EQL-057', x4)), '補足の検査：無い共有の図はエラー')

print(f'figlib_test: {passed} 件 OK' + (f'、{failed} 件 失敗' if failed else ''))
sys.exit(1 if failed else 0)
