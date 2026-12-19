// 図の数値を作る計算モデル（純粋な関数。DOM を触らない）。
//   検証：tests/viz.test.mjs（理論値・極限・収支・規格化・安定性）と tools/verify_viz_models.py（別のアルゴリズムの Python 実装）
//   報告：docs/phase2-report.md
export const FILE_VERSION = '0.8.1';

// ================================================================ 1. 酸塩基滴定（強塩基で酸を滴定する）
//
// 系：酸 HₙA（モル濃度 Ca、体積 Va）に、強塩基 MOH（モル濃度 Cb）を Vb だけ加える。温度 25 ℃。
// 未知数：[H⁺]（= h）。ほかの量はすべて h で表せる。
//   物質収支   CA = Ca·Va/(Va+Vb)（酸の全濃度：HₙA・Hₙ₋₁A⁻・…・Aⁿ⁻ の和）、CB = Cb·Vb/(Va+Vb)（= [M⁺]）
//              → 滴下による体積変化は、この 2 式の分母 Va+Vb で入る
//   酸解離平衡 段 j の Kaⱼ = [H⁺][Hₙ₋ⱼA^{j−}]/[Hₙ₋ⱼ₊₁A^{(j−1)−}]。強酸の段（strong）は完全に電離するとみなす
//   水の電離   [H⁺][OH⁻] = Kw
//   電荷収支   [H⁺] + [M⁺] = [OH⁻] + CA·n̄(h)、n̄(h) = Σ j·αⱼ（酸 1 個あたりが出した H⁺ の平均の数、αⱼ は化学種の割合）
// F(h) = h + CB − Kw/h − CA·n̄(h) は h について単調に増える（n̄ は h とともに減る）ので、正の根はただ 1 つ。
// log₁₀h について二分法で解く（数値として安定：区間 [10⁻¹⁶, 10²]、幅 10⁻¹³ まで）。近似は使わない。
//
// 段の書き方：steps = [{ strong: true }, …, { Ka }, …]。強酸の段は弱酸の段より前にだけ置ける（実在の酸の順）。

export function checkSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) throw new Error('酸の段（steps）がありません');
  let weak = false;
  for (const s of steps) {
    if (s.strong) { if (weak) throw new Error('強酸の段は弱酸の段より前に置いてください'); }
    else if (Number.isFinite(s.Ka) && s.Ka > 0) weak = true;
    else throw new Error('段には strong: true か正の Ka が要ります');
  }
}

// 弱酸の段についての化学種の割合（α₀ … α_m）。強酸の段は電離しきっているので数えない
export function fractions(h, steps) {
  const Ks = steps.filter(s => !s.strong).map(s => s.Ka);
  // 重み wⱼ = Π_{i≤j} Kᵢ / hʲ を対数で計算して、桁あふれを防ぐ
  const logs = [0];
  for (let j = 0; j < Ks.length; j++) logs.push(logs[j] + Math.log(Ks[j]) - Math.log(h));
  const mx = Math.max(...logs);
  const w = logs.map(l => Math.exp(l - mx));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map(x => x / sum);
}

// 酸 1 個あたりが出した H⁺ の平均の数
export function nbar(h, steps) {
  const s = steps.filter(x => x.strong).length;
  const a = fractions(h, steps);
  return s + a.reduce((acc, x, j) => acc + j * x, 0);
}

// 全濃度 CA（酸）・CB（強塩基の陽イオン）のときの [H⁺]
export function solveH({ CA, CB, steps, Kw = 1.0e-14 }) {
  checkSteps(steps);
  if (!(CA >= 0) || !(CB >= 0) || !(Kw > 0)) throw new Error('濃度と Kw は 0 以上の数にしてください');
  const F = (lh) => { const h = 10 ** lh; return h + CB - Kw / h - CA * nbar(h, steps); };
  let lo = -16, hi = 2;
  if (F(lo) > 0 || F(hi) < 0) throw new Error('[H⁺] が 10⁻¹⁶〜10² mol/L の外になります（濃度を確かめてください）');
  for (let i = 0; i < 200 && hi - lo > 1e-13; i++) {
    const mid = (lo + hi) / 2;
    if (F(mid) > 0) hi = mid; else lo = mid;
  }
  const lh = (lo + hi) / 2, h = 10 ** lh;
  return { h, pH: -lh, oh: Kw / h };
}

// 滴下量 Vb [mL] での状態（物質収支・電荷収支の残差つき）
export function titrationPoint(acid, base, Vb, Kw = 1.0e-14) {
  const V = acid.V + Vb;
  const CA = acid.C * acid.V / V, CB = base.C * Vb / V;
  const r = solveH({ CA, CB, steps: acid.steps, Kw });
  const a = fractions(r.h, acid.steps);
  const nb = nbar(r.h, acid.steps);
  const species = a.map(x => x * CA);                       // 弱酸の段の化学種の濃度
  const anion = CA * nb;                                     // 陰イオンの電荷の合計 [mol/L]
  const scale = r.h + CB + r.oh + anion;
  return {
    Vb, pH: r.pH, h: r.h, oh: r.oh, CA, CB, fractions: a, species, nbar: nb,
    massResidual: Math.abs(species.reduce((x, y) => x + y, 0) - CA) / Math.max(CA, 1e-300),   // 物質収支
    chargeResidual: Math.abs(r.h + CB - r.oh - anion) / scale,                                 // 電荷収支
  };
}

// 中和点（当量点）の滴下量：k 番目の H⁺ まで中和したとき Vb = k·Ca·Va/Cb
export function equivalenceVolumes(acid, base) {
  const n = acid.steps.length;
  return Array.from({ length: n }, (_, k) => (k + 1) * acid.C * acid.V / base.C);
}

// 半中和点：弱酸の段 j の H⁺ を半分だけ中和したところ。近似（ヘンダーソン・ハッセルバルヒ）では pH = pKaⱼ
export function halfPoints(acid, base) {
  const s = acid.steps.filter(x => x.strong).length, unit = acid.C * acid.V / base.C;
  return acid.steps.filter(x => !x.strong).map((x, j) => ({ step: s + j + 1, Vb: (s + j + 0.5) * unit, pKa: -Math.log10(x.Ka) }));
}

// 緩衝領域：その段の共役な酸と塩基の濃度比 r = [A⁻]/[HA] が BUFFER.lo ≤ r ≤ BUFFER.hi（0.1〜10）の範囲
//   はじめ（0 mL）の比 r₀ で分ける
//     r₀ < 0.1        … r が 0.1 になる体積から（fromStart: false）
//     0.1 ≤ r₀ ≤ 10   … 0 mL から（fromStart: true）。r₀ = 10 ちょうどなら 0 mL の 1 点（V0 = V1 = 0）
//     r₀ > 10         … その段の緩衝領域はない（null）
//   境界の 0.1・10 は含む。比の計算の丸め（相対 tol）の中は境界の上とみなす
//   範囲の終わり Vend までに 10 に届かなければ、Vend で切る（toEnd: true）。0.1 にも届かなければない
//   ratio は V について増える関数（塩基を加えると共役塩基の割合が増える）
export const BUFFER = { lo: 0.1, hi: 10, tol: 1e-9 };
export function bufferInterval(ratio, Vend, { lo = BUFFER.lo, hi = BUFFER.hi, tol = BUFFER.tol } = {}) {
  const atLeast = (r, t) => r >= t * (1 - tol);
  const r0 = ratio(0);
  if (!(r0 <= hi * (1 + tol))) return null;           // はじめから 10 をこえる（NaN も含めてない）
  const cross = (t) => {                               // 比が t になる体積（二分法）。範囲の中で届かなければ null
    if (!atLeast(ratio(Vend), t)) return null;
    let a = 0, b = Vend;
    for (let k = 0; k < 100 && b - a > Vend * 1e-15; k++) { const m = (a + b) / 2; if (ratio(m) < t) a = m; else b = m; }
    return (a + b) / 2;
  };
  const fromStart = atLeast(r0, lo);
  const V0 = fromStart ? 0 : cross(lo);
  if (V0 === null) return null;
  let V1 = atLeast(r0, hi) ? 0 : cross(hi), toEnd = false;
  if (V1 === null) { V1 = Vend; toEnd = true; }
  return { V0, V1, fromStart, toEnd };
}

export function bufferRegions(acid, base, Kw = 1.0e-14, { Vmax } = {}) {
  const out = [];
  const weakIdx = acid.steps.map((x, i) => i).filter(i => !acid.steps[i].strong);
  const unit = acid.C * acid.V / base.C;
  const Vend = Vmax || (acid.steps.length + 1) * unit;
  // 段ごとに独立に：j 番目の弱い段の比 = (j+1 番目の化学種) / (j 番目の化学種)
  weakIdx.forEach((i, j) => {
    const ratio = (Vb) => { const p = titrationPoint(acid, base, Vb, Kw); return p.fractions[j + 1] / p.fractions[j]; };
    const r = bufferInterval(ratio, Vend);
    if (r) out.push({ step: i + 1, ...r, pKa: -Math.log10(acid.steps[i].Ka) });
  });
  return out;
}

// 曲線：0〜Vmax を均等に分け、pH の変化が大きい区間を細かく分け直す（中和点付近の急な跳び）
export function titrationCurve(acid, base, { Vmax, n = 120, maxStep = 0.2, Kw = 1.0e-14 } = {}) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const Vb = Vmax * i / n; pts.push([Vb, titrationPoint(acid, base, Vb, Kw).pH]); }
  for (const Ve of equivalenceVolumes(acid, base)) if (Ve > 0 && Ve < Vmax) pts.push([Ve, titrationPoint(acid, base, Ve, Kw).pH]);
  pts.sort((a, b) => a[0] - b[0]);
  for (let pass = 0; pass < 12; pass++) {
    let added = 0;
    for (let i = pts.length - 2; i >= 0; i--) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      if (Math.abs(y1 - y0) > maxStep && x1 - x0 > Vmax * 1e-6) {
        const xm = (x0 + x1) / 2; pts.splice(i + 1, 0, [xm, titrationPoint(acid, base, xm, Kw).pH]); added++;
      }
    }
    if (!added) break;
  }
  return pts;
}

// ---- 高校の近似（教科書の計算の手順）。厳密な曲線と比べるために使う。扱える場合だけ値を返し、それ以外は null
//   すべての段が強酸：中和点の前は残った H⁺、中和点のあとは余った OH⁻ を全体積で割る。中和点は pH 7（25 ℃）
//   1 価の弱酸：はじめは [H⁺] = √(Ka·C)、中和点の前は pH = pKa + log(n(A⁻)/n(HA))、
//               中和点は [OH⁻] = √(Kw/Ka·C(A⁻))、そのあとは余った OH⁻
export function approxPH(acid, base, Vb, Kw = 1.0e-14) {
  const V = (acid.V + Vb) / 1000;                     // L
  const nA = acid.C * acid.V / 1000, nB = base.C * Vb / 1000;
  const total = acid.steps.length;
  const strongAll = acid.steps.every(s => s.strong);
  const eps = 1e-12 * nA * total;
  if (strongAll) {
    const d = total * nA - nB;
    if (Math.abs(d) <= eps) return -Math.log10(Math.sqrt(Kw));
    return d > 0 ? -Math.log10(d / V) : -Math.log10(Kw) + Math.log10(-d / V);   // 余った OH⁻：pH = pKw − pOH
  }
  if (total === 1 && !acid.steps[0].strong) {
    const Ka = acid.steps[0].Ka;
    if (nB === 0) return -Math.log10(Math.sqrt(Ka * nA / V));
    if (Math.abs(nB - nA) <= eps) return -Math.log10(Kw) + Math.log10(Math.sqrt(Kw / Ka * nA / V));   // 塩の加水分解：pH = pKw + log[OH⁻]
    if (nB < nA) return -Math.log10(Ka) + Math.log10(nB / (nA - nB));
    return -Math.log10(Kw) + Math.log10((nB - nA) / V);
  }
  return null;
}

// ================================================================ 2. 気体分子の運動エネルギーの分布（マクスウェル・ボルツマン分布）
//
// 理想気体の分子の並進運動（3 次元）。1 分子の運動エネルギー E の確率密度は
//   f(E) dE = 2·√(E/π)·(kT)^(−3/2)·exp(−E/kT) dE    （E ≥ 0、∫₀^∞ f dE = 1）
// x = E/kT とおくと g(x) = 2·√(x/π)·e^(−x)（次元のない形。f(E) = g(E/kT)/kT で、f の次元は 1/エネルギー）。
// 1 mol あたりのエネルギー（kJ/mol）で描くときは kT の代わりに RT を使う（R = k·N_A）。
// 特性値（kT を単位として）
//   最確エネルギー（f の山）   E_p = kT/2
//   平均エネルギー              ⟨E⟩ = 3kT/2
//   根平均二乗速度の運動エネルギー ½m·v_rms² = 3kT/2（= ⟨E⟩）
//   最確速度の運動エネルギー    ½m·v_p² = kT（速さの分布の山。エネルギーの分布の山 kT/2 とは違う）
//   平均の速さの運動エネルギー  ½m·⟨v⟩² = 4kT/π
// E_a 以上の割合               P(E ≥ E_a) = Q(3/2, E_a/kT) = erfc(√x) + 2√(x/π)·e^(−x)（正則化上側不完全ガンマ関数）
export const MB = { mostProbable: 0.5, mean: 1.5, rmsSpeedKE: 1.5, mostProbableSpeedKE: 1.0, meanSpeedKE: 4 / Math.PI };

export function mbPdfReduced(x) { return x < 0 ? 0 : 2 * Math.sqrt(x / Math.PI) * Math.exp(-x); }
// E と kT は同じ単位（J、または kJ/mol と RT）
export function mbPdf(E, kT) { return mbPdfReduced(E / kT) / kT; }
export function mbPeakHeight(kT) { return mbPdf(kT / 2, kT); }   // = √(2/π)·e^(−1/2)/kT（T に反比例）

// 正則化上側不完全ガンマ関数 Q(a, x)（a > 0、x ≥ 0）。x < a+1 は級数、それ以外は連分数（Lentz 法）。相対誤差 ~1e-14
function lnGamma(a) {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (a < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * a)) - lnGamma(1 - a);
  a -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (a + i);
  const t = a + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (a + 0.5) * Math.log(t) - t + Math.log(x);
}
export function gammaQ(a, x) {
  if (x <= 0) return 1;
  const lg = lnGamma(a);
  if (x < a + 1) {                         // P(a,x) の級数
    let sum = 1 / a, del = sum, ap = a;
    for (let n = 0; n < 500; n++) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-16) break; }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - lg);
  }
  const FPMIN = 1e-300;
  let b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return Math.exp(-x + a * Math.log(x) - lg) * h;
}
// E_a 以上の運動エネルギーをもつ分子の割合
export function mbFractionAbove(Ea, kT) { return gammaQ(1.5, Ea / kT); }

// 曲線の点：E [単位は kT と同じ] の 0〜Emax
export function mbCurve(kT, Emax, n = 240) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const E = Emax * i / n; pts.push([E, mbPdf(E, kT)]); }
  return pts;
}

// ---------------------------------------------------------------- モデルの仕様（v0.8.1）
// 数値が計算できる範囲と、その結果が化学として正しいと言える範囲は別のもの。図の部品はどのモデルを使うかを render.js の COMPONENT_MODELS に書く
//   numeric    … 数値計算の範囲。ここでは NaN にならず収支が合うことをテストで確かめている（tests/viz.test.mjs が同じ値を使う）
//   highSchool … 高校の近似の手順が使える条件
//   physical   … 物理化学として妥当な範囲。basis が 'unsourced' のものは出典を確かめていない目安（AI の判断。人の確認なし）
//   assumptions・sources … 前提と、定数の出典（js/calc/refdata.js の SOURCES）
export const MODEL_INFO = {
  titration: {
    quantity: '滴下量に対する pH と化学種の割合',
    assumptions: ['温度は 25 ℃ で一定（K_w = 1.0×10⁻¹⁴）', '活量係数は 1（理想溶液）', '滴定液は 1 価の強塩基（完全に電離）', '溶液の体積は足し算できる', '電離定数は 25 ℃ の値'],
    numeric: { CA: [0, 10], CB: [0, 30], Ka: [1e-13, 1e2], h: [1e-16, 1e2], note: '[H⁺] がこの範囲の外になる入力は、値を返さずにエラーにする' },
    highSchool: '近似の手順（approxPH）は、すべて強い段の酸か 1 価の弱酸で使える（それ以外は null）。弱酸の近似（[HA] ≈ C、ヘンダーソン・ハッセルバルヒの式）は、電離で生じる [H⁺] が酸の濃度より十分小さいときに限る',
    physical: { statement: '理想溶液の近似なので、イオン強度が大きい溶液（目安として、塩の濃度がおよそ 0.1 mol/L をこえるとき）では実測の pH とずれる', basis: 'unsourced' },
    sources: ['openstaxH', 'openstax147'],
  },
  'maxwell-boltzmann': {
    quantity: '理想気体の分子の並進の運動エネルギーの分布と、E 以上の分子の割合',
    assumptions: ['理想気体（分子どうしの相互作用を無視）', '3 次元の並進運動だけ（回転・振動のエネルギーは入れない）', '古典統計（量子効果を無視）', '熱平衡'],
    numeric: { x: [0, 700], note: 'x = E/kT。Q(3/2, x) は x ≤ 700 で正の値（x = 800 では 0 になる）' },
    highSchool: '高校では分布の形（温度で山が低く右へ、面積は一定）と、活性化エネルギー以上の割合の増減を扱う。分布の式そのものは扱わない',
    physical: { statement: '反応の速さは E 以上の割合だけでなく、衝突の頻度・向き（立体因子）にもよるので、割合の比はそのまま速度の比ではない', basis: 'unsourced' },
    sources: ['si2019'],
  },
};
