// 緩衝領域の境界条件：node tests/viz-buffer.test.mjs
//   定義：共役な酸と塩基の濃度比 r = [A⁻]/[HA]（その段の 2 つの化学種）が 0.1 ≤ r ≤ 10 の範囲
//   はじめ（0 mL）の比 r₀ で 3 通りに分ける
//     r₀ < 0.1        … r が 0.1 になる体積から始まる（fromStart: false）
//     0.1 ≤ r₀ ≤ 10   … 0 mL から始まる（fromStart: true）
//     r₀ > 10         … その段の緩衝領域はない
//   境界の 0.1・10 は含む。計算の丸め（相対 1e-9）は境界の上とみなす
//   描く範囲の終わりまでに 10 に届かなければ、終わりで切って toEnd: true
import { fileURLToPath } from 'url';

const M = await import('../js/viz/models.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; if (process.env.VIZ_VERBOSE) console.log('OK', m); } else { fail++; console.log('FAIL', m); } };
const close = (a, b, tol) => Number.isFinite(a) && Math.abs(a - b) <= tol;
const Kw = 1.0e-14;

// ---------------------------------------------------------------- 1. 判定そのもの（比が V について単調に増える関数で）
{
  const has = typeof M.bufferInterval === 'function';
  ok(has, 'bufferInterval（比の関数から緩衝領域を決める）がある');
  if (has) {
    const lg = Math.log10;
    // r(V) = r₀·10^V。r = 0.1 になるのは V = log(0.1/r₀)、10 になるのは V = log(10/r₀)
    const cases = [
      // [r₀, 期待：null か { fromStart, V0, V1, toEnd }]
      [0.05, { fromStart: false, V0: lg(0.1 / 0.05), V1: lg(10 / 0.05) }],
      [0.1 * (1 - 1e-6), { fromStart: false, V0: lg(1 / (1 - 1e-6)), V1: lg(100 / (1 - 1e-6)) }],   // 0.1 の直前
      [0.1, { fromStart: true, V0: 0, V1: 2 }],                                                        // 0.1 ちょうど
      [0.1 * (1 + 1e-6), { fromStart: true, V0: 0, V1: lg(100 / (1 + 1e-6)) }],                        // 0.1 の直後
      [1, { fromStart: true, V0: 0, V1: 1 }],
      [10 * (1 - 1e-6), { fromStart: true, V0: 0, V1: lg(1 / (1 - 1e-6)) }],                          // 10 の直前
      [10, { fromStart: true, V0: 0, V1: 0 }],                                                         // 10 ちょうど（0 mL の 1 点だけ）
      [10 * (1 + 1e-6), null],                                                                         // 10 の直後
      [50, null],
      [0.1 * (1 - 1e-12), { fromStart: true, V0: 0, V1: 2 }],                                          // 丸めの幅（相対 1e-9）の中は境界の上
    ];
    for (const [r0, want] of cases) {
      const got = M.bufferInterval((V) => r0 * 10 ** V, 5);
      const tag = `r₀ = ${r0}`;
      if (want === null) { ok(got === null, `${tag}：緩衝領域はない（${JSON.stringify(got)}）`); continue; }
      ok(got && got.fromStart === want.fromStart && close(got.V0, want.V0, 1e-9) && close(got.V1, want.V1, 1e-9) && !got.toEnd,
        `${tag}：fromStart ${want.fromStart}、${want.V0.toFixed(9)}〜${want.V1.toFixed(9)}（${got && `${got.fromStart}、${got.V0.toFixed(9)}〜${got.V1.toFixed(9)}`}）`);
    }
    // 描く範囲の終わりまでに 10 に届かない → 終わりで切る
    const t = M.bufferInterval((V) => 0.05 * 10 ** V, 1);
    ok(t && close(t.V0, lg(2), 1e-9) && t.V1 === 1 && t.toEnd === true, `範囲の終わり（V = 1）までに 10 に届かない：終わりで切って toEnd（${JSON.stringify(t)}）`);
    // 範囲の終わりまでに 0.1 にも届かない → ない
    ok(M.bufferInterval((V) => 1e-4 * 10 ** V, 0.5) === null, '範囲の終わりまでに 0.1 に届かない：緩衝領域はない');
  }
}

// ---------------------------------------------------------------- 2. 実際の酸で、はじめの比を境界の前後に合わせる
// 1 価の弱酸だけの溶液：r₀ = Ka/h。h を決めて Ka = r₀·h、電荷収支 h = Kw/h + C·r₀/(1 + r₀) から C を決める
{
  const make = (r0, h = 1e-3) => { const Ka = r0 * h, C = (h - Kw / h) * (1 + r0) / r0; return { acid: { C, V: 10, steps: [{ Ka }] }, base: { C }, Ka }; };
  const rows = [
    [0.1 * (1 - 1e-6), 'start'], [0.1, 'from'], [0.1 * (1 + 1e-6), 'from'],
    [10 * (1 - 1e-6), 'from'], [10, 'point'], [10 * (1 + 1e-6), 'none'],
  ];
  for (const [r0, want] of rows) {
    const { acid, base } = make(r0);
    const p = M.titrationPoint(acid, base, 0, Kw), real = p.fractions[1] / p.fractions[0];
    const b = M.bufferRegions(acid, base, Kw, { Vmax: 20 });
    const tag = `1 価の弱酸、はじめの比 ${real.toPrecision(10)}`;
    if (want === 'none') ok(b.length === 0, `${tag}（> 10）：緩衝領域はない`);
    else if (want === 'point') ok(b.length === 1 && b[0].fromStart && b[0].V0 === 0 && b[0].V1 === 0, `${tag}（= 10）：0 mL の 1 点（幅 0）`);
    else if (want === 'from') ok(b.length === 1 && b[0].fromStart && b[0].V0 === 0 && b[0].V1 >= 0, `${tag}：0 mL から（fromStart）〜${b[0] && b[0].V1.toPrecision(4)} mL`);
    else ok(b.length === 1 && !b[0].fromStart && b[0].V0 > 0 && b[0].V0 < 1e-3, `${tag}（< 0.1）：少し加えた ${b[0] && b[0].V0.toExponential(2)} mL から`);
  }
}

// ---------------------------------------------------------------- 3. 段ごとに独立に判定する（多価の酸）
{
  const check = (name, acid, base, Vmax, expect) => {
    const regs = M.bufferRegions(acid, base, Kw, { Vmax });
    ok(regs.length === expect.length, `${name}：緩衝領域は ${expect.length} つ（段 ${regs.map(r => r.step).join('・')}）`);
    regs.forEach((r, k) => {
      const e = expect[k], j = acid.steps.slice(0, r.step - 1).filter(s => !s.strong).length;   // その段の弱い化学種の番号
      const ratioAt = (V) => { const p = M.titrationPoint(acid, base, V, Kw); return p.fractions[j + 1] / p.fractions[j]; };
      const r0 = ratioAt(0);
      ok(r.step === e.step && r.fromStart === e.fromStart && !!r.toEnd === !!e.toEnd, `${name} 段 ${r.step}：はじめの比 ${r0.toPrecision(3)} → fromStart ${r.fromStart}${r.toEnd ? '、範囲の終わりで切る' : ''}`);
      // 端の比が定義どおり（はじめから・終わりで切った端を除く）
      ok((r.fromStart ? close(r.V0, 0, 0) : close(ratioAt(r.V0), 0.1, 1e-7)) && (r.toEnd ? r.V1 === Vmax : close(ratioAt(r.V1), 10, 1e-6)), `${name} 段 ${r.step}：${r.V0.toFixed(3)} mL で比 ${ratioAt(r.V0).toPrecision(4)}、${r.V1.toFixed(3)} mL で比 ${ratioAt(r.V1).toPrecision(4)}`);
      // その段の半中和点（比 ≈ 1）は領域の中
      const hp = M.halfPoints(acid, base).find(h => h.step === r.step);
      if (hp && hp.Vb <= Vmax) ok(hp.Vb >= r.V0 && hp.Vb <= r.V1, `${name} 段 ${r.step}：半中和点 ${hp.Vb} mL は領域の中`);
    });
    return regs;
  };
  const P = [{ Ka: 7.5e-3 }, { Ka: 6.2e-8 }, { Ka: 4.2e-13 }];
  check('リン酸 0.1 mol/L・10 mL（NaOH 0.1、〜40 mL）', { C: 0.1, V: 10, steps: P }, { C: 0.1 }, 40,
    [{ step: 1, fromStart: true }, { step: 2, fromStart: false }, { step: 3, fromStart: false, toEnd: true }]);
  check('リン酸（〜100 mL）', { C: 0.1, V: 10, steps: P }, { C: 0.1 }, 100,
    [{ step: 1, fromStart: true }, { step: 2, fromStart: false }, { step: 3, fromStart: false, toEnd: true }]);
  check('炭酸 0.1 mol/L・10 mL', { C: 0.1, V: 10, steps: [{ Ka: 4.3e-7 }, { Ka: 4.7e-11 }] }, { C: 0.1 }, 30,
    [{ step: 1, fromStart: false }, { step: 2, fromStart: false }]);
  check('硫酸（第 2 段 Ka₂ = 1.2×10⁻²）THE-ACB-003', { C: 0.10, V: 10, steps: [{ strong: true }, { Ka: 1.2e-2 }] }, { C: 0.16 }, 20,
    [{ step: 2, fromStart: true }]);
  check('酢酸 0.1 mol/L・25 mL', { C: 0.1, V: 25, steps: [{ Ka: 1.8e-5 }] }, { C: 0.1 }, 50, [{ step: 1, fromStart: false }]);
  // はじめの比が 10 をこえる段：その段だけない（ほかの段は判定する）
  const big = check('Ka₁ = 100 の 2 価の酸 1.0×10⁻³ mol/L（第 1 段は比 > 10）', { C: 1e-3, V: 10, steps: [{ Ka: 1e2 }, { Ka: 1e-7 }] }, { C: 1e-3 }, 40,
    [{ step: 2, fromStart: false }]);
  ok(big.every(r => r.step !== 1), 'はじめの比が 10 をこえる第 1 段には緩衝領域がない');
  ok(M.bufferRegions({ C: 0.1, V: 10, steps: [{ strong: true }] }, { C: 0.1 }, Kw, { Vmax: 20 }).length === 0, '強酸だけなら緩衝領域はない');
}

console.log(`viz-buffer.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
