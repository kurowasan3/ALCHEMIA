// 問題文 → 計算ワークベンチへ：問題文（q）から数値・単位・反応式・条件を取り出す（画面を持たない純粋な関数）
// 使うのは問題文だけ。解答（a）・解説（s）は読まない（答えを見せないため）。
// 取り出したものは「候補」。どの入力欄に入れるかは学習者が選ぶ（自動で計算はしない）。
export const FILE_VERSION = '0.9.0';

// 問題文の単位の書き方 → 計算エンジンの単位
const UNIT_MAP = [
  [/^(Pa)$/, 'Pa'], [/^(kPa)$/, 'kPa'], [/^(hPa)$/, 'hPa'], [/^(MPa)$/, 'MPa'], [/^(atm)$/, 'atm'], [/^(mmHg)$/, 'mmHg'],
  [/^(L)$/, 'L'], [/^(mL)$/, 'mL'], [/^(m\^?\{?3\}?|m³)$/, 'm3'], [/^(cm\^?\{?3\}?|cm³)$/, 'cm3'],
  [/^(g)$/, 'g'], [/^(mg)$/, 'mg'], [/^(kg)$/, 'kg'],
  [/^(mol)$/, 'mol'], [/^(mmol)$/, 'mmol'],
  [/^(mol\/L)$/, 'mol/L'], [/^(mol\/kg)$/, 'mol/kg'], [/^(g\/mol)$/, 'g/mol'], [/^(g\/(cm\^?\{?3\}?|cm³|mL))$/, 'g/cm3'],
  [/^(K)$/, 'K'], [/^(℃|°C|\{\}\^\\circ\\mathrm\{?C\}?|\^\\circ\s*C)$/, 'C'],
  [/^(J)$/, 'J'], [/^(kJ)$/, 'kJ'], [/^(kJ\/mol)$/, 'kJ/mol'], [/^(J\/mol)$/, 'J/mol'],
  [/^(J\/\(g\s*(\\cdot|·|\.)?\s*K\))$/, 'J/(g·K)'], [/^(J\/\(mol\s*(\\cdot|·|\.)?\s*K\))$/, 'J/(mol·K)'], [/^(J\/K)$/, 'J/K'],
  [/^(%|\\%)$/, '%'],
  [/^(A)$/, 'A'], [/^(mA)$/, 'mA'], [/^(C)$/, 'C_'],
];
const DIM = { Pa: 'pressure', kPa: 'pressure', hPa: 'pressure', MPa: 'pressure', atm: 'pressure', mmHg: 'pressure', L: 'volume', mL: 'volume', m3: 'volume', cm3: 'volume', g: 'mass', mg: 'mass', kg: 'mass', mol: 'amount', mmol: 'amount', 'mol/L': 'molarity', 'mol/kg': 'molality', 'g/mol': 'molarMass', 'g/cm3': 'density', K: 'temp', C: 'temp', J: 'energy', kJ: 'energy', 'kJ/mol': 'molarEnergy', 'J/mol': 'molarEnergy', 'J/(g·K)': 'specHeat', 'J/(mol·K)': 'molarHeat', 'J/K': 'heatCap', '%': 'percent' };

const unescapeHTML = (s) => String(s).replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
// TeX の数値 "1.0\times10^{5}" "-394" "6.0" → 入力欄に書ける文字列 "1.0×10^5"
function texNum(t) {
  const m = String(t).replace(/\s+/g, '').match(/^([−-]?\d+(?:\.\d+)?)(?:\\times10\^\{?([−-]?\d+)\}?)?$/);
  if (!m) return null;
  const mant = m[1].replace('−', '-');
  return m[2] ? `${mant}×10^${m[2].replace('−', '-')}` : mant;
}
function unitOf(t) {
  let u = String(t).trim()
    .replace(/\\mathrm\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '$1').replace(/\\text\{([^{}]*)\}/g, '$1').replace(/\\mathrm\s*/g, '')
    .replace(/\\,|\\ |\\;|~/g, '').replace(/\s+/g, '').replace(/\\cdot/g, '·').replace(/\{\}/g, '');
  for (const [re, k] of UNIT_MAP) if (re.test(u)) return k;
  return null;
}

// 1 つの問題文から：{ quantities: [{ value, unit, dim, text, label }], equations: [{ eq, text }], bonds: 'H-H=436, ...', conditions: [...] }
export function extractProblem(qHTML) {
  const src = unescapeHTML(String(qHTML ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '));
  const quantities = [], equations = [], seen = new Set();
  // conf：high＝数式の中で単位つき、mid＝地の文、low＝前後に「倍・約・以上・以下・〜」があり、そのまま使う値ではないかもしれない
  const push = (value, unit, text, at, conf, end) => {
    const key = `${value}|${unit}|${at}`;
    if (seen.has(key)) return;
    seen.add(key);
    const after = src.slice(end ?? at, (end ?? at) + 10), around = src.slice(Math.max(0, at - 4), at) + after;
    // 温度差：「6.7 K 上がった」「5.0 ℃ 上昇」→ 温度ではなく温度変化（dK）。温度の欄に入れない
    if ((unit === 'K' || unit === 'C') && /^[\s$}]*(だけ)?(上が|下が|上昇|低下|高く|低く|変化)/.test(after)) { unit = 'dK'; }
    if (/倍|約|以上|以下|未満|〜|～|程度/.test(around)) conf = 'low';
    // 直前の語を見出しにする（「水温」「大気圧」など。最大 8 文字）
    const before = src.slice(Math.max(0, at - 16), at).replace(/\$[^$]*\$/g, ' ').replace(/[\s，,．。、（）()をのでにはとが]+$/, '');
    const label = (before.match(/[ぁ-んァ-ヶ一-龠ー]{2,8}$/) || [''])[0];
    quantities.push({ value, unit, dim: DIM[unit] || (unit === 'dK' ? 'tempDiff' : undefined), text, label, at, conf });
  };
  // a) 数式の中：$1.0\times10^{5}\,\mathrm{Pa}$、$-394\,\mathrm{kJ/mol}$、$\Delta H_1=-394\,\mathrm{kJ}$
  const reMath = /\$([^$]+)\$/g;
  let m;
  while ((m = reMath.exec(src))) {
    const body = m[1];
    if (/\\ce\{/.test(body)) {
      const ce = body.match(/\\ce\{((?:[^{}]|\{[^{}]*\})*)\}/);
      if (ce && /->|<=>|→/.test(ce[1])) equations.push({ eq: ce[1].replace(/\s+/g, ' ').trim(), text: ce[1] });
      continue;
    }
    const qm = body.match(/(?:=|^)\s*([−-]?\d+(?:\.\d+)?(?:\\times\s*10\^\{?[−-]?\d+\}?)?)\s*(?:\\,|\\ |\\;|~)?\s*(\\mathrm\{.+\}|\\mathrm\s*[A-Za-z]+|\\text\{.+\}|[A-Za-z%][A-Za-z/%]*|\\%|\{\}\^\\circ\\mathrm\{?C\}?)\s*$/);
    if (qm) { const v = texNum(qm[1]); const u = unitOf(qm[2]); if (v && u) push(v, u, `$${body}$`, m.index, 'high', m.index + m[0].length); }
  }
  // b) 地の文：27 ℃、101.3 kPa、500 mL、H−H 436
  const plain = src.replace(/\$[^$]*\$/g, (s) => ' '.repeat(s.length));
  const rePlain = /([−-]?\d+(?:\.\d+)?(?:\s*×\s*10\^?[⁰¹²³⁴⁵⁶⁷⁸⁹⁻\d-]+)?)\s*(℃|°C|K(?![a-z])|kPa|hPa|MPa|Pa|atm|mmHg|mL|L(?![a-z])|kg|mg|g(?![a-z/])|mmol|mol\/L|mol(?![/a-z])|kJ\/mol|kJ|J(?![/a-z])|%)/g;
  while ((m = rePlain.exec(plain))) {
    let num = m[1].replace(/−/g, '-').replace(/\s+/g, '');
    const sup = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
    num = num.replace(/×10\^?([⁰¹²³⁴⁵⁶⁷⁸⁹⁻\d-]+)/, (_, e) => `×10^${[...e].map(c => sup[c] ?? c).join('')}`);
    const u = unitOf(m[2]);
    if (u) push(num, u, m[0].trim(), m.index, 'mid', m.index + m[0].length);
  }
  // b') 電気分解の時間：「965 秒間」「32 分 10 秒」「$64\\,$分 $20\\,$秒」。電流が書かれている問題だけ（ほかの問題の「5 分後」などは拾わない）
  if (quantities.some(x => x.unit === 'A' || x.unit === 'mA')) {
    const flat = src.replace(/\$|\\,|\\ /g, (s) => ' '.repeat(s.length));
    const reT = /(?:(\d+(?:\.\d+)?)\s*時間)?\s*(?:(\d+(?:\.\d+)?)\s*分(?!の|子|解|圧))?\s*(?:(\d+(?:\.\d+)?)\s*秒)?/g;
    while ((m = reT.exec(flat))) {
      if (!m[0].trim()) { if (!m[0]) reT.lastIndex++; continue; }
      const part = [m[1], m[2], m[3]], n = part.filter(Boolean).length, at = m.index + m[0].search(/\S/);
      if (n === 1) { const k = part.findIndex(Boolean); push(part[k], ['h', 'min', 's'][k], m[0].trim(), at, 'mid', m.index + m[0].length); }
      else if (part.every(x => !x || /^\d+$/.test(x))) push(part.map((x, k) => (x ? x + ['時間', '分', '秒'][k] : '')).join(''), 's', m[0].trim().replace(/\s+/g, ' '), at, 'mid', m.index + m[0].length);
    }
  }
  // c) 結合エネルギーの並び：「H−H 436，Cl−Cl 243」→ 結合エネルギーの指定欄の書式
  const bonds = [];
  if (/結合エネルギー/.test(src)) {
    const reB = /([A-Z][a-z]?)\s*([−\-=≡#])\s*([A-Z][a-z]?)\s*[:：]?\s*(\d+)/g;
    while ((m = reB.exec(plain))) bonds.push(`${m[1]}${{ '−': '-', '-': '-', '=': '=', '≡': '#', '#': '#' }[m[2]]}${m[3]}=${m[4]}`);
  }
  // c') 原子量の指定：「原子量は H = 1.0，C = 12，O = 16」「Mg=24.3」→ 'H=1.0, C=12, O=16'
  const aws = [];
  const am = src.match(/原子量[^。．]*/g) || [];
  for (const seg of am) { const re = /([A-Z][a-z]?)\s*[=＝]\s*(\d+(?:\.\d+)?)/g; let k; while ((k = re.exec(seg.replace(/\\mathrm\{([^}]*)\}/g, '$1').replace(/[{}$\\]/g, '')))) aws.push(`${k[1]}=${k[2]}`); }
  // c'') 気体定数の指定：「$R=8.3\times10^{3}\,\mathrm{Pa\cdot L/(K\cdot mol)}$」「気体定数は $8.31\times10^{3}\,…$」（Pa·L/(K·mol) のときだけ）
  let gasR = '';
  const rm = src.match(/(?:R\s*=\s*|気体定数[^$]{0,6}\$\s*)([\d.]+)\s*\\times\s*10\^\{?3\}?\s*\\,?\s*\\mathrm\{\s*Pa\s*\\cdot\s*L/);
  if (rm) gasR = `${rm[1]}×10^3`;
  // d) 条件のことば
  const conditions = [];
  const C = [[/温度を(変えず|一定)/, '温度一定'], [/圧力を(変えず|一定)/, '圧力一定'], [/体積を(変えず|一定)|密閉/, '体積一定'], [/標準状態/, '標準状態（0 ℃・1.013×10⁵ Pa）'], [/水上置換/, '水上置換'], [/水蒸気圧/, '水蒸気圧が与えられている'], [/液体|\(l\)/, '液体の物質がある'], [/完全燃焼|完全に反応/, '反応は完全に進む'], [/理想気体/, '理想気体とみなす']];
  for (const [re, t] of C) if (re.test(src)) conditions.push(t);
  quantities.sort((a, b) => a.at - b.at);
  return { quantities, equations, bonds: bonds.join(', '), conditions, atomicWeights: [...new Set(aws)].join(', '), gasR };
}

// 求める量の手がかり：「何 L になるか」「何 kJ か」→ 単位、「〜を求めよ」の直前の語。確信度はいつも低い（推測）
export function guessTarget(qHTML) {
  const src = unescapeHTML(String(qHTML ?? '').replace(/<[^>]+>/g, ' ')).replace(/\$[^$]*\$/g, ' ');
  const u = src.match(/何\s*(kPa|Pa|atm|mL|L|kJ|J|g|mol|K|℃|%)/);
  const w = src.match(/([^\s，、。．]{2,14})を求めよ/);
  if (!u && !w) return null;
  return { unit: u ? (unitOf(u[1]) || u[1]) : null, text: w ? w[1] : null, conf: 'low' };
}
// 問題とワークベンチの共通の形（v0.5.1）：問題 ID・反応式・与えられた量・求める量・条件・使えるツール・難易度
//   ここで作るのは「候補」。値は学習者がタップして入れる（自動で入力・計算はしない）。確信度の低いものは画面で区別する
export function problemRecord(entry, qHTML, link) {
  const X = extractProblem(qHTML);
  return {
    id: entry.id, level: entry.lv, unit: entry.f,
    equations: X.equations, given: X.quantities, bonds: X.bonds, conditions: X.conditions, atomicWeights: X.atomicWeights, gasR: X.gasR,
    target: link && link.target ? { text: link.target, conf: 'curated' } : guessTarget(qHTML),
    tool: link ? link.tool : null, theme: link ? link.theme.id : null, scope: link ? link.scope : null, category: link ? link.category : null, note: link ? link.note : null, qa: link ? link.qa || null : null,
  };
}

// 取り出した量が入れられる入力欄か（ツールの inputs() の qty の単位リストと次元で判断）
export function fitsInput(item, input) {
  if (!input) return false;
  if (input.type === 'number') return !!input.unit && input.unit === item.unit;
  if (input.type !== 'qty') return false;
  return (input.units || []).includes(item.unit);   // 温度差（dK）は温度の欄（℃・K）には入らない
}
