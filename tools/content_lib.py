"""正規データ（content/）を読む共通処理。build_data.py・validate_content.py・check_schema.py が使う。"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / 'content'


def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8'))


def problem_dirs(content=CONTENT):
    """content/problems/<分野>/<問題ID>/problem.json のフォルダ一覧（並びは分野・ID 順）"""
    return sorted(p.parent for p in (Path(content) / 'problems').glob('*/*/problem.json'))


def load_problems(content=CONTENT):
    """[(フォルダ, 問題)]"""
    return [(d, read(d / 'problem.json')) for d in problem_dirs(content)]


def load_knowledge(content=CONTENT):
    c = Path(content)
    return {
        'taxonomy': read(c / 'taxonomy.json'),
        'concepts': read(c / 'concepts.json')['concepts'],
        'laws': read(c / 'laws.json')['laws'],
        'misconceptions': read(c / 'misconceptions.json')['misconceptions'],
    }


_chem = {}


def load_chem(content=CONTENT):
    """図鑑のデータ content/chem/*.json → {ions, reactions, organic, tests, polymers, elements}"""
    key = str(content)
    if key not in _chem:
        c = Path(content) / 'chem'
        _chem[key] = {n: read(c / f'{n}.json') for n in ('ions', 'reactions', 'organic', 'tests', 'polymers', 'elements')}
    return _chem[key]


def figure_refs(blocks):
    """ブロック列が参照している図 ID（小問の figures も含む）"""
    out = []
    for b in blocks:
        if b['type'] == 'figure':
            out.append(b['ref'])
        elif b['type'] == 'parts':
            for it in b['items']:
                out += it.get('figures', [])
    return out


def part_ids(blocks):
    return [it['id'] for b in blocks if b['type'] == 'parts' for it in b['items']]


# ---------------------------------------------------------------- 解説の補足（explain.json、Phase 1）
EXPLAIN_FILE = 'explain.json'


def explain_base_hash(p):
    """explain.json の base.sha256：もとの問題の問題文・答え・解説の内容のハッシュ（変わったら補足を見直す）"""
    import hashlib
    core = {k: p[k] for k in ('statement', 'answer', 'solutions')}
    text = json.dumps(core, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def load_explain(d):
    """問題フォルダの explain.json（無ければ None）"""
    f = Path(d) / EXPLAIN_FILE
    return read(f) if f.exists() else None
