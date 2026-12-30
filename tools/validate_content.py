#!/usr/bin/env python3
"""正規データ（content/）の整合検査。JSON Schema では見られない「ファイルどうし・データどうし」の関係を調べる。

    python3 tools/validate_content.py                 いつもの検査（CI でも実行）
    python3 tools/validate_content.py --write-golden  問題ID の台帳 tests/golden/ids.txt を今のデータで作り直す

調べること
  ID      問題ID の重複、フォルダ名・分野フォルダとの一致、台帳（tests/golden/ids.txt）にある ID が消えていないか
  分類    unit が field の下にあるか（taxonomy.json）
  図      ID の重複、参照先ファイルの有無、参照されない図・フォルダ内の孤立ファイル、
          問題文が解答用の図を参照していないか（解答図の漏れ）、解答用の図が解説から参照されているか
  SVG     XML として読めるか、viewBox、script・foreignObject・on* 属性・外部 URL・埋め込み画像（base64）が無いか、大きさ
  化学    問題文・答え・解説の \\ce{…} の反応式で、原子の数と電荷がつり合っているか（tools/chemlib.py）
          図鑑のデータ（content/chem/）の反応式・参照・構造式（SMILES、RDKit があれば）
  参照    concepts / laws / misconceptions / remedy / 図鑑へのリンク（zukan）
  小問    問題文の小問 ID と答えの小問 ID の一致
  単位    入力用の答えに書いた単位 [ ] が単位表にあるか
  補足    解説の補足 explain.json（Phase 1）：id・もとの問題とのずれ（base）・参照（概念・法則・誤概念・問題・図鑑・図）・
          小問・反応式のつり合い・検算の式（verify）・入力用の答えとの一致・人の確認の欄・図の出所
エラーが1件でもあれば終了コード 1。警告は表示するだけ。
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from content_lib import CONTENT, ROOT, explain_base_hash, figure_refs, load_chem, load_explain, load_knowledge, load_problems, part_ids  # noqa: E402
import figlib  # noqa: E402
from chemlib import check_equation, parse_formula  # noqa: E402

GOLDEN = ROOT / 'tests' / 'golden' / 'ids.txt'
SVGNS = '{http://www.w3.org/2000/svg}'
MAX_SVG = 200_000
MAX_IMG = 600_000

# 高校化学で使う単位（入力用の答えの [ ] に書けるもの）
UNITS = set('''mol g kg mg L mL cm^3 m^3 Pa kPa hPa K ℃ °C J kJ kJ/mol J/mol J/(g·K) C A s min h F V
mol/L mol/kg g/mol g/L g/cm^3 L/mol Pa·L/(K·mol) mol/(L·s) /s s^-1 nm pm cm ％ % 倍 個 価 種類 本 年 組 t'''.split())


class Report:
    def __init__(self):
        self.errors, self.warnings = [], []

    def err(self, where, msg):
        self.errors.append(f'{where}: {msg}')

    def warn(self, where, msg):
        self.warnings.append(f'{where}: {msg}')


# ---------------------------------------------------------------- SVG
def tag(el):
    return el.tag.replace(SVGNS, '')


def check_svg_file(path, R, where):
    data = path.read_bytes()
    if len(data) > MAX_SVG:
        R.err(where, f'{path.name} が大きすぎます（{len(data)} バイト、上限 {MAX_SVG}）')
    try:
        root = ET.fromstring(data)
    except ET.ParseError as e:
        R.err(where, f'{path.name} を XML として読めません：{e}')
        return None
    if tag(root) != 'svg':
        R.err(where, f'{path.name} の最上位が <svg> ではありません')
    if not root.get('viewBox'):
        R.err(where, f'{path.name} に viewBox がありません（拡大縮小できない）')
    for el in root.iter():
        t = tag(el)
        if t in ('script', 'foreignObject', 'iframe', 'object', 'embed'):
            R.err(where, f'{path.name} に <{t}> があります（使えません）')
        for k, v in el.attrib.items():
            name = k.split('}')[-1]
            if name.lower().startswith('on'):
                R.err(where, f'{path.name} にイベント属性 {name} があります')
            if name == 'href' and not v.startswith('#'):
                R.err(where, f'{path.name} が外部を参照しています（{v[:40]}）')
            if 'base64' in v:
                R.err(where, f'{path.name} に埋め込み画像（base64）があります。画像は別ファイルにしてください')
    return root


# ---------------------------------------------------------------- 問題
def check_problem(d, p, K, R, ids_seen):
    pid = p['id']
    where = f'{pid}'
    if pid in ids_seen:
        R.err(where, f'問題ID が重複しています（{ids_seen[pid]} と {d}）')
    ids_seen[pid] = d
    if d.name != pid:
        R.err(where, f'フォルダ名 {d.name} が問題ID と違います')
    if d.parent.name != p['field']:
        R.err(where, f'分野フォルダ {d.parent.name} と field {p["field"]} が違います（分野を移すときはフォルダも移す。ID は変えない）')
    units = {u['key']: u for u in K['taxonomy']['units']}
    if p['unit'] not in units:
        R.err(where, f'単元 {p["unit"]} が taxonomy.json にありません')
    elif units[p['unit']]['field'] != p['field']:
        R.err(where, f'単元 {p["unit"]} は分野 {units[p["unit"]]["field"]} のものです（field は {p["field"]}）')

    # 図
    figs = {}
    for fg in p['figures']:
        if fg['id'] in figs:
            R.err(where, f'図ID {fg["id"]} が重複しています')
        figs[fg['id']] = fg
    q_refs = figure_refs(p['statement']['blocks'])
    s_refs = [r for s in p['solutions'] for r in figure_refs(s['blocks'])]
    for r in q_refs + s_refs:
        if r not in figs:
            R.err(where, f'図 {r} を参照していますが、figures にありません')
    for r in q_refs:
        if r in figs and figs[r]['role'] == 'answer':
            R.err(where, f'問題文が解答用の図 {r} を参照しています（答え合わせ前に見えてしまう）')
    for fid, fg in figs.items():
        if fid not in q_refs and fid not in s_refs:
            R.err(where, f'図 {fid} がどこからも参照されていません')
        if fg['role'] == 'question' and fid not in q_refs:
            R.warn(where, f'問題用の図 {fid} が問題文で使われていません')
        if fg['role'] == 'answer' and fid not in s_refs:
            R.err(where, f'解答用の図 {fid} が解説で使われていません')
    used_files = {'problem.json', 'explain.json'}   # explain.json は check_explain で検査する
    for fg in p['figures']:
        if fg.get('src'):
            f = d / fg['src']
            used_files.add(fg['src'])
            if not f.exists():
                R.err(where, f'図 {fg["id"]} のファイル {fg["src"]} がありません')
                continue
            if f.suffix == '.svg':
                spec = f.with_name(f.name.replace('.svg', '.fig.json'))
                if spec.exists():
                    used_files.add(spec.name)
                check_svg_file(f, R, where)
            elif f.stat().st_size > MAX_IMG:
                R.err(where, f'{fg["src"]} が大きすぎます（{f.stat().st_size} バイト。長辺 1600px 以下の WebP に）')
    for f in d.iterdir():
        if f.is_file() and f.name not in used_files:
            R.err(where, f'フォルダに使われていないファイル {f.name} があります')

    # 小問
    q_parts = part_ids(p['statement']['blocks'])
    a_parts = [x['id'] for x in p['answer']['parts']]
    if q_parts and q_parts != a_parts:
        R.err(where, f'問題文の小問 {q_parts} と答えの小問 {a_parts} が対応していません')
    if not q_parts and a_parts != ['main']:
        R.err(where, f'小問の無い問題の答えは id "main" 1つにしてください（今は {a_parts}）')

    # 参照
    concepts = {c['id'] for c in K['concepts']}
    laws = {x['id'] for x in K['laws']}
    mcs = {m['id'] for m in K['misconceptions']}
    for c in p['concepts']:
        if c not in concepts:
            R.err(where, f'概念 {c} が concepts.json にありません')
    for x in p['laws']:
        if x not in laws:
            R.err(where, f'法則 {x} が laws.json にありません')
    mc_refs = list(p['misconceptions'])
    mc_refs += [c['misconception'] for c in (p.get('choices') or []) if c.get('misconception')]
    mc_refs += [c['misconception'] for c in (p.get('predict') or {}).get('choices', []) if c.get('misconception')]
    mc_refs += [w['misconception'] for x in p['answer']['parts'] for w in x.get('wrong', [])]
    for m in mc_refs:
        if m not in mcs:
            R.err(where, f'誤概念 {m} が misconceptions.json にありません')
    if not p['concepts']:
        R.warn(where, 'concepts が空です')

    # 図鑑へのリンク
    if p.get('zukan'):
        check_zukan_ref(p['zukan'], R, where)

    # 反応式のつり合い
    for src, text in problem_texts(p):
        for eq in re.findall(r'\\ce\{((?:[^{}]|\{[^{}]*\})*)\}', text):
            if should_check(eq):
                e = check_equation(clean_ce(eq))
                if e:
                    R.err(where, f'{src} の反応式 {eq} が{e}')

    # 単位
    for x in p['answer']['parts']:
        if re.search(r'<[A-Za-z]', x.get('grading', '')):
            R.err(where, f'({x["id"]}) 選択肢の < のすぐ後に英字があり、HTML のタグとして読まれます（< の後に空白を入れます）')
        for u in re.findall(r'\[([^\[\]]+)\]\s*$', x.get('grading', '')):
            if u.strip() not in UNITS:
                R.err(where, f'({x["id"]}) の単位 [{u}] が単位表にありません（tools/validate_content.py の UNITS）')

    # 公開状態
    q = p['quality']
    if q['status'] == 'published' and any(f.get('format') in ('png', 'webp') for f in p['figures']) and not q['checks'].get('human'):
        R.warn(where, '写真・画像の図は人の確認（checks.human）を付けてから公開してください')


def problem_texts(p):
    """問題の中の文章（LaTeX）を [(場所, 文章)] で"""
    out = []
    def blocks(bs, where):
        for b in bs:
            if b['type'] == 'text':
                out.append((where, b['tex']))
            elif b['type'] == 'parts':
                for it in b['items']:
                    out.append((f'{where}({it["id"]})', it['tex']))
    blocks(p['statement']['blocks'], '問題文')
    for s in p['solutions']:
        blocks(s['blocks'], '解説')
    for x in p['answer']['parts']:
        out.append((f'答え({x["id"]})', x['tex']))
    for c in p.get('choices') or []:
        out.append(('選択肢', c['tex']))
    return out


def clean_ce(eq):
    """\\ce の中の、つり合いに関係しない書き込み（矢印の上下の文字・状態・空白の命令）を除く"""
    eq = re.sub(r'(->|<=>|<-)\[[^\]]*\](\[[^\]]*\])?', r'\1', eq)
    eq = re.sub(r'\\[a-zA-Z]+\{[^{}]*\}|\\[,;:! ]|\\quad', ' ', eq)
    eq = re.sub(r'\{(\d*[+-])\}', r'\1', eq)
    return eq


def should_check(eq):
    """完全な反応式（矢印が1つで、+ か係数がある。空欄 \\boxed・□・？・… を含まない）だけを検査する"""
    if re.search(r'boxed|□|\?|？|…|\\square|\\text|\\mathrm|\$', eq):
        return False
    if re.search(r'(^|[\s(+-])R(?=[-\s(]|$)|_\{?n|(^|\s)n\s*[A-Z(]|[A-Z]\d*n\b', eq):   # 一般式（R−・重合度 n）は数えられない
        return False
    arrows = re.findall(r'<=>|->|<-', eq)
    if len(arrows) != 1:
        return False
    return ' + ' in eq or re.search(r'(^|\s)\d+(/\d+)?\s*[A-Z(\[]', eq) is not None


ZUKAN_PAGES = ('ions', 'reactions', 'organic', 'tests', 'polymers', 'elements', 'laws')


def check_zukan_ref(z, R, where):
    C = load_chem()
    page, key = z.get('page'), z.get('key')
    if page not in ZUKAN_PAGES:
        R.err(where, f'図鑑のページ {page} がありません（{"・".join(ZUKAN_PAGES)}）')
        return
    keys = {
        'ions': {c['id'] for c in C['ions']['cations']}, 'reactions': {r['id'] for r in C['reactions']['reactions']},
        'organic': {c['id'] for c in C['organic']['compounds']}, 'tests': {t['id'] for t in C['tests']['tests']},
        'polymers': {x['id'] for x in C['polymers']['polymers']}, 'elements': {e['sym'] for e in C['elements']['elements']},
    }.get(page)
    if key and keys is not None and key not in keys:
        R.err(where, f'図鑑 {page} に {key} がありません')


def check_chem_data(R):
    """図鑑のデータ（content/chem/）：反応式のつり合い・参照・構造式"""
    C = load_chem()
    ions = C['ions']
    rids = {r['id'] for r in ions['reagents']}
    for cat in ions['cations']:
        row = ions['results'].get(cat['id'])
        if row is None:
            R.err('chem/ions.json', f'{cat["id"]} の結果がありません'); continue
        if set(row) != rids:
            R.err('chem/ions.json', f'{cat["id"]} の試薬がそろっていません：{sorted(rids ^ set(row))}')
        for k, v in row.items():
            if v.get('eq') and check_equation(v['eq']):
                R.err('chem/ions.json', f'{cat["id"]}×{k} の {v["eq"]} が{check_equation(v["eq"])}')
            if v.get('color') and v['color'] not in ions['colors']:
                R.err('chem/ions.json', f'色 {v["color"]} が colors にありません')
    for st in ions['systematic']:
        for i in st['ions']:
            if i not in ions['results']:
                R.err('chem/ions.json', f'系統分析の {i} がありません')
    for r in C['reactions']['reactions']:
        for eq in [r.get('eq')] + [x['eq'] for x in r.get('steps', [])] + [r.get('total')]:
            if eq and check_equation(eq):
                R.err('chem/reactions.json', f'{r["id"]} の {eq} が{check_equation(eq)}')
        if r.get('gas') and r['gas'] not in C['reactions']['gases']:
            R.err('chem/reactions.json', f'{r["id"]} の気体 {r["gas"]} が gases にありません')
    org = C['organic']
    cids = {c['id'] for c in org['compounds']}
    for e in org['reactions']:
        for k in ('from', 'to'):
            if e[k] not in cids:
                R.err('chem/organic.json', f'{e["id"]} の {e[k]} がありません')
        if e.get('eq') and check_equation(e['eq']):
            R.err('chem/organic.json', f'{e["id"]} の {e["eq"]} が{check_equation(e["eq"])}')
    for mp in org['maps'].values():
        for k in mp['pos']:
            if k not in cids:
                R.err('chem/organic.json', f'地図の {k} がありません')
    for t in C['tests']['tests']:
        for k in list(t['pos']) + list(t['tri']) + list(t['neg_note']):
            if k not in cids or k not in t['scope']:
                R.err('chem/tests.json', f'{t["id"]} の {k} が化合物（または対象）にありません')
    cdir = Path(CONTENT) / 'cards'
    for f in sorted(cdir.glob('*.json')) if cdir.exists() else []:
        for c in json.loads(f.read_text(encoding='utf-8'))['cards']:
            for side in ('f', 'b'):
                for eq in re.findall(r'\\ce\{((?:[^{}]|\{[^{}]*\})*)\}', c[side]):
                    if should_check(eq) and check_equation(clean_ce(eq)):
                        R.err(f'cards/{f.name}', f'{c["id"]} の反応式 {eq} が{check_equation(clean_ce(eq))}')
    try:
        from rdkit import Chem, RDLogger
        RDLogger.DisableLog('rdApp.*')
    except ImportError:
        Chem = None
    if Chem:
        from collections import Counter
        for c in org['compounds']:
            if not c.get('smiles'):
                continue
            m = Chem.MolFromSmiles(c['smiles'])
            if m is None:
                R.err('chem/organic.json', f'{c["id"]} の SMILES を読めません'); continue
            if c.get('cf') and '_' not in c['cf'] and not c['cf'].startswith('['):
                got = Counter(a.GetSymbol() for a in Chem.AddHs(m).GetAtoms())
                if dict(got) != dict(parse_formula(c['cf'])[0]):
                    R.err('chem/organic.json', f'{c["id"]} の示性式 {c["cf"]} と構造式（SMILES）の原子の数が違います')
        for x in C['polymers']['polymers']:
            if x.get('repeat'):
                m = Chem.MolFromSmiles(x['repeat'])
                if m is None:
                    R.err('chem/polymers.json', f'{x["id"]} の繰り返し単位を読めません'); continue
                got = Counter(a.GetSymbol() for a in Chem.AddHs(m).GetAtoms() if a.GetSymbol() != '*')
                if x.get('rf') and dict(got) != dict(parse_formula(x['rf'])[0]):
                    R.err('chem/polymers.json', f'{x["id"]} の繰り返し単位の式 {x["rf"]} と構造式が違います')


# ---------------------------------------------------------------- 知識（概念・法則・誤概念）
def check_knowledge(K, problem_ids, R):
    for name, items in (('concepts', K['concepts']), ('laws', K['laws']), ('misconceptions', K['misconceptions'])):
        seen = set()
        for it in items:
            if it['id'] in seen:
                R.err(f'{name}.json', f'ID {it["id"]} が重複しています')
            seen.add(it['id'])
    concepts = {c['id']: c for c in K['concepts']}
    laws = {x['id'] for x in K['laws']}
    fields = {f['key'] for f in K['taxonomy']['fields']}
    for c in K['concepts']:
        if c['field'] not in fields:
            R.err('concepts.json', f'{c["id"]} の分野 {c["field"]} がありません')
        for r in c['requires']:
            if r not in concepts:
                R.err('concepts.json', f'{c["id"]} の前提 {r} がありません')
        for x in c['laws']:
            if x not in laws:
                R.err('concepts.json', f'{c["id"]} の法則 {x} が laws.json にありません')
    # 前提関係に循環が無いか
    state = {}

    def visit(cid, path):
        if state.get(cid) == 1:
            R.err('concepts.json', f'前提関係が循環しています：{" → ".join(path + [cid])}')
            return
        if state.get(cid) == 2 or cid not in concepts:
            return
        state[cid] = 1
        for r in concepts[cid]['requires']:
            visit(r, path + [cid])
        state[cid] = 2
    for cid in concepts:
        visit(cid, [])
    for x in K['laws']:
        for c in x['concepts']:
            if c not in concepts:
                R.err('laws.json', f'{x["id"]} の概念 {c} が concepts.json にありません')
    for m in K['misconceptions']:
        for c in m['concepts']:
            if c not in concepts:
                R.err('misconceptions.json', f'{m["id"]} の概念 {c} がありません')
        for pid in m['remedy']:
            if pid not in problem_ids:
                R.err('misconceptions.json', f'{m["id"]} の補強問題 {pid} がありません')

# ---------------------------------------------------------------- 計算ワークベンチのテーマ（content/calc/themes.json）
def check_calc(K, R):
    f = CONTENT / 'calc' / 'themes.json'
    if not f.exists():
        return 0
    d = json.loads(f.read_text(encoding='utf-8'))
    units = {u['key'] for u in K['taxonomy']['units']}
    laws = {x['id'] for x in K['laws']}
    concepts = {x['id'] for x in K['concepts']}
    doms = {x['id'] for x in d['domains']}
    seen = set()
    TECH = ('fastest', 'standard', 'simplify', 'mental', 'mistakes', 'approx', 'alt', 'patterns')
    for t in d['themes']:
        w = f"計算テーマ {t.get('id')}"
        if t['id'] in seen:
            R.err(w, 'ID が重複しています')
        seen.add(t['id'])
        if t['domain'] not in doms:
            R.err(w, f"領域 {t['domain']} がありません")
        for u in t.get('units', []):
            if u not in units:
                R.err(w, f'単元 {u} がありません')
        for x in t.get('laws', []):
            if x not in laws:
                R.err(w, f'法則 {x} がありません')
        for x in t.get('concepts', []):
            if x not in concepts:
                R.err(w, f'概念 {x} がありません')
        lv = sorted(x['lv'] for x in t.get('levels', []))
        if lv != list(range(6)):
            R.err(w, '難易度の段階（levels）は 0〜5 を1つずつ書きます')
        for k in TECH:
            if not t.get('tech', {}).get(k):
                R.err(w, f'解き方とテクニックの「{k}」がありません')
        for g in t.get('goals', []):
            if g['tool'] not in t['tools']:
                R.err(w, f"目的「{g['text']}」のツール {g['tool']} が tools にありません")
    # 問題 → ツールの対応表（content/calc/links.json）
    lf = CONTENT / 'calc' / 'links.json'
    if lf.exists():
        L = json.loads(lf.read_text(encoding='utf-8'))
        cats = set(L['categories'])
        tools = {x for t in d['themes'] for x in t['tools']}
        pids = set(GOLDEN.read_text(encoding='utf-8').split()) if GOLDEN.exists() else set()
        for pid, x in L['problems'].items():
            w = f'計算の対応 {pid}'
            if pids and pid not in pids:
                R.err(w, '問題がありません')
            if x.get('category') and x['category'] not in cats:
                R.err(w, f"分類 {x.get('category')} がありません")
            sup = x.get('support')
            if sup not in L.get('support', {}):
                R.err(w, f'support {sup} がありません（full / partial / concept_only / unsupported）')
            elif sup == 'unsupported':
                if x.get('tool'):
                    R.err(w, 'unsupported にツールが書かれています')
            else:
                if x.get('tool') not in tools:
                    R.err(w, f"ツール {x.get('tool')} がどのテーマにもありません")
                if sup == 'full' and not x.get('check'):
                    R.err(w, 'full には正答を再現する入力（check）が要ります')
    return len(seen)


# ---------------------------------------------------------------- 解説の補足（explain.json）
import ast
import math
import operator

_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.Pow: operator.pow,
        ast.USub: operator.neg, ast.UAdd: operator.pos}


def eval_num(expr):
    """数の式だけを計算する（数・+ − × ÷ **・括弧。名前や関数は使えない）"""
    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            return float(n.value)
        if isinstance(n, ast.BinOp) and type(n.op) in _OPS:
            return _OPS[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.UnaryOp) and type(n.op) in _OPS:
            return _OPS[type(n.op)](ev(n.operand))
        raise ValueError('数の式ではありません')
    return ev(ast.parse(expr, mode='eval'))


def grading_number(grading):
    """入力用の答えの最初の {値|有効数字}（例：約{0.16|2} [mol/L] → (0.16, 2)）。無ければ None"""
    m = re.search(r'\{([-+\d.eE]+)\|(\d+)\}', grading or '')
    return (float(m.group(1)), int(m.group(2))) if m else None


def round_sig(x, n):
    if x == 0:
        return 0.0
    return round(x, -int(math.floor(math.log10(abs(x)))) + (n - 1))


def _viz_components():
    t = (ROOT / 'js' / 'viz' / 'render.js').read_text(encoding='utf-8')
    m = re.search(r'export const COMPONENT_NAMES = \[(.*?)\];', t)
    return set(re.findall(r"'([^']+)'", m.group(1))) if m else set()


VIZ_COMPONENTS = _viz_components()   # 図表の部品（js/viz/render.js の COMPONENT_NAMES）
ACID_KA_KEYS = set(re.findall(r"^\s*'?([A-Za-z0-9-]+)'?: \{ Ka:", (ROOT / 'js' / 'calc' / 'refdata.js').read_text(encoding='utf-8'), re.M))


def _num_in_text(v, text):
    """数 v が文章に（0.10・10.0 のような書き方の違いを許して）出てくるか"""
    for m in re.findall(r'(?<![\d.])\d+(?:\.\d+)?', text):
        if abs(float(m) - v) <= 1e-12 * max(1, abs(v)):
            return True
    return False


def check_viz_spec(where, f, p, R):
    """図の部品の spec の数値：問題にある値は問題文・解答に出てくること、ない値は仮定・出典を明記すること"""
    sp, comp = f.get('spec') or {}, f['component']
    text = json.dumps(p['statement'], ensure_ascii=False) + '\n' + json.dumps(p.get('answer', ''), ensure_ascii=False) + '\n' + '\n'.join(json.dumps(s, ensure_ascii=False) for s in p.get('solutions', []))
    w = f'{where} 図 {f["id"]}'
    if comp == 'titration':
        for k, v in (('analyte.C', sp.get('analyte', {}).get('C')), ('analyte.V', sp.get('analyte', {}).get('V')), ('titrant.C', sp.get('titrant', {}).get('C'))):
            if not isinstance(v, (int, float)) or v <= 0:
                R.err(w, f'{k} は正の数が要ります')
            elif f.get('data') == 'problem' and not _num_in_text(v, text):
                R.err(w, f'{k} = {v} が問題文・解答にありません（問題の値を使うと書いた図です）')
        for grp in [sp.get('analyte', {}).get('steps', [])] + [c.get('steps', []) for c in sp.get('compare', [])]:
            if not grp:
                R.err(w, '酸の段 steps がありません')
            for s in grp:
                if s.get('strong'):
                    continue
                if s.get('key'):
                    if s['key'] not in ACID_KA_KEYS:
                        R.err(w, f'電離定数 {s["key"]} が js/calc/refdata.js の ACID_KA にありません')
                elif not (isinstance(s.get('Ka'), (int, float)) and s['Ka'] > 0 and s.get('src') in REF_SOURCES):
                    R.err(w, '弱酸の段には key（ACID_KA）か、Ka と出典 src（SOURCES）が要ります')
        if not isinstance(sp.get('Vmax'), (int, float)) or sp['Vmax'] <= 0:
            R.err(w, 'Vmax は正の数が要ります')
    elif comp == 'energy-distribution':
        for a in sp.get('Ea', []):
            if f.get('data') == 'problem' and not _num_in_text(a['E'], text):
                R.err(w, f'活性化エネルギー {a["E"]} が問題文・解答にありません')
        Ts = sp.get('T', [])
        if not Ts or any(not isinstance(T, (int, float)) or T <= 0 for T in Ts):
            R.err(w, '温度 T は正の数（K）の並びが要ります')
        elif not sp.get('assumedT') and not all(_num_in_text(T, text) for T in Ts):
            R.err(w, '問題にない温度を使うときは assumedT: true（仮定の値）と書きます')


def explain_texts(x):
    """補足の中の文章（LaTeX）を [(場所, 文章)] で"""
    out = []
    for i, sc in enumerate(x['sections']):
        w = f'補足 {i + 1}（{sc["type"]}）'
        for k in ('tex',):
            if sc.get(k):
                out.append((w, sc[k]))
        for g in sc.get('given', []) + sc.get('find', []):
            out.append((w, g['tex']))
        for it in sc.get('items', []) + sc.get('steps', []):
            for k in ('tex', 'note', 'wrong', 'why'):
                if it.get(k):
                    out.append((w, it[k]))
    for f in x.get('figures', []):
        if f.get('caption'):
            out.append((f'図 {f["id"]}', f['caption']))
    return out


def check_explain(d, p, x, K, all_ids, R):
    where = f'{d.name}/explain.json'
    if x['id'] != p['id']:
        R.err(where, f'id {x["id"]} がフォルダの問題 {p["id"]} と違います')
    h = explain_base_hash(p)
    if x['base']['sha256'] != h:
        R.err(where, f'もとの問題（問題文・答え・解説）が変わっています。補足を見直してから base.sha256 を {h} に')
    concepts = {c['id'] for c in K['concepts']}
    laws = {x_['id'] for x_ in K['laws']}
    miscs = {m['id'] for m in K['misconceptions']}
    q_parts = set(part_ids(p['statement']['blocks']))
    a_parts = {a['id']: a for a in p['answer']['parts']}
    fig_ids = [f['id'] for f in x.get('figures', [])]
    if len(fig_ids) != len(set(fig_ids)):
        R.err(where, '図 ID が重複しています')
    used_figs = set()
    kinds = [sc['type'] for sc in x['sections']]
    if kinds.count('steps') > 1 and any(sc['type'] == 'steps' and sc.get('from') for sc in x['sections']):
        R.err(where, 'もとの解説（steps from solution）を 2 回表示しています')
    for i, sc in enumerate(x['sections']):
        w = f'{where} 部品 {i + 1}（{sc["type"]}）'
        if sc.get('part') and sc['part'] not in q_parts:
            R.err(w, f'小問 {sc["part"]} が問題文にありません')
        for c in sc.get('concepts', []):
            if c not in concepts:
                R.err(w, f'概念 {c} が concepts.json にありません')
        for c in sc.get('laws', []):
            if c not in laws:
                R.err(w, f'法則 {c} が laws.json にありません')
        for it in sc.get('items', []) if sc['type'] == 'pitfalls' else []:
            if it.get('misconception') and it['misconception'] not in miscs:
                R.err(w, f'誤概念 {it["misconception"]} が misconceptions.json にありません')
        for q in sc.get('problems', []):
            if q not in all_ids:
                R.err(w, f'関連の問題 {q} がありません')
            if q == p['id']:
                R.err(w, '関連の問題に自分自身があります')
        if sc.get('zukan'):
            check_zukan_ref(sc['zukan'], R, w)
        if sc['type'] == 'steps' and not sc.get('from') and not sc.get('items'):
            R.err(w, 'steps には from: "solution" か items が要ります')
        if sc.get('tool'):   # 計算ワークベンチへの案内は、対応表（links.json）で支えている問題・道具だけ（A5 の判断を補足から崩さない）
            L = LINKS.get(p['id'])
            if not L or L.get('support') == 'unsupported' or L.get('tool') != sc['tool']['tool']:
                R.err(w, f'計算ワークベンチの道具 {sc["tool"]["tool"]} は、content/calc/links.json でこの問題に結ばれていないので案内できません')
        if sc['type'] == 'steps' and sc.get('from') and sc.get('items'):
            R.err(w, 'steps の from と items は同時に使えません')
        if sc.get('ref'):
            used_figs.add(sc['ref'])
            if sc['ref'] not in fig_ids:
                R.err(w, f'図 {sc["ref"]} が figures にありません')
        # 検算の式
        for it in sc.get('items', []) if sc['type'] == 'check' else []:
            v = it.get('verify')
            if not v:
                continue
            try:
                val = eval_num(v['expr'])
            except Exception as e:
                R.err(w, f'検算の式 {v["expr"]} を計算できません（{e}）')
                continue
            if 'expect' in v:
                try:
                    exp = eval_num(v['expect'])
                except Exception as e:
                    R.err(w, f'検算の期待値 {v["expect"]} を計算できません（{e}）')
                    continue
                rel = v.get('rel', 1e-9)
                if abs(val - exp) > rel * max(abs(exp), 1e-300):
                    R.err(w, f'検算が合いません：{v["expr"]} = {val:.6g}、期待 {v["expect"]} = {exp:.6g}（許容 {rel}）')
            if 'answer' in v:
                a = a_parts.get(v['answer'])
                g = grading_number(a.get('grading')) if a else None
                if not a:
                    R.err(w, f'答えの小問 {v["answer"]} がありません')
                elif not g:
                    R.err(w, f'答え ({v["answer"]}) の入力用の答えに {{値|有効数字}} がないので照合できません')
                elif round_sig(val, g[1]) != round_sig(g[0], g[1]):
                    R.err(w, f'検算の値 {val:.6g} を有効数字 {g[1]} 桁にすると、入力用の答え {g[0]} と合いません')
            if 'expect' not in v and 'answer' not in v:
                R.err(w, 'verify には expect か answer が要ります')
    for f0 in x.get('figures', []):
        if f0['id'] not in used_figs:
            R.err(where, f'図 {f0["id"]} がどの部品からも参照されていません')
        # 共有の図（use）と図鑑のデータの参照（$chem）を解決してから検査する（Phase 3-1）
        errs = []
        f, _info = figlib.resolve_figure(f0, SHARED_FIGS, errs, f'図 {f0["id"]}：')
        for e in errs:
            R.err(where, e)
        if f is None:
            continue
        if f.get('component') in figlib.COMPONENT_SPEC_KEYS:
            extra = sorted(set(f.get('spec') or {}) - set(figlib.COMPONENT_SPEC_KEYS[f['component']]))
            if extra:
                R.err(where, f'図 {f["id"]} の spec の {"・".join(extra)} は部品 {f["component"]} の項目にありません')
        if f.get('component') and f['component'] not in VIZ_COMPONENTS:
            R.err(where, f'図 {f["id"]} の部品 {f["component"]} はまだありません')
        elif f.get('component'):
            check_viz_spec(where, f, p, R)
        if f.get('data', '').startswith('ref:'):
            src = f['data'][4:]
            if src not in REF_SOURCES:
                R.err(where, f'図 {f["id"]} の出典 {src} が js/calc/refdata.js の SOURCES にありません')
    # 反応式のつり合い
    for src, text in explain_texts(x):
        for eq in re.findall(r'\\ce\{((?:[^{}]|\{[^{}]*\})*)\}', text):
            if should_check(eq):
                e = check_equation(clean_ce(eq))
                if e:
                    R.err(where, f'{src} の反応式 {eq} が{e}')
    # 人・専門家の確認は AI が付けない（付けるなら人が by・date を書く）
    for k in ('human', 'expert'):
        if x['qa'][k] is not None and x['provenance']['by'] == 'ai' and not x['qa'][k].get('by'):
            R.err(where, f'qa.{k} に確認した人がありません')


def _ref_sources():
    t = (ROOT / 'js' / 'calc' / 'refdata.js').read_text(encoding='utf-8')
    m = re.search(r'export const SOURCES = \{(.*?)\n\};', t, re.S)
    return set(re.findall(r'^\s*([a-zA-Z0-9_]+):', m.group(1), re.M)) if m else set()


REF_SOURCES = _ref_sources()
SHARED_FIGS = figlib.load_shared()
LINKS = json.loads((CONTENT / 'calc' / 'links.json').read_text(encoding='utf-8'))['problems']


def check_explains(probs, K, R):
    all_ids = {p['id'] for _, p in probs}
    figlib.check_shared(SHARED_FIGS, R.err, R.warn, components=VIZ_COMPONENTS)   # 共有の図そのもの（Phase 3-1）
    n = 0
    for d, p in probs:
        x = load_explain(d)
        if x is None:
            continue
        n += 1
        check_explain(d, p, x, K, all_ids, R)
    return n


def main():
    R = Report()
    K = load_knowledge()
    probs = load_problems()
    ids_seen = {}
    for d, p in probs:
        check_problem(d, p, K, R, ids_seen)
    check_knowledge(K, set(ids_seen), R)
    check_chem_data(R)
    ncalc = check_calc(K, R)
    nexp = check_explains(probs, K, R)
    ids = sorted(ids_seen)
    if '--write-golden' in sys.argv:
        GOLDEN.parent.mkdir(parents=True, exist_ok=True)
        old = set(GOLDEN.read_text(encoding='utf-8').split()) if GOLDEN.exists() else set()
        GOLDEN.write_text('\n'.join(sorted(old | set(ids))) + '\n', encoding='utf-8')
        print(f'台帳 tests/golden/ids.txt を更新しました（{len(old | set(ids))}件）')
    elif GOLDEN.exists():
        lost = sorted(set(GOLDEN.read_text(encoding='utf-8').split()) - set(ids))
        for x in lost:
            R.err('台帳', f'問題ID {x} が消えています（ID は消さない。出さないときは quality.status を hidden に）')
    nfig = sum(len(p['figures']) for _, p in probs)
    print(f'問題 {len(probs)}問・図 {nfig}枚・概念 {len(K["concepts"])}・法則 {len(K["laws"])}・誤概念 {len(K["misconceptions"])}・'
          f'図鑑のデータ・計算テーマ {ncalc}・解説の補足 {nexp} を検査：エラー {len(R.errors)}件、警告 {len(R.warnings)}件')
    for e in R.errors[:60]:
        print('  ✗', e)
    for w in R.warnings[:30]:
        print('  ・', w)
    sys.exit(1 if R.errors else 0)


if __name__ == '__main__':
    main()
