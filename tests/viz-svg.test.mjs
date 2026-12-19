// 模式図の共通部品（js/viz/svg.js、Phase 3-1）：node tests/viz-svg.test.mjs
//   化学式・電荷・反応式の読み取り（図鑑のデータの全反応式で）、矢印・矢じりの位置、平衡の矢印、箱、文字の置き場（重ならない）、ID を使わないこと、無害化
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = await import('../js/viz/svg.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; if (process.env.VIZ_VERBOSE) console.log('OK', m); } else { fail++; console.log('FAIL', m); } };
const J = (f) => JSON.parse(fs.readFileSync(path.join(root, 'content/chem', f), 'utf8'));

// ---------------------------------------------------------------- 化学式
const CASES = [
  ['H2SO4', 'H₂SO₄'], ['SO4^2-', 'SO₄²⁻'], ['Ag+', 'Ag⁺'], ['Cl-', 'Cl⁻'], ['Cu^2+', 'Cu²⁺'], ['Fe^3+', 'Fe³⁺'], ['NH4+', 'NH₄⁺'],
  ['[Cu(NH3)4]^2+', '[Cu(NH₃)₄]²⁺'], ['[Fe(CN)6]^3-', '[Fe(CN)₆]³⁻'], ['Al(OH)3', 'Al(OH)₃'], ['CuSO4.5H2O', 'CuSO₄·5H₂O'], ['2KBr', '2KBr'],
  ['e-', 'e⁻'], ['2e-', '2e⁻'], ['H2O(l)', 'H₂O(l)'], ['Zn(s)', 'Zn(s)'], ['Cu^2+(aq)', 'Cu²⁺(aq)'], ['MnO4-', 'MnO₄⁻'], ['Cr2O7^2-', 'Cr₂O₇²⁻'],
  ['C6H5COOH', 'C₆H₅COOH'], ['CH3COO-', 'CH₃COO⁻'], ['1/2O2', '1/2O₂'], ['H_2O', 'H₂O'], ['X^{n+}', 'Xⁿ⁺'], ['O2^2-', 'O₂²⁻'], ['H+', 'H⁺'], ['OH-', 'OH⁻'],
];
for (const [s, want] of CASES) ok(S.formulaText(s) === want, `化学式 ${s} → ${want}（${S.formulaText(s)}）`);
ok(S.formulaHTML('SO4^2-') === 'SO<sub>4</sub><sup>2−</sup>' && S.formula('SO4^2-') === 'SO<tspan baseline-shift="sub" font-size="75%">4</tspan><tspan baseline-shift="super" font-size="75%">2−</tspan>', 'HTML（sub・sup）と SVG（tspan）の両方。電荷の − は数学の負号（U+2212）');
ok(S.formula('<script>') === '&lt;script&gt;' && S.formulaHTML('a&b') === 'a&amp;b', '化学式の文字は無害化する');
ok(S.formulaW('SO4^2-') < S.textW('SO42-') && S.formulaW('SO4^2-') > S.textW('SO'), '化学式の幅は、下付き・上付きを小さく見積もる');

// 図鑑のデータの全反応式を読み取れる。文字を並べ直すと元の式に戻る（^ と {} と . を除く）
{
  const eqs = [];
  for (const r of J('reactions.json').reactions) if (r.eq) eqs.push([`反応 ${r.id}`, r.eq]);
  for (const [ion, rs] of Object.entries(J('ions.json').results)) for (const [rg, v] of Object.entries(rs)) if (v && v.eq) eqs.push([`イオン ${ion} × ${rg}`, v.eq]);
  let bad = [], species = 0;
  for (const [w, eq] of eqs) {
    for (const one of eq.split(/\s*[,，;]\s*/)) {
      if (!/\s(->|<=>|<-)/.test(one)) continue;
      try {
        const q = S.parseEquation(one);
        for (const sp of [...q.left, ...q.right]) {
          species++;
          const back = S.formulaParts(sp.species).map((p) => p.t).join('').replace(/−/g, '-');
          const want = sp.species.replace(/\^\{([^}]*)\}/g, '$1').replace(/\^/g, '').replace(/\./g, '·').replace(/[{}]/g, '').replace(/_/g, '');
          if (back !== want) bad.push(`${w}：${sp.species} → ${back}`);
          if (/\^/.test(S.formulaText(sp.species))) bad.push(`${w}：${sp.species} に ^ が残る`);
        }
      } catch (e) { bad.push(`${w}：${e.message}`); }
    }
  }
  ok(eqs.length >= 90 && species > 300 && bad.length === 0, `図鑑の反応式 ${eqs.length} 本・化学種 ${species} 個を読み取り、文字が元の式と一致${bad.length ? '：' + bad.slice(0, 5).join(' / ') : ''}`);
}
{
  const q = S.parseEquation('Ag+ + Cl- -> AgCl v');
  ok(q.arrow === 'forward' && q.left.map((x) => x.species).join() === 'Ag+,Cl-' && q.right[0].species === 'AgCl' && q.right[0].mark === '↓', '反応式：沈殿の v → ↓、陽イオン・陰イオンの + − と、化学種を区切る + を区別する');
  const r = S.parseEquation('N2 + 3H2 <=>[Fe][高温・高圧] 2NH3');
  ok(r.arrow === 'equilibrium' && r.above === 'Fe' && r.below === '高温・高圧' && r.right[0].species === '2NH3', '平衡の矢印と、矢印の上・下の条件');
  ok(S.parseEquation('Cu + 4HNO3 -> Cu(NO3)2 + 2H2O + 2NO2 ^').right[2].mark === '↑', '気体の ^ → ↑');
  let threw = false; try { S.parseEquation('A + B = C'); } catch { threw = true; }
  ok(threw, '矢印のない式は止める');
}

// ---------------------------------------------------------------- 矢印
{
  const tip = (svg) => svg.match(/<path d="M([\d.-]+),([\d.-]+)L/).slice(1).map(Number);
  for (const [x1, y1, x2, y2] of [[10, 10, 110, 10], [10, 10, 10, 90], [100, 100, 20, 40]]) {
    const a = S.arrow({ x1, y1, x2, y2 });
    const [tx, ty] = tip(a);
    const line = a.match(/<line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/).slice(1).map(Number);
    const len = Math.hypot(x2 - x1, y2 - y1), back = Math.hypot(line[2] - x1, line[3] - y1);
    ok(Math.abs(tx - x2) < 0.06 && Math.abs(ty - y2) < 0.06 && back < len, `矢印 (${x1},${y1})→(${x2},${y2})：矢じりの先が終点、線は矢じりの手前まで`);
  }
  const both = S.arrow({ x1: 0, y1: 0, x2: 50, y2: 0, head: 'both' });
  ok((both.match(/<path/g) || []).length === 2 && (S.arrow({ x1: 0, y1: 0, x2: 50, y2: 0, head: 'none' }).match(/<path/g) || []).length === 0, '両向き・矢じりなし');
  const eq = S.reactionArrow({ x1: 10, x2: 90, y: 50, kind: 'equilibrium', above: 'Fe', below: 'H2SO4' });
  const ys = [...eq.matchAll(/<line [^>]*y1="([\d.]+)"/g)].map((m) => +m[1]);
  ok(ys.length === 2 && ys[0] < 50 && ys[1] > 50 && /data-kind="equilibrium"/.test(eq) && /Fe<\/text>/.test(eq) && /H<tspan[^>]*>2<\/tspan>SO/.test(eq), '平衡の矢印：上下 2 本、条件は化学式として上・下に');
  const rv = S.reactionArrow({ x1: 10, x2: 90, y: 50, kind: 'reverse' });
  ok(Math.abs(tip(rv)[0] - 10) < 0.06, '左向きの矢印は左端が先');
}

// ---------------------------------------------------------------- 箱
{
  const b = S.box({ x: 10, y: 20, w: 100, h: 40, lines: ['CuSO4', 'Cu^2+'], chem: true });
  const ty = [...b.matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
  ok(ty.length === 2 && ty.every(([x]) => x === 60) && ty.every(([, y]) => y > 20 && y < 60) && /SO<tspan/.test(b), '箱：行は箱の中で中央ぞろえ、化学式として描く');
}

// ---------------------------------------------------------------- 文字の置き場
{
  let bad = 0, n = 0;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let t = 0; t < 200; t++) {
    const W = 300 + rnd() * 260, k = 1 + Math.floor(rnd() * 5);
    const items = Array.from({ length: k }, () => ({ x: 40 + rnd() * (W - 60), w: 30 + rnd() * 90 }));
    const out = S.placeLabels(items, { x0: 0, x1: W });
    n += out.length;
    for (const a of out) if (a.row < 4 && (a.x0 < 0 || a.x1 > W) && !(a.anchor === 'end')) bad++;
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      if (a.row === b.row && a.row < 4 && a.x0 < b.x1 + 6 && b.x0 < a.x1 + 6) bad++;
    }
    for (const a of out) if (!(a.anchor === 'start' ? Math.abs(a.x0 - (a.x + 4)) < 1e-9 : Math.abs(a.x1 - (a.x - 4)) < 1e-9)) bad++;
  }
  ok(n > 300 && bad === 0, `文字の置き場：乱数の 200 通り・${n} 個で、同じ段の文字が重ならない・範囲の中・基準の線の右か左に接する`);
  const two = S.placeLabels([{ x: 200, w: 80 }, { x: 260, w: 80 }], { x0: 0, x1: 390 });
  // 200 の右に幅 80（204〜284）。260 の右（264〜344）は重なるので、左（176〜256）も重なる → 次の段の右
  ok(two[0].anchor === 'start' && two[0].row === 0 && two[1].row === 1 && two[1].anchor === 'start', `近い 2 本：重なるときは次の段へ（${JSON.stringify(two.map((a) => [a.anchor, a.row]))}）`);
  const apart = S.placeLabels([{ x: 100, w: 60 }, { x: 330, w: 80 }], { x0: 0, x1: 390 });
  ok(apart[1].anchor === 'end' && apart[1].row === 0, '右端で入らない文字は線の左に');
  ok(S.overlaps([{ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 5, y0: 5, x1: 15, y1: 15 }, { x0: 20, y0: 0, x1: 30, y1: 10 }]).length === 1, '重なりの検出（テスト用）');
}

// ---------------------------------------------------------------- ID を使わない
{
  const all = [S.arrow({ x1: 0, y1: 0, x2: 9, y2: 9 }), S.reactionArrow({ x1: 0, x2: 50, y: 5, kind: 'equilibrium' }), S.box({ x: 0, y: 0, w: 9, h: 9, lines: ['a'] }), S.formula('Cu^2+')].join('');
  ok(!/ id=|url\(#/.test(all), '矢印・箱・化学式は ID を使わない（同じ画面に何枚描いても重ならない）');
}

console.log(`viz-svg.test: ${pass} 件 OK${fail ? `、${fail} 件 失敗` : ''}`);
if (fail) process.exit(1);
