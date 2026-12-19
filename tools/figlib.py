#!/usr/bin/env python3
"""共有の図（content/figures/<id>.json、Phase 3-1）と、図の spec の中の図鑑のデータの参照（$chem）を解決する。
build_data.py・validate_content.py が使う。単独で実行すると、共有の図と、それを使っている問題の一覧を出す。
    python3 tools/figlib.py           一覧（表）
    python3 tools/figlib.py --json    一覧（JSON）

共有の図：{ schema: "alchemia.figure/1", id, title, component, spec, data, overridable: [spec の項目], alt, caption?,
            provenance: { by, created, model?, method? }, rights, qa: { human, expert, ... } }
補足（explain.json）の図からは { id: "x-…", use: "<共有の図の id>", alt, spec?: { 上書き }, data? } で使う。
  - 上書きできるのは overridable の項目だけ（項目ごとに丸ごと置きかえる）。
  - 共有の図の qa は、使う問題の補足の qa と独立。本体には figs[id].shared = { id, prov, qa } として別に入れ、補足の qa には混ぜない。
図鑑のデータの参照：spec の中の { "$chem": "<集まり>:<id>" } を、その項目（と ref）に置きかえる。集まりは CHEM_COLLECTIONS。
"""
import copy
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, ROOT, load_chem, load_explain, problem_dirs, read  # noqa: E402

FIG_DIR = CONTENT / 'figures'
FIG_ID = re.compile(r'^fig-[a-z0-9-]+$')

# 集まりの名前 → (図鑑のファイル, 中の場所, ID の項目)。ID の項目が None なら辞書のキー
CHEM_COLLECTIONS = {
    'reaction': ('reactions', 'reactions', 'id'),
    'gas': ('reactions', 'gases', None),
    'cation': ('ions', 'cations', 'id'),
    'reagent': ('ions', 'reagents', 'id'),
    'ion-result': ('ions', 'results', None),          # "Ag+" → 試薬ごとの結果
    'separation-step': ('ions', 'systematic', 'step'),  # 系統分析の段（1〜6）
    'compound': ('organic', 'compounds', 'id'),
    'organic-reaction': ('organic', 'reactions', 'id'),
    'polymer': ('polymers', 'polymers', 'id'),
    'test': ('tests', 'tests', 'id'),
    'element': ('elements', 'elements', 'sym'),
}


def _component_spec_keys():
    t = (ROOT / 'js' / 'viz' / 'render.js').read_text(encoding='utf-8')
    m = re.search(r'export const COMPONENT_SPEC_KEYS = \{(.*?)\};', t, re.S)
    if not m:
        return {}
    return {k: re.findall(r"'([^']+)'", v) for k, v in re.findall(r"'?([A-Za-z0-9-]+)'?: \[([^\]]*)\]", m.group(1))}


COMPONENT_SPEC_KEYS = _component_spec_keys()


def load_shared(content=CONTENT):
    """{id: 共有の図}（ファイル名を _file に）"""
    out = {}
    d = Path(content) / 'figures'
    for f in sorted(d.glob('*.json')) if d.exists() else []:
        x = read(f)
        x['_file'] = f.name
        out[x.get('id', f.stem)] = x
    return out


def chem_lookup(ref, content=CONTENT):
    """'reaction:hal-kbr-cl2' → 図鑑の項目（無ければ None）"""
    coll, _, key = ref.partition(':')
    if coll not in CHEM_COLLECTIONS or not key:
        return None
    file, where, idk = CHEM_COLLECTIONS[coll]
    data = load_chem(content)[file][where]
    if idk is None:
        return data.get(key)
    for it in data:
        if str(it.get(idk)) == key:
            return it
    return None


def resolve_chem(obj, errors, where='', content=CONTENT):
    """spec の中の {"$chem": ref} を図鑑の項目に置きかえた写しを返す（参照先が無ければ errors に足す）"""
    if isinstance(obj, dict):
        if set(obj) == {'$chem'}:
            rec = chem_lookup(obj['$chem'], content)
            if rec is None:
                errors.append(f'{where}図鑑のデータの参照 {obj["$chem"]} がありません（集まり：{"・".join(CHEM_COLLECTIONS)}）')
                return {'ref': obj['$chem']}
            return {'ref': obj['$chem'], **copy.deepcopy(rec)}
        return {k: resolve_chem(v, errors, where, content) for k, v in obj.items()}
    if isinstance(obj, list):
        return [resolve_chem(v, errors, where, content) for v in obj]
    return obj


def resolve_figure(f, shared, errors, where='', content=CONTENT):
    """補足の図 1 つ → (解決した図, 共有の図の情報 or None)。
    解決した図：{ id, alt, caption?, role?, component, spec, data }（smiles の図はそのまま）"""
    if 'use' not in f:
        r = copy.deepcopy(f)
        if r.get('spec') is not None:
            r['spec'] = resolve_chem(r['spec'], errors, where, content)
        return r, None
    s = shared.get(f['use'])
    if s is None:
        errors.append(f'{where}共有の図 {f["use"]} が content/figures/ にありません')
        return None, None
    over = f.get('spec') or {}
    bad = sorted(set(over) - set(s.get('overridable', [])))
    if bad:
        errors.append(f'{where}共有の図 {s["id"]} の {"・".join(bad)} は上書きできません（上書きできる項目：{"・".join(s.get("overridable", [])) or "なし"}）')
    for k in ('component',):
        if k in f:
            errors.append(f'{where}共有の図を使う図に {k} は書けません（共有の図の {k} を使います）')
    spec = copy.deepcopy(s['spec'])
    for k, v in over.items():
        if k in s.get('overridable', []):
            spec[k] = copy.deepcopy(v)
    r = {'id': f['id'], 'alt': f['alt'], 'component': s['component'], 'spec': resolve_chem(spec, errors, where, content),
         'data': f.get('data', s['data'])}
    for k in ('caption', 'role'):
        if f.get(k) or s.get(k):
            r[k] = f.get(k, s.get(k))
    info = {'id': s['id'], 'prov': {k: s['provenance'][k] for k in ('by', 'created', 'model') if s['provenance'].get(k)},
            'qa': {'human': s['qa'].get('human'), 'expert': s['qa'].get('expert')}, 'over': sorted(over)}
    return r, info


def usage(content=CONTENT):
    """{共有の図 id: [(問題 id, 補足の図 id, 上書きした項目)]}"""
    out = {}
    for d in problem_dirs(content):
        x = load_explain(d)
        for f in (x or {}).get('figures', []):
            if f.get('use'):
                out.setdefault(f['use'], []).append((x['id'], f['id'], sorted((f.get('spec') or {}).keys())))
    return out


def check_shared(shared, err, warn, content=CONTENT, components=None):
    """共有の図そのものの検査。err(where, msg)・warn(where, msg)"""
    keys = COMPONENT_SPEC_KEYS
    comps = components if components is not None else set(keys)
    used = usage(content)
    for fid, s in shared.items():
        w = f'figures/{s["_file"]}'
        if not FIG_ID.match(str(s.get('id', ''))):
            err(w, f'id {s.get("id")} は fig-… の形にします')
        if s['_file'] != f'{s.get("id")}.json':
            err(w, f'ファイル名は {s.get("id")}.json にします')
        if s.get('component') not in comps:
            err(w, f'部品 {s.get("component")} は js/viz/render.js にありません')
            continue
        allowed = set(keys.get(s['component'], []))
        extra = sorted(set(s.get('spec', {})) - allowed)
        if extra:
            err(w, f'spec の {"・".join(extra)} は部品 {s["component"]} の項目にありません（COMPONENT_SPEC_KEYS）')
        badov = sorted(set(s.get('overridable', [])) - allowed)
        if badov:
            err(w, f'overridable の {"・".join(badov)} は部品 {s["component"]} の項目にありません')
        if s.get('data') == 'problem':
            err(w, '共有の図の値は特定の問題のものではないので data は model か ref:<出典> にします（問題の値は使う側の上書きで）')
        errs = []
        resolve_chem(s.get('spec', {}), errs, '', content)
        for e in errs:
            err(w, e)
        for k in ('human', 'expert'):
            q = s.get('qa', {}).get(k)
            if q is not None and s.get('provenance', {}).get('by') == 'ai' and not (isinstance(q, dict) and q.get('by')):
                err(w, f'qa.{k} に確認した人がありません')
        if fid not in used:
            warn(w, f'共有の図 {fid} はどの問題でも使われていません')


def main():
    shared = load_shared()
    u = usage()
    rows = [{'id': fid, 'title': s.get('title', ''), 'component': s['component'], 'overridable': s.get('overridable', []),
             'qa': {'human': s['qa'].get('human'), 'expert': s['qa'].get('expert')}, 'by': s['provenance'].get('by'),
             'used_by': [{'problem': p, 'figure': f, 'overrides': o} for p, f, o in u.get(fid, [])]} for fid, s in shared.items()]
    missing = sorted(set(u) - set(shared))
    if '--json' in sys.argv:
        print(json.dumps({'figures': rows, 'missing': missing}, ensure_ascii=False, indent=1))
        return
    print(f'共有の図 {len(rows)} 件（content/figures/）')
    for r in rows:
        qa = '人の確認なし' if r['qa']['human'] is None else '人の確認あり'
        print(f'- {r["id"]}（{r["component"]}、{r["by"]} 作成・{qa}）：上書きできる項目 {"・".join(r["overridable"]) or "なし"}')
        for x in r['used_by']:
            print(f'    {x["problem"]} の {x["figure"]}（上書き：{"・".join(x["overrides"]) or "なし"}）')
        if not r['used_by']:
            print('    （使っている問題なし）')
    for m in missing:
        print(f'！ {m} を使っている問題がありますが、共有の図がありません')


if __name__ == '__main__':
    main()
