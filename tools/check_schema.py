#!/usr/bin/env python3
"""正規データ（content/）が JSON Schema（tools/schema/）に合っているか調べる。
    python3 tools/check_schema.py            （pip3 install jsonschema が必要）
問題があれば終了コード 1。"""
import json
import sys
from pathlib import Path

try:
    from jsonschema import Draft202012Validator
except ImportError:
    sys.exit('jsonschema が必要です： pip3 install jsonschema')

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT as C, ROOT, problem_dirs, read  # noqa: E402

S = ROOT / 'tools' / 'schema'


def validator(name):
    return Draft202012Validator(read(S / f'{name}.schema.json'))


def check(v, obj, where, errs):
    for e in v.iter_errors(obj):
        errs.append(f'{where} {"/".join(map(str, e.path))}: {e.message[:160]}')


def main():
    errs = []
    for name, file in (('taxonomy', 'taxonomy.json'), ('content-meta', 'meta.json'), ('tags', 'tags.json'),
                       ('concepts', 'concepts.json'), ('laws', 'laws.json'), ('misconceptions', 'misconceptions.json')):
        check(validator(name), read(C / file), file, errs)
    pv = validator('problem')
    dirs = problem_dirs()
    for d in dirs:
        check(pv, read(d / 'problem.json'), f'{d.name}/problem.json', errs)
    ev = validator('explain')   # 解説の補足（Phase 1）
    n_ex = 0
    for d in dirs:
        if (d / 'explain.json').exists():
            n_ex += 1
            check(ev, read(d / 'explain.json'), f'{d.name}/explain.json', errs)
    fv = validator('figure')   # 共有の図（Phase 3-1）
    n_fig = 0
    for f in sorted((C / 'figures').glob('*.json')) if (C / 'figures').exists() else []:
        n_fig += 1
        check(fv, read(f), f'figures/{f.name}', errs)
    cv = validator('collection')
    for f in sorted((C / 'collections').glob('*.json')) if (C / 'collections').exists() else []:
        check(cv, read(f), f'collections/{f.name}', errs)
    print(f'正規データ {len(dirs)}問（解説の補足 {n_ex}件・共有の図 {n_fig}件）を検査、Schema に合わないもの {len(errs)}件')
    for e in errs[:40]:
        print(' ', e)
    sys.exit(1 if errs else 0)


if __name__ == '__main__':
    main()
