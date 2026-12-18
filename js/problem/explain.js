// 解説の補足（Phase 1）：問題の本体の x（content/…/explain.json からビルド）から、部品に分けた解説を組む。
//   x の無い問題は使わない（今までどおりの解説を表示する）。
//   もとの解説は消さない：steps（from: "solution"）の場所に、もとの解説をそのまま「解き方」として出す。
//   steps の部品が無いときも、もとの解説は「解き方」として必ず出す。
//   AI が作った補足には「AI 作成・人の確認はまだ」と 1 回だけ示す（人の確認の欄が空のとき）。
//   HTML の文字列を返すだけ（DOM を触らない）。数式はアプリの KaTeX が描く。
export const FILE_VERSION = '0.7.0';

// 部品の並び（ファイルの中の順ではなく、この順に出す。同じ種類はファイルの順）
export const ORDER = ['organize', 'prereq', 'laws', 'strategy', 'figure', 'graph', 'steps', 'check', 'pitfalls', 'derivation', 'advanced', 'related'];
export const TITLE = { organize: '問題の整理', prereq: '必要な基礎知識', laws: '使用する法則', strategy: '解法の選択理由', figure: '図', graph: 'グラフ',
  steps: '解き方', check: '検算', pitfalls: '誤答の原因', derivation: '公式の導出', advanced: '発展', related: '関連' };
// 開閉式にする部品と、初めに開いておくか
const FOLD = { check: true, pitfalls: true, derivation: false, advanced: false };
const CHECK_KIND = { units: '単位', magnitude: '桁', reverse: '逆に代入', limit: '極端な場合', alt: '別の解き方', answer: '答えとの照合', coverage: 'もれ・重なり' };

// x：本体の x。b：本体（s・k など）。h：{ esc, formatSolution, concept(id)→名前, law(id)→名前, problem(id)→主題, figure(ref)→HTML }
export function explainHTML(x, b, h) {
  const secs = [...x.sec];
  if (!secs.some(s => s.t === 'steps')) secs.push({ t: 'steps', from: 'solution' });   // もとの解説は必ず出す
  const sorted = ORDER.flatMap(t => secs.filter(s => s.t === t));
  const aiNote = x.prov && x.prov.by === 'ai' && !(x.qa && x.qa.human)
    ? `<p class="xp-ai">補足：AI 作成・人の確認はまだ</p>` : '';
  let keyDone = false;
  const parts = sorted.map(s => {
    let out = section(s, b, h);
    // 核となる考え方（idea）は、解法の選択理由のあとに置く（無ければ解き方の前）
    if (!keyDone && b.k && (s.t === 'strategy' || (s.t === 'steps' && !sorted.some(z => z.t === 'strategy')))) {
      const key = `<div class="keypoint"><b>核となる考え方</b>${b.k}</div>`;
      out = s.t === 'strategy' ? out + key : key + out;
      keyDone = true;
    }
    return out;
  });
  return `<div class="xp" data-sections="${sorted.map(s => s.t).join(' ')}">${aiNote}${parts.join('')}</div>`;
}

function head(s) {
  return `${TITLE[s.t]}${s.part ? `<span class="xp-part">(${s.part})</span>` : ''}`;
}

function wrap(s, body) {
  const cls = `xp-sec xp-${s.t}`;
  if (s.t in FOLD) return `<details class="${cls}"${FOLD[s.t] ? ' open' : ''}><summary>${head(s)}</summary>${body}</details>`;
  return `<section class="${cls}"><h4>${head(s)}</h4>${body}</section>`;
}

function section(s, b, h) {
  const E = h.esc, lead = s.h ? `<div class="xp-tex">${s.h}</div>` : '';
  switch (s.t) {
    case 'organize': {
      const row = (g) => `<div class="xp-row"><span class="xp-k">${g.l}</span><span>${g.h}</span></div>`;
      return wrap(s, `${s.given && s.given.length ? `<div class="xp-list"><b class="xp-lab">与えられたもの</b>${s.given.map(row).join('')}</div>` : ''}${s.find && s.find.length ? `<div class="xp-list"><b class="xp-lab">求めるもの</b>${s.find.map(row).join('')}</div>` : ''}${lead}`);
    }
    case 'laws':
      return wrap(s, `${s.laws.map(l => `<div class="xp-law"><a class="xp-out" href="#law=${encodeURIComponent(l.id)}">${E(l.name)}${l.deriv ? '（導出つき）' : ''}</a><div class="xp-formula">$\\displaystyle ${l.tex}$</div>${l.cond ? `<div class="xp-cond">${l.cond}</div>` : ''}</div>`).join('')}${lead}`);
    case 'prereq':
      return wrap(s, `${chips((s.concepts || []).map(id => E(h.concept(id) || id)))}${lead}`);
    case 'strategy': case 'advanced':
      return wrap(s, lead);
    case 'figure': case 'graph':
      return wrap(s, `${h.figure ? h.figure(s.ref) : ''}${lead}`);
    case 'derivation':
      return wrap(s, `${lead}<ol class="xp-ol">${s.steps.map(st => `<li>${st.h}${st.n ? `<div class="xp-n">${st.n}</div>` : ''}</li>`).join('')}</ol>`);
    case 'steps':
      return wrap(s, s.from === 'solution'
        ? `${lead}<div class="qhtml sol">${h.formatSolution(b.s) || '（解説なし）'}</div>`
        : `${lead}<ol class="xp-ol">${s.steps.map(st => `<li>${st.h}${st.n ? `<div class="xp-n">${st.n}</div>` : ''}</li>`).join('')}</ol>`);
    case 'check':
      return wrap(s, `<ul class="xp-checks">${s.items.map(it => `<li><span class="chip plain">${CHECK_KIND[it.k] || E(it.k)}</span>${it.h}</li>`).join('')}</ul>${lead}`);
    case 'pitfalls':
      return wrap(s, `${s.items.map(it => `<div class="misc"><span class="wrong">✗ ${it.w}</span><span class="right">→ ${it.y}</span></div>`).join('')}${lead}`);
    case 'related': {
      const links = [
        ...(s.concepts || []).map(id => `<span class="chip plain">${E(h.concept(id) || id)}</span>`),
        ...(s.laws || []).map(id => `<a class="chip plain xp-out" href="#law=${encodeURIComponent(id)}">${E(h.law(id) || id)}</a>`),
        ...(s.problems || []).map(id => `<a class="chip plain xp-out" href="#ids=${encodeURIComponent(id)}">${E(id)}${h.problem(id) ? `：${E(h.problem(id))}` : ''}</a>`),
        ...(s.zukan ? [`<a class="chip plain xp-out" href="${s.zukan.page === 'laws' ? `#law=${encodeURIComponent(s.zukan.key)}` : `#zukan=${s.zukan.page}/${encodeURIComponent(s.zukan.key)}`}">図鑑：${E(s.zukan.key)}</a>`] : []),
      ];
      return wrap(s, `${links.length ? `<div class="xp-chips">${links.join('')}</div>` : ''}${lead}`);
    }
    default:
      return '';
  }
}

function chips(names) {
  return names.length ? `<div class="xp-chips">${names.map(n => `<span class="chip plain">${n}</span>`).join('')}</div>` : '';
}
