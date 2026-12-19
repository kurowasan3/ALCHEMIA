// tests/viz.test.mjs の後半：図の部品（js/viz/render.js）が計算どおりに描かれているか
//   描いた SVG の座標を値に戻して、モデルの値と比べる。表の数値・目印の位置・凡例と線の種類の対応・色の対比・ID の重なり
import fs from 'fs';
import path from 'path';

const THE_ACB_003 = {
  analyte: { name: 'H_2SO_4', label: 'H_2SO_4（2 段とも強酸：高校の扱い）', short: '高校', C: 0.10, V: 10.0, steps: [{ strong: true }, { strong: true }] },
  titrant: { name: 'NaOH', C: 0.16 }, Vmax: 20,
  compare: [{ label: '第 2 段を弱酸（K_{a2} = 1.2×10^{−2}）', short: 'K_{a2}', steps: [{ strong: true }, { key: 'HSO4-' }] }],
  table: [0, 3.125, 6.25, 9.375, 12, 12.5, 13, 15, 20],
};
const ACETIC = { analyte: { name: 'CH_3COOH', label: 'CH_3COOH', C: 0.100, V: 25.0, steps: [{ key: 'CH3COOH' }] }, titrant: { name: 'NaOH', C: 0.100 }, Vmax: 50 };
const EQL_057 = { T: [300, 400], assumedT: true, Emax: 20, Ea: [{ E: 120, label: 'E_1' }, { E: 180, label: 'E_2' }] };

// 値 → 座標の 1 次関数を、2 点から逆に解く
const inv = (f, a, b) => { const fa = f(a), fb = f(b), k = (b - a) / (fb - fa); return (c) => a + (c - fa) * k; };
const pathPts = (d) => d.match(/[ML]-?[\d.]+,-?[\d.]+/g).map(s => s.slice(1).split(',').map(Number));
const seriesPaths = (html) => [...html.matchAll(/<path d="([^"]+)" class="ser (v\d)" data-series="(\d+)"( stroke-dasharray="([^"]+)")?/g)].map(m => ({ d: m[1], cls: m[2], i: +m[3], dash: m[5] || '' }));

export default async function ({ ok, close, M, R, REF, root }) {
  const Kw = REF.KW25.value;
  ok(R.COMPONENT_NAMES.join() === 'titration,energy-distribution', '図の部品は titration と energy-distribution');

  // ---- 滴定：描いた線を値に戻して、厳密な解と比べる
  for (const [name, spec] of [['THE-ACB-003', THE_ACB_003], ['酢酸', ACETIC]]) for (const W of [320, 390, 560]) {
    const { html, meta } = R.renderComponent('titration', spec, W);
    const P = meta.panels[0];
    ok(new RegExp(`viewBox="0 0 ${W} `).test(html), `${name}（幅 ${W}）：表示する幅そのままの座標で描く（文字が縮まない）`);
    const xv = inv(P.X, 0, 10), yv = inv(P.Y, 0, 14);
    let n = 0;
    // 座標は小数 2 桁（0.005 px 以内の丸め）で書くので、縦に 0.002 pH 以内か、横に 0.01 px 動かせば線が値を通ること。中和点の跳びでは横の 0.01 px が pH を大きく変えるので、縦横どちらかで合えばよい
    let bad = 0;
    for (const s of seriesPaths(html)) {
      const acid = meta.acids[s.i];
      for (const [px, py] of pathPts(s.d)) {
        const V = Math.max(0, xv(px)), pH = yv(py);
        const okY = Math.abs(M.titrationPoint(acid, meta.base, V, Kw).pH - pH) < 0.002;
        const okX = [-0.01, 0.01].some(dx => { const a = M.titrationPoint(acid, meta.base, Math.max(0, xv(px + dx)), Kw).pH; return (a - pH) * (M.titrationPoint(acid, meta.base, V, Kw).pH - pH) <= 0; });
        n++; if (!okY && !okX) bad++;
      }
    }
    ok(n > 100 && bad === 0, `${name}（幅 ${W}）：描いた線の ${n} 点を値に戻すと、すべて厳密な解の上にある`);
    // 表の数値はモデルの値
    const rows = [...html.matchAll(/<tr><td>([\d.]+)<\/td>((?:<td>[^<]*<\/td>)+)<\/tr>/g)];
    let tbad = 0;
    for (const r of rows) {
      const V = +r[1], cells = [...r[2].matchAll(/<td>([^<]*)<\/td>/g)].map(m => +m[1]);
      meta.acids.forEach((a, i) => { if (!close(cells[i], M.titrationPoint(a, meta.base, V, Kw).pH, 0.0005 + 1e-12)) tbad++; });
      if (cells.length > meta.acids.length && !close(cells.at(-1), M.approxPH(meta.acids[0], meta.base, V, Kw), 0.0005 + 1e-12)) tbad++;
    }
    ok(rows.length >= 6 && tbad === 0, `${name}（幅 ${W}）：数値の表 ${rows.length} 行が計算と一致`);
    // 目印（中和点・半中和点）は線の上にある
    ok(meta.marks.every(m => close(m.y, M.titrationPoint(meta.acids[m.series], meta.base, m.x, Kw).pH, 1e-12)), `${name}（幅 ${W}）：中和点・半中和点の目印は線の上`);
    // 凡例の見本の線の種類が、図の中の線と同じ
    const glyphs = [...html.matchAll(/<svg class="lg"[^>]*><line [^>]*class="ser (v\d)"( stroke-dasharray="([^"]+)")?/g)].map(m => ({ cls: m[1], dash: m[3] || '' }));
    const ser = seriesPaths(html);
    ok(glyphs.length === ser.length && ser.every((s, i) => glyphs[i].cls === s.cls && glyphs[i].dash === s.dash) && new Set(ser.map(s => s.dash)).size === ser.length, `${name}（幅 ${W}）：凡例の線の種類・色が図の線と対応し、系列ごとに線の種類が違う`);
  }
  {
    const { html, meta } = R.renderComponent('titration', THE_ACB_003, 390);
    ok(close(meta.veq.at(-1), 12.5, 1e-12) && /中和点 12\.50 mL/.test(html), 'THE-ACB-003：中和点 12.50 mL の線と文字');
    ok(meta.bands.length === 1 && meta.bands[0].label === '共存域' && meta.bands[0].x0 === 0 && close(meta.bands[0].x1, 11.77, 0.01), 'THE-ACB-003：比較の線（K_a2）の HSO₄⁻・SO₄²⁻ 共存域 0〜11.77 mL を「共存域」として示す（強い第 1 段があるので緩衝領域とは呼ばない）');
    ok(/半中和点 pH 2\.16/.test(html) && /pK<sub>a<\/sub> 1\.92（\[H⁺\] が酸の濃度にくらべて小さくないので/.test(html), 'THE-ACB-003：半中和点 pH 2.16 と pKa₂ 1.92 が違うこと（近似が成り立たないこと）を図に書く');
    ok(/OpenStax『Chemistry 2e』付録 H/.test(html), '電離定数の出典を図の下に書く');
    const a = R.renderComponent('titration', ACETIC, 390);
    const cut = R.renderComponent('titration', { ...ACETIC, Vmax: 15 }, 390);
    ok(cut.meta.bands.length === 1 && cut.meta.bands[0].x1 === 15 && /2\.22〜15\.00 mL、グラフの右端より先も続く/.test(cut.html), '描く範囲の途中で終わる緩衝領域は右端で切り、その先も続くと書く');
    { const h = 1e-3, r0 = 10, C = (h - Kw / h) * (1 + r0) / r0;
      const pt = R.renderComponent('titration', { analyte: { name: 'HA', C, V: 10, steps: [{ Ka: r0 * h, src: 'openstaxH' }] }, titrant: { name: 'NaOH', C }, Vmax: 20 }, 390);
      ok(pt.meta.bands.length === 0, 'はじめの比がちょうど 10（緩衝領域が 0 mL の 1 点）なら帯を描かない'); }
    ok(/0\.00〜11\.77 mL、滴定のはじめから/.test(R.renderComponent('titration', THE_ACB_003, 390).html), 'THE-ACB-003：共存域は「滴定のはじめから」と書く');
    ok(a.meta.bands[0].label === '緩衝領域' && /半中和点 pH 4\.75/.test(a.html) && /pH 8\.72/.test(a.html), '酢酸：緩衝領域・半中和点 pH 4.75・中和点 pH 8.72（中和点が 7 でないことが見える）');
  }

  // ---- 分布：描いた線を値に戻して、面積（規格化）・山・割合を比べる
  for (const W of [320, 390, 560]) {
    const { html, meta } = R.renderComponent('energy-distribution', EQL_057, W);
    const [pa, pb] = meta.panels;
    const panels = html.split('<div class="cchart viz">').slice(1);
    const sa = seriesPaths(panels[0]), sb = seriesPaths(panels[1]);
    const xa = inv(pa.X, 0, 10), ya = inv(pa.Y, 0, 0.1);
    let areaOK = true, peakOK = true;
    sa.forEach(s => {
      const pts = pathPts(s.d).map(([x, y]) => [xa(x), ya(y)]), rt = meta.RT[s.i];
      let area = 0; for (let k = 1; k < pts.length; k++) area += (pts[k][0] - pts[k - 1][0]) * (pts[k][1] + pts[k - 1][1]) / 2;
      const tail = M.gammaQ(1.5, 20 / rt);   // 20 kJ/mol より先の面積
      if (!close(area + tail, 1, 0.002)) areaOK = false;
      const top = pts.reduce((a, b) => (b[1] > a[1] ? b : a));
      if (!close(top[0], rt / 2, 20 / 240 + 1e-9) || !close(top[1], M.mbPeakHeight(rt), 0.002 * M.mbPeakHeight(rt) + 1e-4)) peakOK = false;
    });
    ok(areaOK, `分布（幅 ${W}）：描いた線の下の面積（＋画面の外の部分）が 1`);
    ok(peakOK, `分布（幅 ${W}）：描いた線の山が E = RT/2・高さ √(2/π)e^{−1/2}/RT`);
    ok(close(M.mbPeakHeight(meta.RT[0]) / M.mbPeakHeight(meta.RT[1]), 400 / 300, 1e-12), '山の高さは 1/T に比例（300 K と 400 K で 4/3 倍）');
    // (b) は対数の軸：値に戻すときは 10 の何乗かで
    const yb = (py) => 10 ** inv((v) => pb.Y(10 ** v), -10, 0)(py), xb = inv(pb.X, 0, 100);
    let fbad = 0, fn = 0;
    sb.forEach(s => pathPts(s.d).forEach(([x, y]) => { const E = xb(x), f = yb(y), t = M.mbFractionAbove(Math.max(0, E), meta.RT[s.i]); fn++; if (Math.abs(Math.log10(f) - Math.log10(t)) > 0.02) fbad++; }));
    ok(fn > 300 && fbad === 0, `分布（幅 ${W}）：(b) の ${fn} 点が E 以上の割合 Q(3/2, E/RT) と一致（対数で 0.02 以内）`);
    // E₁・E₂ の線は横軸の正しい位置
    const v = [...panels[1].matchAll(/<line x1="([\d.]+)" x2="[\d.]+" y1="[\d.]+" y2="[\d.]+" class="ref"\/>/g)].map(m => xb(+m[1]));
    ok(v.length === 2 && close(v[0], 120, 0.1) && close(v[1], 180, 0.1), `分布（幅 ${W}）：E₁ = 120・E₂ = 180 kJ/mol の線は横軸の値どおりの位置`);
    ok(/仮定/.test(html) && /例として 300 K と 400 K/.test(html), `分布（幅 ${W}）：温度が仮定の値であることを凡例と注に書く`);
    ok(/確率密度 f\(E\) \[\(kJ\/mol\)<tspan baseline-shift="super" font-size="75%">−1<\/tspan>\]/.test(panels[0]) && /単位は \(kJ\/mol\)<sup>−1<\/sup>（= mol\/kJ）/.test(html) && /J<sup>−1<\/sup>/.test(html),
      `分布（幅 ${W}）：(a) の縦軸は確率密度で単位 (kJ/mol)⁻¹。注に 1 分子あたり（J⁻¹）との関係`);
  }
  {
    const { html } = R.renderComponent('energy-distribution', EQL_057, 560);
    ok(/1\.0×10<sup>-20<\/sup>/.test(html) && /4\.4×10<sup>-31<\/sup>/.test(html), '表：300 K で 120 kJ/mol 以上 1.0×10⁻²⁰、180 kJ/mol 以上 4.4×10⁻³¹（独立実装と同じ）');
  }

  // ---- 同じ画面に図をいくつ描いても ID が重ならない
  {
    const all = [R.renderComponent('titration', THE_ACB_003, 390).html, R.renderComponent('titration', ACETIC, 390).html, R.renderComponent('energy-distribution', EQL_057, 390).html].join('');
    const ids = [...all.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
    ok(ids.length >= 8 && new Set(ids).size === ids.length, `図の中の ID ${ids.length} 個がすべて違う（模様・切り抜きが別の図と混ざらない）`);
    ok([...all.matchAll(/url\(#([^)]+)\)/g)].every(m => ids.includes(m[1])), '参照している ID はすべて同じ HTML の中にある');
    ok(!/<script|on\w+=/i.test(all), '図の HTML にスクリプトやイベント属性がない');
    ok((all.match(/role="img" aria-label="[^"]{20,}"/g) || []).length === 4, '図ごとに内容を言葉で書いた aria-label（読み上げ用）');
  }

  // ---- 色：線は背景と 3:1 以上、文字（線の端のラベル）は 4.5:1 以上。ライト・ダークとも
  {
    const css = fs.readFileSync(path.join(root, 'css/style.css'), 'utf8');
    const lum = (hex) => { const c = hex.match(/\w\w/g).map(h => parseInt(h, 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const light = css.match(/:root \{ --viz-1: (#\w+); --viz-2: (#\w+); --viz-3: (#\w+); --viz-4: (#\w+); \}/).slice(1);
    const dark = css.match(/:root\[data-theme="dark"\] \{ --viz-1: (#\w+); --viz-2: (#\w+); --viz-3: (#\w+); --viz-4: (#\w+); \}/).slice(1);
    const darkMedia = css.match(/prefers-color-scheme: dark\) \{ :root:not\(\[data-theme="light"\]\) \{ --viz-1: (#\w+); --viz-2: (#\w+); --viz-3: (#\w+); --viz-4: (#\w+); \}/).slice(1);
    ok(dark.join() === darkMedia.join(), 'ダークの色は、OS の設定とアプリの設定で同じ');
    const rows = [];
    for (const [nm, cols, bgs] of [['ライト', light, ['#ffffff', '#f6f4ee']], ['ダーク', dark, ['#1f2126', '#16171b']]]) for (const c of cols) for (const b of bgs) rows.push([nm, c, b, ratio(c, b)]);
    const worst = Math.min(...rows.map(r => r[3]));
    ok(worst >= 4.5, `系列の色 4 色 × 背景 2 色 × ライト・ダーク：対比は最小 ${worst.toFixed(2)}:1（線 3:1・文字 4.5:1 の両方を満たす）`);
    // 色の区別がつきにくい見え方（1 型・2 型の色覚）でも、線の種類と点の形で区別できる
    const S = (await import('../js/viz/svg.js')).SERIES;
    ok(new Set(S.map(s => s.dash)).size === S.length && new Set(S.map(s => s.marker)).size === S.length, '系列ごとに線の種類と点の形も違う（色だけに頼らない）');
  }
  // ---- 化学式の下付き・上付き
  {
    const { rich } = await import('../js/viz/svg.js');
    ok(rich('SO_4^{2-}') === 'SO<tspan baseline-shift="sub" font-size="75%">4</tspan><tspan baseline-shift="super" font-size="75%">2-</tspan>' && rich('a<b') === 'a&lt;b', '下付き・上付き（SO₄²⁻）と文字の無害化');
  }
}
