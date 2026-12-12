// 計算ワークベンチの画面（#calc）
//   #calc                    目的から選ぶ（ホーム）
//   #calc=<テーマ>            テーマ（最初のツール）
//   #calc=<テーマ>/<ツール>   ツール
//   #calc=<テーマ>/<ツール>/practice  練習モード（途中式を 1 段ずつ入力）
// 計算そのものは js/calc/（画面を持たない純粋な関数）。ここは入力・表示・記録・ほかの機能へのつながりだけ。
import { checkAnswer, rng, unitLabel, parseNum } from './calc/core.js';
import { massTable, molarMass, parseFormula } from './calc/chem.js';
import { lineChart, barTable } from './calc/chart.js';
import { TOOLS, toolById, relatedProblems, recordUse, recordPractice, markReview, dueTools, themeStats, weakestTheme } from './calc/registry.js';

export const FILE_VERSION = '0.4.0';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const attr = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const memo = {};          // ツールごとの入力（この画面を開いている間だけ覚える）
let usedOnce = new Set(); // このページを開いてから「使った」と記録したツール

export function renderWorkbench(view, data, arg, ctx) {
  const table = massTable(data.elements);
  const themes = data.themes, themeById = new Map(themes.map(t => [t.id, t]));
  const [tid, toolId, mode0] = String(arg || '').split('?')[0].split('/');
  const mode = mode0;
  const theme = themeById.get(tid);
  if (!theme) return renderHome(view, data, ctx);
  const tool = toolById.get(toolId && theme.tools.includes(toolId) ? toolId : theme.tools[0]);
  if (!tool) { view.innerHTML = `<p class="muted">このテーマのツールはまだありません。</p>`; return; }
  return renderTheme(view, { data, theme, tool, mode: mode === 'practice' ? 'practice' : 'calc', table }, ctx);
}

// ---------------------------------------------------------------- ホーム：目的から選ぶ
function renderHome(view, data, ctx) {
  const { esc, state } = ctx;
  const due = dueTools(state);
  const weak = weakestTheme(state, data.themes.filter(t => t.tools.every(id => toolById.has(id))));
  const ready = data.domains.filter(d => d.ready), later = data.domains.filter(d => !d.ready);
  const themeOfTool = (id) => data.themes.find(t => t.tools.includes(id));
  const unitNames = ctx.unitNames || {};
  const units = [...new Set(data.themes.flatMap(t => t.units))].filter(u => u.startsWith('THE'));
  view.innerHTML = `
    <div class="fade-in wb">
      <div class="kicker">計算ワークベンチ · 理論化学</div>
      <h1>何を求めたい？</h1>
      <p class="sub">求めたい量から選ぶと、使う法則・計算の手順・単位の確認まで、1 つの画面で確かめながら計算できます。条件を変えると、結果とグラフがすぐに変わります。「練習する」では途中式を 1 段ずつ入力し、どこでまちがえたかがわかります。</p>
      ${due.length || weak ? `<div class="panel wb-review">
        ${due.length ? `<p style="margin:0"><b>練習の復習</b>　${due.map(id => { const t = themeOfTool(id); return t ? `<a class="chip plain" href="#calc=${t.id}/${id}/practice">${esc(toolById.get(id).name)}</a>` : ''; }).join('')}</p>` : ''}
        ${weak ? `<p style="margin:${due.length ? '8px' : '0'} 0 0">苦手な計算テーマ：<a href="#calc=${weak.t.id}"><b>${esc(weak.t.name)}</b></a>（最近の練習で 1 回で正解 ${Math.round(weak.score * 100)} %）</p>` : ''}
      </div>` : ''}
      ${ready.map(d => `<h2>${esc(d.name)}</h2>
        <div class="wb-themes">${data.themes.filter(t => t.domain === d.id).map(t => {
          const st = themeStats(state, t);
          return `<div class="wb-theme">
            <a class="wb-tname" href="#calc=${t.id}"><b>${esc(t.name)}</b>${st.n ? `<span class="chip plain">練習 ${st.n}回${st.score != null ? `・1回で正解 ${Math.round(st.score * 100)} %` : ''}</span>` : ''}</a>
            <ul class="wb-goals">${t.goals.map(g => `<li><a href="#calc=${t.id}/${g.tool}">${esc(g.text)} ›</a></li>`).join('')}</ul>
          </div>`;
        }).join('')}</div>`).join('')}
      <h2>単元から探す</h2>
      <div class="wb-units">${units.map(u => `<details class="wb-unit"><summary>${esc(unitNames[u] || u)}</summary>${data.themes.filter(t => t.units.includes(u)).map(t => `<a class="chip plain" href="#calc=${t.id}">${esc(t.name)}</a>`).join('')}</details>`).join('')}</div>
      ${later.length ? `<div class="panel muted small wb-later"><b>これから追加する領域</b>：${later.map(d => `${esc(d.name)}（${esc(d.desc)}）`).join('、')}。いまは問題演習・図鑑・暗記カードで学べます。</div>` : ''}
      <p class="muted small" style="margin-top:14px">計算に使う原子量・定数は高校化学の慣例の値（H = 1.0、C = 12、$N_{\\mathrm A}=6.02\\times10^{23}$ /mol、標準状態 22.4 L/mol など）。公式を覚えるのは「暗記」タブのカード、使えるようにするのはここ。</p>
    </div>`;
  ctx.math(view);
}

// ---------------------------------------------------------------- テーマ・ツール
function renderTheme(view, S, ctx) {
  const { esc, state, LEVELS } = ctx;
  const { data, theme, tool } = S;
  const dom = data.domains.find(d => d.id === theme.domain);
  const probs = relatedProblems(theme, ctx.ENTRIES);
  const rec = (state.calc || {})[tool.id];
  view.innerHTML = `
    <div class="fade-in wb">
      <a class="back" href="#calc">‹ 計算ワークベンチ</a>
      <div class="kicker">${esc(dom ? dom.name : '')}</div>
      <h1>${esc(theme.name)}</h1>
      ${theme.tools.length > 1 ? `<div class="segment wb-tools">${theme.tools.map(id => `<a href="#calc=${theme.id}/${id}${S.mode === 'practice' ? '/practice' : ''}" class="${id === tool.id ? 'on' : ''}">${esc(toolById.get(id).name)}</a>`).join('')}</div>` : ''}
      <p class="sub wb-goal">${esc(tool.goal)}</p>
      <div class="segment wb-mode">
        <a href="#calc=${theme.id}/${tool.id}" class="${S.mode === 'calc' ? 'on' : ''}">計算する</a>
        <a href="#calc=${theme.id}/${tool.id}/practice" class="${S.mode === 'practice' ? 'on' : ''}">練習する（途中式を入力）</a>
      </div>
      <div id="wbmain"></div>
      ${techHTML(theme, esc)}
      ${levelsHTML(theme, probs, LEVELS, esc)}
      <h2>つながり</h2>
      <div class="panel wb-links">
        ${theme.laws.length ? `<div class="wb-lrow"><b>法則の説明（導出つき）</b>${theme.laws.map(id => ctx.lawName(id) ? `<a class="chip plain" href="#law=${id}">${esc(ctx.lawName(id))}</a>` : '').join('')}</div>` : ''}
        ${theme.cards.length ? `<div class="wb-lrow"><b>暗記カード</b>${theme.cards.map(c => `<a class="chip plain" href="#deck=${c.deck}">${esc(c.label)}</a>`).join('')}<span class="muted small">公式を覚えているかの確認用。使えるかどうかは、ここの練習で確かめる。</span></div>` : ''}
        ${theme.zukan.length ? `<div class="wb-lrow"><b>図鑑</b>${theme.zukan.map(z => `<a class="chip plain" href="${attr(z.href)}">${esc(z.label)}</a>`).join('')}</div>` : ''}
        <div class="wb-lrow"><b>練習の記録</b><span>${rec && rec.n ? `${rec.n}回（1回で正解 ${rec.ok}回）` : 'まだ練習していません'}</span>
          <button class="btn ghost small" id="wbmark">${rec && rec.mark ? '復習の予定から外す' : '復習に追加'}</button></div>
      </div>
      ${probs.length ? `<h2>関連する演習問題（${probs.length}問）</h2>
        <div class="wb-probs">${probs.slice(0, 6).map(e => `<button class="wb-prob" data-id="${attr(e.id)}"><span class="chip lv${e.lv}">${esc(LEVELS[e.lv])}</span><span>${esc(e.th)}</span></button>`).join('')}</div>
        <button class="btn primary block" id="wbprobs" style="margin-top:10px">関連する問題をまとめて解く（${Math.min(probs.length, 10)}問）</button>` : ''}
    </div>`;
  ctx.math(view);
  $$('.wb-prob').forEach(b => b.addEventListener('click', () => ctx.openIds([b.dataset.id])));
  $('#wbprobs')?.addEventListener('click', () => ctx.openIds(probs.slice(0, 10).map(e => e.id)));
  $$('.wb-lvgo').forEach(b => b.addEventListener('click', () => ctx.openIds(probs.filter(e => e.lv === +b.dataset.lv).slice(0, 10).map(e => e.id))));
  $('#wbmark').addEventListener('click', () => {
    const on = !(rec && rec.mark);
    markReview(state, tool.id, on); ctx.save();
    ctx.toast(on ? '復習に追加しました（ホームと計算ワークベンチに出ます）' : '復習の予定から外しました');
    renderTheme(view, S, ctx);
  });
  if (S.mode === 'practice') renderPractice($('#wbmain'), S, ctx);
  else renderCalc($('#wbmain'), S, ctx);
}

const TECH = [['fastest', '最短で解く方法'], ['standard', '標準的な解法'], ['simplify', '計算を簡単にするテクニック'], ['mental', '暗算できる条件'], ['mistakes', '典型的な計算ミス'], ['approx', '近似の使いどころ'], ['alt', '別解'], ['patterns', '入試での出題パターン']];
function techHTML(theme, esc) {
  const t = theme.tech;
  const body = (v) => (Array.isArray(v) ? `<ul>${v.map(x => `<li>${x}</li>`).join('')}</ul>` : `<p>${v}</p>`);
  return `<h2>解き方とテクニック</h2><div class="wb-tech">${TECH.map(([k, name], i) => `<details ${i < 2 ? 'open' : ''}><summary>${esc(name)}</summary><div class="qhtml">${body(t[k])}</div></details>`).join('')}
    <p class="muted small">なぜその方法が使えるのかは、上の「計算」の「公式が成り立つ理由」と、法則のページの導出で確かめられます。</p></div>`;
}
function levelsHTML(theme, probs, LEVELS, esc) {
  const tool = toolById.get(theme.tools[0]);
  const prac = new Set(theme.tools.flatMap(id => (toolById.get(id).practice || {}).levels || []));
  return `<h2>難易度の段階</h2><ol class="wb-levels">${theme.levels.map(l => {
    const n = probs.filter(e => e.lv === l.lv).length;
    return `<li><span class="chip lv${l.lv}">${esc(LEVELS[l.lv])}</span><div class="qhtml">${l.text}</div>
      <div class="wb-lvacts">${prac.has(l.lv) ? `<a class="chip plain" href="#calc=${theme.id}/${theme.tools.find(id => (toolById.get(id).practice || {}).levels.includes(l.lv)) || tool.id}/practice?lv=${l.lv}">この段階を練習</a>` : ''}${n ? `<button class="chip plain wb-lvgo" data-lv="${l.lv}">この段階の問題（${n}問）</button>` : ''}</div></li>`;
  }).join('')}</ol>`;
}

// ---------------------------------------------------------------- 計算モード
function renderCalc(host, S, ctx) {
  const { esc, state } = ctx;
  const { tool } = S;
  const vals = memo[tool.id] || (memo[tool.id] = { ...tool.defaults });
  const sigSetting = () => (state.settings.calcSig === 2 || state.settings.calcSig === 3 ? state.settings.calcSig : 'auto');
  host.innerHTML = `<div class="wb-grid">
      <div class="wb-left">
        <div class="panel wb-in" id="wbin"></div>
        <div id="wbchart"></div>
      </div>
      <div class="wb-right" id="wbout"></div>
    </div>`;
  let sig = '';
  const drawInputs = () => {
    const ins = tool.inputs(vals);
    sig = ins.map(i => `${i.key}:${i.type}:${(i.units || []).join(',')}:${(i.options || []).map(o => o[0]).join(',')}`).join('|');
    $('#wbin', host).innerHTML = ins.map(i => inputHTML(i, vals, ctx, S)).join('') + `
      <div class="wb-field wb-sig"><label>有効数字</label><div class="segment small">${[['auto', '自動'], [2, '2 桁'], [3, '3 桁']].map(([k, n]) => `<button data-sig="${k}" class="${String(sigSetting()) === String(k) ? 'on' : ''}">${n}</button>`).join('')}</div>
      <span class="muted small">自動：与えられた数値の桁数のうち最も少ないもの</span></div>`;
    ctx.math($('#wbin', host));
    bindInputs();
  };
  const bindInputs = () => {
    $$('#wbin [data-k]', host).forEach(el => {
      const ev = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(ev, () => { vals[el.dataset.k] = el.value; onChange(el); });
    });
    $$('#wbin .segment [data-opt]', host).forEach(b => b.addEventListener('click', () => { vals[b.dataset.key] = b.dataset.opt; ctx.play && ctx.play('tap'); drawInputs(); update(); }));
    $$('#wbin [data-sig]', host).forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.sig; state.settings.calcSig = k === 'auto' ? undefined : Number(k); ctx.save(); drawInputs(); update();
    }));
    $$('#wbin [data-preset]', host).forEach(sel => sel.addEventListener('change', () => { if (sel.value) { vals[sel.dataset.preset] = sel.value; drawInputs(); update(); } }));
  };
  let tmr = null;
  const onChange = (el) => {
    if (el.dataset.prev) drawPreview(el);
    clearTimeout(tmr);
    tmr = setTimeout(() => {
      const nsig = tool.inputs(vals).map(i => `${i.key}:${i.type}:${(i.units || []).join(',')}:${(i.options || []).map(o => o[0]).join(',')}`).join('|');
      if (nsig !== sig) { const ae = document.activeElement && document.activeElement.dataset.k; drawInputs(); if (ae) { const e2 = $(`#wbin [data-k="${ae}"]`, host); if (e2) { e2.focus(); const n = e2.value.length; try { e2.setSelectionRange(n, n); } catch { /* select */ } } } }
      update(true);
    }, 220);
  };
  const drawPreview = (el) => {
    const box = $(`#prev-${el.dataset.k}`, host);
    if (!box) return;
    box.innerHTML = previewHTML(el.dataset.prev, el.value, S.table, ctx.esc);
    ctx.math(box);
  };
  const update = (byUser = false) => {
    let r;
    try { r = tool.compute(vals, { table: S.table, sig: sigSetting() }); }
    catch (e) { r = { ok: false, errors: [`計算できませんでした（${e.message}）`] }; }
    $('#wbout', host).innerHTML = reportHTML(r, ctx, tool);
    ctx.math($('#wbout', host));
    $('#wbfix', host)?.addEventListener('click', () => { vals.eq = r.fix; drawInputs(); update(true); });
    const ch = $('#wbchart', host);
    ch.innerHTML = r.ok && r.chart ? `<div class="panel wb-chartp"><b class="cb-label">グラフ</b>${chartHTML(r.chart)}</div>` : '';
    if (r.ok && byUser && !usedOnce.has(tool.id)) { usedOnce.add(tool.id); recordUse(state, tool.id); ctx.save(); }
  };
  drawInputs();
  $$('#wbin [data-prev]', host).forEach(drawPreview);
  update();
}

function inputHTML(i, vals, ctx, S) {
  const { esc } = ctx;
  const id = `wb-${i.key}`;
  const help = i.help ? `<span class="muted small">${esc(i.help)}</span>` : '';
  if (i.type === 'select') {
    return `<div class="wb-field"><label>${esc(i.label)}</label><div class="segment small wrap">${i.options.map(([k, n]) => `<button data-key="${i.key}" data-opt="${attr(k)}" class="${String(vals[i.key]) === String(k) ? 'on' : ''}">${esc(n)}</button>`).join('')}</div></div>`;
  }
  if (i.type === 'formula') {
    return `<div class="wb-field"><label for="${id}">${esc(i.label)}</label><input id="${id}" data-k="${i.key}" data-prev="formula" value="${attr(vals[i.key] ?? '')}" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="text">
      <div class="wb-prev" id="prev-${i.key}"></div>${help}</div>`;
  }
  if (i.type === 'equation') {
    const rx = (S.data.reactions || []);
    return `<div class="wb-field"><label for="${id}">${esc(i.label)}</label><input id="${id}" data-k="${i.key}" data-prev="equation" value="${attr(vals[i.key] ?? '')}" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div class="wb-prev" id="prev-${i.key}"></div>
      ${rx.length ? `<select data-preset="${i.key}" aria-label="図鑑の反応式から選ぶ"><option value="">図鑑の反応式から選ぶ…</option>${rx.map(r => `<option value="${attr(r.eq)}">${esc(r.title)}：${esc(r.eq.replace(/->/, '→').replace(/<=>/, '⇄'))}</option>`).join('')}</select>` : ''}${help}</div>`;
  }
  if (i.type === 'number') {
    return `<div class="wb-field"><label for="${id}">${esc(i.label)}</label><input id="${id}" data-k="${i.key}" value="${attr(vals[i.key] ?? '')}" inputmode="decimal" autocomplete="off">${help}</div>`;
  }
  // qty：数値と単位
  const units = i.units || [];
  const u = vals[i.key + '@u'] && units.includes(vals[i.key + '@u']) ? vals[i.key + '@u'] : (vals[i.key + '@u'] = units[0]);
  return `<div class="wb-field"><label for="${id}">${i.ce ? `<span class="qhtml">$\\ce{${attr(i.ce)}}$</span> ` : ''}${esc(i.ce ? i.label.replace(i.ce, '').trim() : i.label)}${i.optional ? '<small class="muted">（任意）</small>' : ''}</label>
    <div class="wb-qty"><input id="${id}" data-k="${i.key}" value="${attr(vals[i.key] ?? '')}" inputmode="decimal" autocomplete="off" placeholder="${i.optional ? '空欄でもよい' : ''}">
    ${units.length > 1 ? `<select data-k="${i.key}@u" aria-label="単位">${units.map(x => `<option value="${attr(x)}" ${x === u ? 'selected' : ''}>${esc(unitLabel(x === 'L' && i.ce ? 'L' : x))}${x === 'L' && i.ce ? '（気体・標準状態）' : ''}</option>`).join('')}</select>` : `<span class="wb-unit1">${esc(unitLabel(units[0] || ''))}</span>`}</div>${help}</div>`;
}
function previewHTML(kind, text, table, esc) {
  if (!String(text).trim()) return '';
  if (kind === 'formula') {
    const r = molarMass(text, table);
    if (!r.ok) return `<span class="wb-bad">${esc(r.error)}</span>`;
    return `$\\ce{${attr(String(text).replace(/[{}\\$]/g, ''))}}$ <span class="muted small">モル質量 ${r.M} g/mol</span>`;
  }
  return `$\\ce{${attr(String(text).replace(/[{}\\$]/g, '').replace(/→/g, '->'))}}$`;
}

function chartHTML(c) {
  if (c.type === 'bars') return barTable({ rows: c.rows });
  return lineChart(c);
}

// 計算の報告：1 条件 → 2 求める量 → 3 法則 → 4 理由 → 5・6 代入と計算 → 7 単位 → 8 結果 → 9 意味と注意
function reportHTML(r, ctx, tool) {
  const { esc } = ctx;
  if (!r.ok) {
    return `<div class="panel wb-err"><b>この条件では計算できません</b><ul>${r.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>
      ${r.fix ? `<p style="margin:8px 0 0">係数を求めると：$\\ce{${attr(r.fix)}}$</p><button class="btn small" id="wbfix">この係数で計算する</button>` : ''}</div>`;
  }
  const T = (s) => attr(s);
  const conv = r.steps.filter(s => s.conv), calc = r.steps.filter(s => !s.conv);
  const stepList = (list) => `<ol class="wb-steps">${list.map(s => `<li><div class="wb-tex">\\[${T(s.tex)}\\]</div>${s.note ? `<p class="muted small qhtml">${T(s.note)}</p>` : ''}</li>`).join('')}</ol>`;
  const sec = (n, title, body, cls = '') => `<section class="wb-sec ${cls}"><h3><i>${n}</i>${title}</h3>${body}</section>`;
  return `<div class="panel wb-report">
    ${sec(1, '与えられた条件', `<ul class="wb-given">${r.given.map(g => `<li><span>${esc(g.label)}</span> $${T(g.tex)}$</li>`).join('')}</ul>`)}
    ${sec(2, '求める量', `<p class="qhtml">${T(r.target)}</p>`)}
    ${sec(3, '使う法則・公式', `<ul class="wb-laws">${r.laws.map(l => `<li><span>${l.law && ctx.lawName(l.law) ? `<a href="#law=${l.law}">${esc(l.name)}</a>` : esc(l.name)}</span> $\\displaystyle ${T(l.tex)}$</li>`).join('')}</ul>`)}
    ${sec(4, '公式が成り立つ理由', `<p class="qhtml">${T(r.why)}</p>`)}
    ${sec(5, '数値の代入（単位をそろえる）', conv.length ? stepList(conv) : '<p>与えられた値は、公式の単位（g・mol・L など）のまま代入できる。</p>')}
    ${sec(6, '計算過程', stepList(calc))}
    ${sec(7, '単位の確認', `<p class="qhtml">${T(r.units)}</p>`)}
    ${sec(8, '最終結果', `<div class="wb-results">${r.result.map(x => `<div class="wb-res"><span>${esc(x.label)}</span><b>$${T(x.tex)}$</b></div>`).join('')}</div>
      ${r.massCheck ? `<p class="muted small">質量保存の確かめ：反応前 ${Number(r.massCheck.before.toPrecision(4))} g = 反応後 ${Number(r.massCheck.after.toPrecision(4))} g</p>` : ''}`, 'wb-final')}
    ${sec(9, '結果の意味と注意', `<ul class="wb-notes">${r.notes.map(n => `<li class="qhtml">${T(n)}</li>`).join('')}${r.warnings.map(w => `<li class="wb-warn qhtml">${T(w)}</li>`).join('')}</ul>`)}
  </div>`;
}

// ---------------------------------------------------------------- 練習モード
function renderPractice(host, S, ctx) {
  const { esc, state, LEVELS } = ctx;
  const { tool } = S;
  const P = tool.practice;
  if (!P) { host.innerHTML = '<p class="muted">このツールには練習がまだありません。</p>'; return; }
  const want = Number((location.hash.match(/[?&]lv=(\d)/) || [])[1]);
  let lv = P.levels.includes(want) ? want : (S.lv ?? P.levels[0]);
  const start = () => {
    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    const g = P.gen(lv, rng(seed));
    const r = tool.compute(g.vals, { table: S.table, sig: g.sig || 'auto' });
    if (!r.ok) { host.innerHTML = `<p class="muted">練習の問題を作れませんでした（${esc(r.errors.join('、'))}）。</p>`; return; }
    const steps = r.steps.filter(s => s.ask && g.asks.includes(s.ask.key));
    const asks = steps.map(s => ({ ...s.ask, step: s, tries: 0, done: false, shown: false }));
    if (!asks.length) { host.innerHTML = '<p class="muted">練習の問題を作れませんでした。</p>'; return; }
    const t0 = Date.now();
    let cur = 0;
    const draw = () => {
      host.innerHTML = `
        <div class="wb-plv"><span class="muted small">難易度</span><div class="segment small">${P.levels.map(k => `<button data-lv="${k}" class="${k === lv ? 'on' : ''}">${esc(LEVELS[k])}</button>`).join('')}</div></div>
        <div class="panel wb-prompt"><p class="qhtml" style="margin:0">${esc(g.prompt)}</p>
          <p class="muted small" style="margin:8px 0 0">原子量・定数は高校化学の値（上の「計算する」と同じ）。途中の値は有効数字 3 桁程度で入れる（丸めの違いは許す）。${g.sig ? `答えは有効数字 ${g.sig} 桁。` : ''}</p></div>
        <ol class="wb-asks">${asks.map((a, i) => `<li class="${a.done ? (a.shown ? 'ng' : a.tries > 1 ? 'mid' : 'ok') : i === cur ? 'cur' : 'wait'}">
          <div class="wb-aq"><b>${esc(a.label)}</b>${a.unit ? `<span class="muted small">［${esc(unitLabel(a.unit))}］</span>` : ''}</div>
          ${a.done ? `<div class="wb-tex">\\[${attr(a.step.tex)}\\]</div>${a.step.note ? `<p class="muted small qhtml">${attr(a.step.note)}</p>` : ''}<p class="small wb-amark">${a.shown ? '× 答えを見た' : a.tries > 1 ? `△ ${a.tries}回目で正解` : '○ 1回で正解'}</p>`
            : i === cur ? `<div class="wb-qty"><input id="wbans" inputmode="decimal" autocomplete="off" placeholder="数値（例：0.25、1.2×10^-3）"><button class="btn primary small" id="wbcheck">確かめる</button></div>
              <p class="wb-hint small" id="wbhint"></p>${a.tries >= 1 ? '<button class="btn ghost small" id="wbshow">答えと計算を見る</button>' : ''}` : ''}
        </li>`).join('')}</ol>
        <div id="wbpend"></div>`;
      ctx.math(host);
      $$('.wb-plv [data-lv]', host).forEach(b => b.addEventListener('click', () => { lv = +b.dataset.lv; S.lv = lv; start(); }));
      const inp = $('#wbans', host);
      if (inp) {
        inp.focus({ preventScroll: true });
        const check = () => {
          const a = asks[cur];
          const res = checkAnswer(inp.value, a);
          if (res.error) { $('#wbhint', host).textContent = res.error; return; }
          a.tries++;
          if (res.ok) { a.done = true; ctx.play && ctx.play('correct'); next(); return; }
          ctx.play && ctx.play('wrong');
          draw();
          $('#wbhint', host).textContent = `ちがいます。${res.hint || 'どの値を使ったか、計算の順番を確かめよう。'}`;
          $('#wbans', host).value = inp.value;
        };
        $('#wbcheck', host).addEventListener('click', check);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
        $('#wbshow', host)?.addEventListener('click', () => { const a = asks[cur]; a.done = true; a.shown = true; next(); });
      }
    };
    const next = () => {
      cur = asks.findIndex(a => !a.done);
      if (cur >= 0) { draw(); return; }
      draw();
      const shown = asks.some(a => a.shown), retry = asks.some(a => a.tries > 1);
      const grade = shown ? 1 : retry ? 2 : (Date.now() - t0 < asks.length * 40000 ? 4 : 3);
      const r2 = recordPractice(state, tool.id, grade); ctx.save();
      const firstNg = asks.find(a => a.shown || a.tries > 1);
      $('#wbpend', host).innerHTML = `<div class="panel wb-pdone">
        <b>${grade >= 3 ? 'すべて 1 回で正解しました。' : grade === 2 ? '最後まで解けました。' : '答えを見た段階がありました。'}</b>
        ${firstNg ? `<p style="margin:6px 0 0">つまずいた段階：<b>${esc(firstNg.label)}</b>。下の「典型的な計算ミス」と、計算モードの手順で確かめよう。</p>` : ''}
        <p class="muted small" style="margin:6px 0 0">このツールの練習 ${r2.n}回（1回で正解 ${r2.ok}回）。${grade <= 2 ? '近いうちに復習に出します。' : '間をあけて復習に出します。'}</p>
        <div class="btn-row"><button class="btn primary" id="wbagain">次の問題</button><button class="btn" id="wbtocalc">この条件を計算モードで変えてみる</button></div></div>`;
      $('#wbagain', host).addEventListener('click', start);
      $('#wbtocalc', host).addEventListener('click', () => { memo[tool.id] = { ...g.vals }; location.hash = `#calc=${S.theme.id}/${tool.id}`; });
    };
    draw();
  };
  start();
}
