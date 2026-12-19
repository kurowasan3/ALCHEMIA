// 解説の図の部品（component）。spec（explain.json の figures[].spec）と表示幅 W から HTML を作る
//   titration           滴定曲線（酸塩基平衡の厳密な解。js/viz/models.js）
//   energy-distribution 分子の運動エネルギーの分布（マクスウェル・ボルツマン分布。js/viz/models.js）
// グラフは js/calc/chart.js の plot で描く（描画エンジンは 1 つだけ）
// 戻り値 { html, meta }。meta はテスト用（描いた点と座標変換。グラフと計算が一致するかを確かめる）
export const FILE_VERSION = '0.8.1';
import * as M from './models.js';
import { plot } from '../calc/chart.js';
import { KW25, ACID_KA, SI, SOURCES } from '../calc/refdata.js';
import { esc, richHTML } from './svg.js';

export const COMPONENT_NAMES = ['titration', 'energy-distribution'];
// 部品が使う計算モデル（js/viz/models.js の MODEL_INFO のキー）。計算をしない模式図は null
export const COMPONENT_MODELS = { titration: 'titration', 'energy-distribution': 'maxwell-boltzmann' };
// 部品ごとの spec の項目（検査と、共有の図の overridable が読む。ここにない項目は書けない）
export const COMPONENT_SPEC_KEYS = {
  titration: ['analyte', 'titrant', 'Vmax', 'compare', 'table', 'approx', 'ph7'],
  'energy-distribution': ['T', 'assumedT', 'Emax', 'Ea', 'EmaxFrac'],
};

const fix = (v, d) => (Object.is(Math.round(v * 10 ** d) / 10 ** d, -0) ? 0 : v).toFixed(d);
// 有効数字 n 桁で。小さい数は a×10^{b}
function sig(v, n = 2) {
  if (v === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(v)));
  if (e >= -3 && e < 4) return v.toPrecision(n);
  return `${(v / 10 ** e).toFixed(n - 1)}×10^{${e}}`;
}
const srcName = (k) => (SOURCES[k] ? String(SOURCES[k]).replace(/（.*$/, '') : k);   // 出典の書名・節まで

// 段の書き方：{strong:true} か {Ka, src}（Ka を省くと src の表 ACID_KA[key] から）
function stepsOf(list) {
  return list.map((s) => {
    if (s.strong) return { strong: true };
    if (s.key) { const r = ACID_KA[s.key]; if (!r) throw new Error(`酸の電離定数 ${s.key} が refdata にありません`); return { Ka: r.Ka, src: r.source }; }
    return { Ka: s.Ka, src: s.src };
  });
}

// ---------------------------------------------------------------- 滴定曲線
// spec = { analyte: { name, C, V, steps }, titrant: { name, C }, Vmax, compare?: [{ name, steps }], table?: [Vb…], approx?: true }
function titration(spec, W) {
  const Kw = KW25.value;
  const base = { C: spec.titrant.C };
  const models = [{ name: spec.analyte.label || spec.analyte.name, steps: stepsOf(spec.analyte.steps) }, ...(spec.compare || []).map((c) => ({ name: c.label, steps: stepsOf(c.steps) }))];
  const acids = models.map((m) => ({ C: spec.analyte.C, V: spec.analyte.V, steps: m.steps }));
  const Vmax = spec.Vmax;
  const series = models.map((m, i) => ({ name: m.name, label: m.short || null, pts: M.titrationCurve(acids[i], base, { Vmax }).map((p) => [p[0], p[1]]) }));
  models.forEach((m, i) => { series[i].label = (spec.compare && i > 0 ? spec.compare[i - 1].short : spec.analyte.short) || null; });
  const veq = M.equivalenceVolumes(acids[0], base);
  const marks = [], bands = [], vlines = [];
  // 中和点（最後の段）と、途中の段の中和点
  vlines.push({ x: veq.at(-1), label: `中和点 ${fix(veq.at(-1), 2)} mL` });   // 途中の段の中和点は表に（強い段どうしでは曲線に目立った変化がない）
  acids.forEach((a, i) => {
    const e = M.titrationPoint(a, base, veq.at(-1), Kw);
    marks.push({ x: veq.at(-1), y: e.pH, series: i, label: '' });   // 中和点の pH は表と注に（近い値の文字は重なる）
    for (const hp of M.halfPoints(a, base)) {
      const p = M.titrationPoint(a, base, hp.Vb, Kw);
      marks.push({ x: hp.Vb, y: p.pH, series: i, label: `半中和点 pH ${fix(p.pH, 2)}`, half: { name: models[i].name, Vb: hp.Vb, pH: p.pH, pKa: hp.pKa } });
    }
  });
  // 弱酸の段の緩衝領域（共役な酸・塩基の比が 1/10〜10）。強い段があるときは「共存域」と呼ぶ
  let bandNote = '';
  acids.forEach((a, i) => {
    for (const r of M.bufferRegions(a, base, Kw, { Vmax })) {
      if (bands.length || !(r.V1 > r.V0)) continue;   // 帯は 1 本だけ（重ねると読めない）。幅 0（はじめの比がちょうど 10）は描かない
      const range = `${fix(r.V0, 2)}〜${fix(r.V1, 2)} mL${r.fromStart ? '、滴定のはじめから' : ''}${r.toEnd ? '、グラフの右端より先も続く' : ''}`;
      const strongBefore = a.steps.some((s) => s.strong);
      const name = strongBefore ? '共存域' : '緩衝領域';
      bands.push({ x0: r.V0, x1: r.V1, label: name });
      bandNote = strongBefore
        ? `斜線は「${richHTML(models[i].name)}」の第 ${r.step} 段の酸とその共役塩基が 1:10〜10:1 で共存する範囲（${range}）。同じ溶液に強い酸が残っているので、pH の変化をおさえる働き（緩衝作用）はここでは目立たない。`
        : `斜線は緩衝領域（弱酸とその共役塩基の比が 1:10〜10:1、${range}）。この範囲では塩基を加えても pH が変わりにくい。`;
    }
  });
  const hlines = spec.ph7 === false ? [] : [{ y: 7, label: 'pH 7' }];
  // 数値の表：厳密な解（と、高校の近似の手順が使える酸ならその値）
  const at = spec.table || [0, veq.at(-1) / 2, veq.at(-1) * 0.98, veq.at(-1), veq.at(-1) * 1.02, Vmax];
  const approxOK = M.approxPH(acids[0], base, 0, Kw) !== null;
  const head = ['NaOH [mL]', ...models.map((m, i) => `pH：${m.name}`), ...(approxOK && spec.approx !== false ? ['近似の手順'] : [])];
  const rows = at.map((v) => [fix(v, 3).replace(/\.?0+$/, '') || '0', ...acids.map((a) => fix(M.titrationPoint(a, base, v, Kw).pH, 3)), ...(approxOK && spec.approx !== false ? [fix(M.approxPH(acids[0], base, v, Kw), 3)] : [])]);
  const aria = `${spec.analyte.name} ${spec.analyte.C} mol/L、${spec.analyte.V} mL を ${spec.titrant.name} ${spec.titrant.C} mol/L で滴定したときの pH。中和点 ${fix(veq.at(-1), 2)} mL。` +
    models.map((m, i) => `${m.name}：はじめ pH ${fix(series[i].pts[0][1], 2)}、中和点 pH ${fix(M.titrationPoint(acids[i], base, veq.at(-1), Kw).pH, 2)}`).join('。');
  const p = plot({ W, x: { label: `${spec.titrant.name} 水溶液の体積`, unit: 'mL', min: 0, max: Vmax }, y: { label: 'pH', min: 0, max: 14 }, series, vlines, hlines, bands, marks, aria, table: { head, rows } });
  const used = new Set(models.flatMap((m) => m.steps.filter((s) => s.src).map((s) => s.src)));
  used.add(KW25.source);
  const eqText = `中和点（${fix(veq.at(-1), 2)} mL）の pH：${models.map((m, i) => `${m.name} ${fix(M.titrationPoint(acids[i], base, veq.at(-1), Kw).pH, 2)}`).join('、')}。`;
  const halfText = marks.filter((m) => m.half).map((m) => `半中和点（${fix(m.half.Vb, 3).replace(/0+$/, '')} mL）の pH ${fix(m.half.pH, 2)}、pK_a ${fix(m.half.pKa, 2)}${Math.abs(m.half.pH - m.half.pKa) > 0.05 ? '（[H⁺] が酸の濃度にくらべて小さくないので、pH = pK_a の近似は成り立たない）' : ''}。`).join('');
  const note = `<p class="viz-note">${richHTML(eqText + halfText)} ${bandNote ? `${bandNote} ` : ''}計算：電荷収支・物質収支・酸解離平衡・水の電離（K_w = 1.0×10^{−14}、25 ℃）を、滴下による体積の変化も入れて厳密に解いた（活量係数は 1、温度は一定とした）。電離定数の出典：${[...used].map((k) => esc(srcName(k))).join('、')}。</p>`;
  return { html: `${p.html}${richNote(note)}`, meta: { kind: 'titration', series, veq, marks, bands, panels: [p], acids, base, Kw } };
}
const richNote = (h) => h.replace(/K_w/g, 'K<sub>w</sub>').replace(/10\^\{([−-]?\d+)\}/g, '10<sup>$1</sup>');

// ---------------------------------------------------------------- 分子の運動エネルギーの分布
// spec = { T: [T1, T2], assumedT: true, Emax: 20, Ea: [{ E: 120, label }], EmaxFrac: 200 }。エネルギーは 1 mol あたり（kJ/mol）
function energyDistribution(spec, W) {
  const R = SI.k * SI.NA / 1000;   // kJ/(mol·K)
  const Ts = spec.T, RT = Ts.map((T) => R * T);
  const names = Ts.map((T, i) => `T_${i + 1} = ${T} K${spec.assumedT ? '（仮定）' : ''}`);
  // (a) 分布 f(E)：1 mol あたりのエネルギー E [kJ/mol] で、∫f dE = 1
  const Emax = spec.Emax || Math.ceil(RT.at(-1) * 6);
  const sA = RT.map((rt, i) => ({ name: names[i], label: `T_${i + 1}`, pts: M.mbCurve(rt, Emax, 241) }));
  const marksA = [];
  RT.forEach((rt, i) => {
    marksA.push({ x: rt * M.MB.mostProbable, y: M.mbPdf(rt * M.MB.mostProbable, rt), series: i, label: i === 0 ? '最確 ½RT' : '' });
    marksA.push({ x: rt * M.MB.mean, y: M.mbPdf(rt * M.MB.mean, rt), series: i, label: i === 0 ? '平均 3/2 RT' : '' });
  });
  const ariaA = `分子の運動エネルギーの分布。${Ts.map((T, i) => `${T} K：山は ${fix(RT[i] / 2, 2)} kJ/mol、平均 ${fix(1.5 * RT[i], 2)} kJ/mol`).join('。')}。温度が高いほど山は低く、右に広がる。曲線の下の面積はどちらも 1。`;
  const pa = plot({ W, x: { label: '運動エネルギー E', unit: 'kJ/mol', min: 0, max: Emax }, y: { label: '確率密度 f(E)', unit: '(kJ/mol)^{−1}', min: 0, max: M.mbPeakHeight(Math.min(...RT)) * 1.3 }, series: sA, marks: marksA, aria: ariaA, title: '(a) 分布（曲線の下の面積 = 1）' });
  // (b) E 以上の分子の割合（対数の軸）
  const Ef = spec.EmaxFrac || 200;
  const sB = RT.map((rt, i) => ({ name: names[i], label: `T_${i + 1}`, pts: Array.from({ length: 201 }, (_, k) => { const E = Ef * k / 200; return [E, M.mbFractionAbove(E, rt)]; }) }));
  const marksB = [];
  for (const a of spec.Ea || []) RT.forEach((rt, i) => marksB.push({ x: a.E, y: M.mbFractionAbove(a.E, rt), series: i, label: i === RT.length - 1 ? '' : '' }));
  const lo = Math.min(...sB.map((s) => s.pts.at(-1)[1]));
  const ariaB = `運動エネルギーが E 以上の分子の割合（縦軸は対数）。${(spec.Ea || []).map((a) => `${a.E} kJ/mol 以上：${Ts.map((T, i) => `${T} K で ${sig(M.mbFractionAbove(a.E, RT[i]))}`).join('、')}`).join('。')}。`.replace(/\^\{(-?\d+)\}/g, '^$1');
  const pb = plot({ W, x: { label: '運動エネルギー E', unit: 'kJ/mol', min: 0, max: Ef }, y: { label: 'E 以上の割合', scale: 'log', min: lo, max: 1 }, series: sB, vlines: (spec.Ea || []).map((a) => ({ x: a.E, label: a.label })), marks: marksB, aria: ariaB, title: '(b) エネルギーが E 以上の分子の割合' });
  // 表
  const head = ['', ...Ts.map((T, i) => `T_${i + 1} = ${T} K`)];
  const rows = [
    ['RT [kJ/mol]', ...RT.map((r) => fix(r, 3))],
    ['最確（山）½RT', ...RT.map((r) => fix(r / 2, 3))],
    ['平均 3/2 RT（= ½m·v_{rms}^2）', ...RT.map((r) => fix(1.5 * r, 3))],
    ['最確の速さの ½m·v_p^2 = RT', ...RT.map((r) => fix(r, 3))],
    ...(spec.Ea || []).map((a) => [`${a.E} kJ/mol 以上の割合`, ...RT.map((r) => sig(M.mbFractionAbove(a.E, r)))]),
  ];
  if ((spec.Ea || []).length >= 2) {
    const [a1, a2] = spec.Ea;
    rows.push([`割合の比（${a1.E} / ${a2.E}）`, ...RT.map((r) => sig(M.mbFractionAbove(a1.E, r) / M.mbFractionAbove(a2.E, r)))]);
  }
  const tbl = `<details class="vtable"><summary>数値で見る</summary><table><thead><tr>${head.map((h) => `<th>${richHTML(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${richHTML(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
  const note = `<p class="viz-note">${spec.assumedT ? `問題には温度が書かれていないので、例として ${Ts.join(' K と ')} K で描いた（仮定の値）。` : ''}分布は理想気体のマクスウェル・ボルツマン分布 f(E) = 2√(E/π)·(RT)<sup>−3/2</sup>·e<sup>−E/RT</sup>（気体定数 R = k·N<sub>A</sub>、${esc(srcName(SI.source))}）。横軸は 1 mol あたりのエネルギー E [kJ/mol] で、(a) の縦軸 f(E) はその確率密度：f(E)·ΔE が E〜E + ΔE の分子の割合なので、単位は (kJ/mol)<sup>−1</sup>（= mol/kJ）。1 分子あたりのエネルギー ε [J]（kT を使う）で描くと縦軸は J<sup>−1</sup> になり、ε = 1000E/N<sub>A</sub>、f<sub>1</sub>(ε) = f(E)·N<sub>A</sub>/1000。(b) の縦の線の位置は、横軸のほかの値と同じ尺度。</p>`;
  return { html: `<div class="viz-pair">${pa.html}${pb.html}</div>${tbl}${note}`, meta: { kind: 'energy-distribution', RT, panels: [pa, pb], series: [sA, sB] } };
}

const COMPONENTS = { titration, 'energy-distribution': energyDistribution };

export function renderComponent(name, spec, W = 560) {
  const f = COMPONENTS[name];
  if (!f) throw new Error(`図の部品 ${name} はありません`);
  const w = Math.round(Math.max(300, Math.min(560, W)));
  return f(spec, w);
}
