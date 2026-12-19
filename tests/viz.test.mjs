// 図の計算モデルと図の部品の検証：node tests/viz.test.mjs
//   「描けた」ことは合格条件にしない。数値が正しいこと・図が数値どおりであることを確かめる。
//   1 独立実装（tools/verify_viz_models.py、別のアルゴリズムの Python）との照合
//   2 理論値（教科書 OpenStax『Chemistry 2e』14.7 の値、分布の解析的な値）
//   3 極限条件  4 次元解析  5 数値安定性  6 規格化  7 物質収支・電荷収支
//   8 グラフと計算結果の一致（描いた SVG の座標・数値の表を逆に読んで、モデルの値と比べる）
//   9 色のコントラスト（ライト・ダーク）・凡例と線種の対応
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const M = await import('../js/viz/models.js');
const REF = await import('../js/calc/refdata.js');
const G = JSON.parse(fs.readFileSync(path.join(root, 'tests/golden/viz-models.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; if (process.env.VIZ_VERBOSE) console.log('OK', m); } else { fail++; console.log('FAIL', m); } };   // VIZ_VERBOSE=1 で合格した項目も表示
const close = (a, b, tol) => Number.isFinite(a) && Math.abs(a - b) <= tol;
const rel = (a, b, r) => Number.isFinite(a) && Math.abs(a - b) <= r * Math.abs(b);
const Kw = REF.KW25.value, Kw0 = 1.0e-14;

// ---------------------------------------------------------------- 1. 独立実装との照合
{
  let worst = 0, n = 0;
  for (const c of G.cases) {
    const p = M.titrationPoint(c.acid, c.base, c.Vb, c.Kw).pH;
    worst = Math.max(worst, Math.abs(p - c.pH)); n++;
    if (Math.abs(p - c.pH) > 1e-9) ok(false, `独立実装と違う：${c.why} Vb=${c.Vb} JS ${p} Python ${c.pH}`);
  }
  ok(n === G.cases.length && n >= 120 && worst <= 1e-9, `滴定：${n} 件とも独立実装（多項式の根、50 桁）と pH の差 1e-9 以内（最大 ${worst.toExponential(2)}）`);
  let qworst = 0;
  for (const [x, q] of G.mb.Q) qworst = Math.max(qworst, Math.abs(M.gammaQ(1.5, x) - q) / q);
  ok(qworst < 1e-11, `分布：E_a 以上の割合 Q(3/2, x) が ${G.mb.Q.length} 点で独立実装（mpmath）と相対 1e-11 以内（最大 ${qworst.toExponential(2)}。x は 0.01〜200、10⁻⁸⁷ まで）`);
  ok(rel(REF.SI.k * REF.SI.NA, G.mb.R, 1e-15), 'R = k·N_A（SI の定義値）が独立実装と一致');
  // 緩衝領域の端：JS は比の二分法、独立実装は「比 = K/h」から h を決めて電荷収支を Vb について解いた式
  let bw = 0, bn = 0, bbad = [];
  for (const b of G.buffers) {
    const js = M.bufferRegions(b.acid, b.base, Kw0, { Vmax: b.Vmax });
    if (js.length !== b.regions.length) { bbad.push(`${b.why}：${js.length} つ／${b.regions.length} つ`); continue; }
    js.forEach((r, k) => { const e = b.regions[k]; bn++; bw = Math.max(bw, Math.abs(r.V0 - e.V0), Math.abs(r.V1 - e.V1));
      if (r.step !== e.step || r.fromStart !== e.fromStart || r.toEnd !== e.toEnd) bbad.push(`${b.why} 段 ${e.step}`); });
  }
  ok(bbad.length === 0 && bw < 1e-9 && bn >= 10, `緩衝領域：${G.buffers.length} 通り・${bn} 段の端・はじめから・範囲の終わりが独立実装と一致（体積の差 最大 ${bw.toExponential(1)} mL）${bbad.join('、')}`);
}

// ---------------------------------------------------------------- 2. 理論値（教科書）
{
  // OpenStax『Chemistry 2e』14.7 表 14.2（0.100 mol/L・25.00 mL を 0.100 mol/L NaOH で）。教科書は近似の手順で計算している
  const T142 = [[0, 1.00, 2.87], [5, 1.18, 4.14], [10, 1.37, 4.57], [15, 1.60, 4.92], [20, 1.95, 5.35], [22, 2.20, 5.61], [24, 2.69, 6.13], [24.5, 3.00, 6.44], [24.9, 3.70, 7.14],
    [25, 7.00, 8.72], [25.1, 10.30, 10.30], [25.5, 11.00, 11.00], [26, 11.29, 11.29], [28, 11.75, 11.75], [30, 11.96, 11.96], [35, 12.22, 12.22], [40, 12.36, 12.36], [45, 12.46, 12.46], [50, 12.52, 12.52]];
  const HCl = { C: 0.100, V: 25.00, steps: [{ strong: true }] }, AcOH = { C: 0.100, V: 25.00, steps: [{ Ka: REF.ACID_KA.CH3COOH.Ka }] }, NaOH = { C: 0.100 };
  let approxOK = 0, exactWorst = 0, diffs = [], rounding = [];
  for (const [v, ph1, ph2] of T142) {
    const a1 = M.approxPH(HCl, NaOH, v), a2 = M.approxPH(AcOH, NaOH, v);
    if (close(a1, ph1, 0.0065) && close(a2, ph2, 0.0065)) approxOK++; else ok(false, `近似の手順が教科書と合わない ${v} mL：${a1}/${ph1} ${a2}/${ph2}`);
    for (const [x, y, w] of [[a1, ph1, 'HCl'], [a2, ph2, '酢酸']]) if (Math.abs(x - y) > 0.005) rounding.push(`${w} ${v} mL：${x.toFixed(4)} → 表 ${y.toFixed(2)}`);
    const e1 = M.titrationPoint(HCl, NaOH, v, Kw).pH, e2 = M.titrationPoint(AcOH, NaOH, v, Kw).pH;
    exactWorst = Math.max(exactWorst, Math.abs(e1 - ph1), Math.abs(e2 - ph2));
    if (Math.abs(e2 - a2) > 0.001) diffs.push(`${v} mL：厳密 ${e2.toFixed(3)}・近似 ${a2.toFixed(3)}`);
  }
  ok(approxOK === T142.length, `高校の近似の手順は、教科書の表 14.2 の ${T142.length} 点 × 2 を 0.0065 以内で再現する（0.005 をこえるのは、教科書が途中の値を丸めた点：${rounding.join('、')}）`);
  ok(exactWorst <= 0.0101, `厳密な解も表 14.2 と 0.01 以内（最大 ${exactWorst.toFixed(4)}。差は教科書の近似による：${diffs.join('、')}）`);
  // 例題 14.22 の中間の値：半中和点 4.74、中和点 8.72、37.50 mL で 12.30
  ok(close(M.titrationPoint(AcOH, NaOH, 12.5, Kw).pH, 4.74, 0.006) && close(M.titrationPoint(AcOH, NaOH, 25, Kw).pH, 8.72, 0.006) && close(M.titrationPoint(AcOH, NaOH, 37.5, Kw).pH, 12.30, 0.006), '例題 14.22：半中和点 4.74、中和点 8.72、37.50 mL で 12.30');
  // 半中和点では pH ≈ pKa（[H⁺] が濃度より十分小さいとき）
  const hp = M.halfPoints(AcOH, NaOH)[0];
  ok(close(hp.Vb, 12.5, 1e-12) && close(M.titrationPoint(AcOH, NaOH, hp.Vb, Kw).pH, hp.pKa, 0.001), `酢酸の半中和点 ${hp.Vb} mL で pH = pKa（${hp.pKa.toFixed(4)}）と 0.001 以内`);
  // 緩衝領域：比 1/10〜10。近似では Vb = 25/11〜250/11 mL
  const br = M.bufferRegions(AcOH, NaOH, Kw, { Vmax: 50 })[0];
  ok(br && close(br.V0, 25 / 11, 0.06) && close(br.V1, 250 / 11, 0.06) && !br.fromStart, `酢酸の緩衝領域 ${br && br.V0.toFixed(3)}〜${br && br.V1.toFixed(3)} mL（近似 2.273〜22.727）`);
  // 中和点の体積は電離の強弱によらない
  const H2SO4 = { C: 0.10, V: 10.0, steps: [{ strong: true }, { strong: true }] }, H2SO4w = { C: 0.10, V: 10.0, steps: [{ strong: true }, { Ka: REF.ACID_KA['HSO4-'].Ka }] }, B = { C: 0.16 };
  ok(M.equivalenceVolumes(H2SO4, B).join() === '6.25,12.5' && M.equivalenceVolumes(H2SO4w, B).join() === '6.25,12.5', 'THE-ACB-003：中和点 12.5 mL（第 1 段 6.25 mL）。第 2 段が弱酸でも同じ（中和点は量的関係で決まる）');
  ok(close(M.titrationPoint(H2SO4, B, 12.5, Kw).pH, 7.0, 1e-9), '強酸 × 強塩基の中和点は pH 7.00（25 ℃）');
  // 硫酸の第 2 段の半中和点では、近似（pH = pKa₂ = 1.92）が成り立たない（[H⁺] が濃度と同じくらい）
  const hp2 = M.halfPoints(H2SO4w, B)[0], e = M.titrationPoint(H2SO4w, B, hp2.Vb, Kw).pH;
  ok(close(hp2.Vb, 9.375, 1e-12) && e - hp2.pKa > 0.2, `硫酸の第 2 段の半中和点 9.375 mL：厳密 ${e.toFixed(3)}、近似 pKa₂ = ${hp2.pKa.toFixed(3)}（近似が成り立たない例）`);
  // 分布の解析的な値
  ok(close(G.mb.norm, 1, 1e-14) && close(G.mb.mean, M.MB.mean, 1e-14) && close(G.mb.peak, M.MB.mostProbable, 1e-14), '分布：規格化 1、平均 3kT/2、最確 kT/2（独立実装の数値積分・微分）');
  ok(close(M.mbPeakHeight(1), Math.sqrt(2 / Math.PI) * Math.exp(-0.5), 1e-15) && close(G.mb.peakHeightReduced, M.mbPeakHeight(1), 1e-12), '分布の山の高さ √(2/π)·e^(−1/2)/kT');
  ok(close(M.gammaQ(1.5, 1.5), 0.391625176271, 1e-11), 'Q(3/2, 3/2) = 0.3916（平均エネルギー以上の分子の割合）');
  ok(M.MB.rmsSpeedKE === M.MB.mean && M.MB.mostProbableSpeedKE === 1 && close(M.MB.meanSpeedKE, 4 / Math.PI, 1e-15), '½m·v_rms² = 3kT/2 = 平均、½m·v_p² = kT（山の kT/2 と違う）、½m⟨v⟩² = 4kT/π');
}

// ---------------------------------------------------------------- 3. 極限条件
{
  const S = [{ strong: true }];
  ok(close(M.solveH({ CA: 0.01, CB: 0, steps: S, Kw }).pH, 2, 1e-6), '強酸 0.01 mol/L は pH 2');
  ok(close(M.solveH({ CA: 1e-10, CB: 0, steps: S, Kw }).pH, 7, 1e-3), '強酸がきわめて薄いと pH → 7（7 をこえない）');
  ok(M.solveH({ CA: 1e-8, CB: 0, steps: S, Kw }).pH < 7 && close(M.solveH({ CA: 1e-8, CB: 0, steps: S, Kw }).pH, 6.978, 0.001), '強酸 10⁻⁸ mol/L は pH 6.98（8 ではない。水の電離）');
  ok(close(M.solveH({ CA: 0, CB: 0, steps: S, Kw }).pH, 7, 1e-12), '純水は pH 7');
  ok(close(M.solveH({ CA: 0.1, CB: 0, steps: [{ Ka: 1e6 }], Kw }).pH, M.solveH({ CA: 0.1, CB: 0, steps: S, Kw }).pH, 1e-5), 'Ka → ∞ の弱酸は強酸に一致');
  ok(M.solveH({ CA: 0.1, CB: 0, steps: [{ Ka: 1e-14 }], Kw }).pH > 6.6, 'Ka → 0 の弱酸はほとんど電離しない（pH は 7 に近づく）');
  const big = M.titrationPoint({ C: 0.1, V: 10, steps: S }, { C: 0.1 }, 1e6, Kw).pH;
  ok(close(big, -Math.log10(Kw) + Math.log10(0.1), 1e-4), `塩基を大量に加えると pH → pKw + log Cb = 13（${big.toFixed(5)}）`);
}

// ---------------------------------------------------------------- 4. 次元解析
{
  const acid = { C: 0.05, V: 20, steps: [{ strong: true }, { Ka: 1.2e-2 }] }, base = { C: 0.08 };
  const p = M.titrationPoint(acid, base, 17, Kw).pH;
  const q = M.titrationPoint({ ...acid, V: 20 * 1000 }, base, 17 * 1000, Kw).pH;   // 体積の単位を変える（mL → μL と同じ）
  ok(close(p, q, 1e-10), '体積は比としてだけ入る（両方の体積を 1000 倍しても pH は同じ）');
  ok([0.5, 3, 7].every(E => close(M.mbPdf(E * 1e3, 2.5e3) * 1e3, M.mbPdf(E, 2.5), 1e-15)), '分布：f(E)·kT は無次元（エネルギーの単位を J と kJ で変えても同じ）');
  // 縦軸の単位：1 mol あたり（横軸 kJ/mol、RT）の密度 [(kJ/mol)⁻¹] と、1 分子あたり（横軸 J、kT）の密度 [J⁻¹] は f_mol(E) = f_1(ε)·dε/dE、ε = 1000E/N_A
  {
    const T = 350, RT = REF.SI.k * REF.SI.NA * T / 1000, kT = REF.SI.k * T, NA = REF.SI.NA;
    const worst = Math.max(...[0.3, 1, 2.9, 7, 15].map(E => Math.abs(M.mbPdf(E, RT) - M.mbPdf(1000 * E / NA, kT) * 1000 / NA) / M.mbPdf(E, RT)));
    // 1 分子あたりの密度を J で積分しても 1（u² の置換の台形公式）
    let s1 = 0; const N = 20000, U = 12;
    for (let i = 0; i <= N; i++) { const u = U * i / N, w = (i === 0 || i === N) ? 0.5 : 1, eps = u * u * kT; s1 += w * M.mbPdf(eps, kT) * 2 * u * kT; }
    s1 *= U / N;
    ok(worst < 1e-12 && Math.abs(s1 - 1) < 1e-9, `縦軸の単位：1 mol あたりの密度 [(kJ/mol)⁻¹] = 1 分子あたりの密度 [J⁻¹] × 1000/N_A（相対差 ${worst.toExponential(1)}）。1 分子あたりで J について積分しても ${s1.toFixed(12)}`);
  }
  ok(close(M.mbFractionAbove(180e3, REF.SI.k * REF.SI.NA * 300), M.mbFractionAbove(180e3 / REF.SI.NA, REF.SI.k * 300), 1e-12 * 4.4e-31), 'E_a/RT（1 mol あたり）と E_a/kT（1 分子あたり）は同じ割合を与える');
}

// ---------------------------------------------------------------- 5. 数値安定性
{
  let bad = 0, worst = 0;
  const S = [[{ strong: true }], [{ Ka: 1e2 }], [{ Ka: 1e-13 }], [{ strong: true }, { Ka: 1e-2 }], [{ Ka: 7.5e-3 }, { Ka: 6.2e-8 }, { Ka: 4.2e-13 }]];
  const NUM = M.MODEL_INFO.titration.numeric;
  ok(NUM.CA[1] === 10 && NUM.CB[1] === 30 && NUM.Ka[0] === 1e-13 && NUM.Ka[1] === 1e2, 'モデルの仕様の数値計算の範囲が、このテストで確かめる範囲と同じ');
  for (const steps of S) for (const CA of [0, 1e-12, 1e-7, 1e-3, 1, NUM.CA[1]]) for (const CB of [0, 1e-12, 1e-6, 0.5, NUM.CB[1]]) {
    try { const r = M.solveH({ CA, CB, steps, Kw }); if (!Number.isFinite(r.pH)) bad++; const p = M.titrationPoint({ C: CA || 1e-12, V: 1, steps }, { C: CB || 1e-12 }, 1, Kw); worst = Math.max(worst, p.chargeResidual); }
    catch (e) { if (!/10⁻¹⁶〜10²/.test(e.message)) bad++; }
  }
  ok(bad === 0 && worst < 1e-9, `極端な濃度（0〜10 mol/L）・電離定数（10⁻¹³〜10²）でも NaN にならず、電荷収支の残差 ${worst.toExponential(1)}`);
  ok(M.gammaQ(1.5, 1e-12) <= 1 && M.gammaQ(1.5, 1e-12) > 0.999999 && M.gammaQ(1.5, 700) > 0 && M.gammaQ(1.5, 800) === 0, '不完全ガンマ関数：x → 0 で 1、大きな x でも負や NaN にならない');
  let threw = 0;
  for (const st of [[], [{ Ka: 1e-3 }, { strong: true }], [{ Ka: -1 }]]) try { M.checkSteps(st); } catch { threw++; }
  ok(threw === 3, '段の書き方の誤り（空・弱酸のあとの強酸・負の Ka）は止める');
  // 1 価の酸の曲線は単調に増える
  const c = M.titrationCurve({ C: 0.1, V: 25, steps: [{ Ka: 1.8e-5 }] }, { C: 0.1 }, { Vmax: 50 });
  ok(c.every((p, i) => i === 0 || p[1] >= c[i - 1][1] - 1e-12), '1 価の酸の滴定曲線は単調に増える');
  ok(c.every((p, i) => i === 0 || Math.abs(p[1] - c[i - 1][1]) <= 0.2 + 1e-9 || p[0] - c[i - 1][0] <= 50 * 1e-6 * 2), '曲線の隣り合う点の pH の差は 0.2 以下（中和点の跳びも細かく分ける）');
}

// ---------------------------------------------------------------- 5'. モデルの仕様（数値計算の範囲と、化学として妥当な範囲を分ける）
{
  const R2 = await import('../js/viz/render.js');
  const need = ['quantity', 'assumptions', 'numeric', 'highSchool', 'physical', 'sources'];
  for (const c of R2.COMPONENT_NAMES) {
    const k = R2.COMPONENT_MODELS[c], info = k && M.MODEL_INFO[k];
    ok(k === null || (info && need.every(f => f in info) && info.assumptions.length >= 3 && ['sourced', 'unsourced'].includes(info.physical.basis) && info.sources.every(s => s in REF.SOURCES)),
      `部品 ${c}：モデル ${k} の仕様（何を表すか・前提・数値計算の範囲・高校の近似の条件・物理として妥当な範囲とその根拠の有無・出典）がある`);
  }
  ok(M.gammaQ(1.5, M.MODEL_INFO['maxwell-boltzmann'].numeric.x[1]) > 0, '分布の数値計算の範囲の上端 x = 700 で E 以上の割合が正');
}

// ---------------------------------------------------------------- 6. 規格化（JS 側の数値積分）
{
  // x = u² と置きかえて、端点の √x を滑らかにしてから台形公式
  const N = 20000, U = 12; let s = 0, m = 0;
  for (let i = 0; i <= N; i++) { const u = U * i / N, w = (i === 0 || i === N) ? 0.5 : 1, x = u * u, gx = M.mbPdfReduced(x) * 2 * u; s += w * gx; m += w * x * gx; }
  s *= U / N; m *= U / N;
  ok(close(s, 1, 1e-9) && close(m, 1.5, 1e-9), `分布の規格化 ∫f dE = ${s.toFixed(12)}、平均 ${m.toFixed(12)}（JS の数値積分）`);
  ok(close(M.mbFractionAbove(0, 1), 1, 1e-15), 'E_a = 0 なら全分子（割合 1）');
}

// ---------------------------------------------------------------- 7. 物質収支・電荷収支（曲線のすべての点）
{
  for (const [name, acid, base, Vmax] of [['硫酸（高校）', { C: 0.10, V: 10.0, steps: [{ strong: true }, { strong: true }] }, { C: 0.16 }, 20], ['硫酸（Ka₂）', { C: 0.10, V: 10.0, steps: [{ strong: true }, { Ka: 1.2e-2 }] }, { C: 0.16 }, 20], ['リン酸', { C: 0.1, V: 10, steps: [{ Ka: 7.5e-3 }, { Ka: 6.2e-8 }, { Ka: 4.2e-13 }] }, { C: 0.1 }, 40]]) {
    const pts = M.titrationCurve(acid, base, { Vmax });
    let mw = 0, cw = 0, fw = 0;
    for (const [v] of pts) { const p = M.titrationPoint(acid, base, v, Kw); mw = Math.max(mw, p.massResidual); cw = Math.max(cw, p.chargeResidual); fw = Math.max(fw, Math.abs(p.fractions.reduce((a, b) => a + b, 0) - 1)); }
    ok(mw < 1e-12 && cw < 1e-9 && fw < 1e-12, `${name}：曲線の ${pts.length} 点すべてで物質収支（${mw.toExponential(1)}）・電荷収支（${cw.toExponential(1)}）・割合の和`);
  }
}

// ---------------------------------------------------------------- 8・9 は図の部品（render.js）ができてから
const R = await import('../js/viz/render.js').catch(() => null);
if (R) await (await import('./viz-render.part.mjs')).default({ ok, close, M, R, REF, root });
else ok(false, 'js/viz/render.js がない');

console.log(`viz.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
