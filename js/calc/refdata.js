// 計算に使う参照データ（出典つき）。値を足す・変えるときは、出典も必ず書く。
//   問題文に値が与えられているときは、そちらを使う（画面でも、入力欄で問題文の値に書きかえられる）。
export const FILE_VERSION = '0.5.2';

export const SOURCES = {
  crc84vp: 'CRC Handbook of Chemistry and Physics, 84th ed. (2004)「Vapor pressure of water」（LibreTexts「S3: Vapor Pressure of Water」の転載で確認）',
  openstaxG: 'OpenStax『Chemistry 2e』付録 G「Standard Thermodynamic Properties for Selected Substances」（25 ℃）',
  openstax72: 'OpenStax『Chemistry 2e』7.5 節 表 7.2「Bond Energies」（平均結合エネルギー）',
  queens9: 'Queen\'s University『First Year General Chemistry』付録 9「Table of bond energies」（CO₂ 中の C=O の値。OpenStax の表にないもの）',
};

// 水の飽和蒸気圧 [kPa]（5 ℃ ごと）。あいだの温度は ln P を温度について直線で補間する（近似）
export const WATER_VP = {
  source: 'crc84vp',
  table: [[0, 0.61129], [5, 0.87260], [10, 1.2281], [15, 1.7056], [20, 2.3388], [25, 3.1690], [30, 4.2455], [35, 5.6267], [40, 7.3814], [45, 9.5898],
    [50, 12.344], [55, 15.752], [60, 19.932], [65, 25.022], [70, 31.176], [75, 38.563], [80, 47.373], [85, 57.815], [90, 70.117], [95, 84.529], [100, 101.32]],
};
// 温度 t [℃] の水の飽和蒸気圧 [Pa]。表の範囲外は null。{ P, exact（表の値そのもの） }
export function waterVaporPressure(t) {
  const T = WATER_VP.table;
  if (!(t >= T[0][0] && t <= T[T.length - 1][0])) return null;
  for (let i = 0; i < T.length - 1; i++) {
    const [t0, p0] = T[i], [t1, p1] = T[i + 1];
    if (t === t0) return { P: p0 * 1000, exact: true };
    if (t > t0 && t < t1) return { P: Math.exp(Math.log(p0) + (Math.log(p1) - Math.log(p0)) * (t - t0) / (t1 - t0)) * 1000, exact: false };
  }
  return { P: T[T.length - 1][1] * 1000, exact: true };
}

// 標準生成エンタルピー ΔfH° [kJ/mol]（25 ℃）。化学式(状態) をキーにする。単体の最も安定な状態は 0
export const FORMATION = {
  source: 'openstaxG',
  values: {
    'H2(g)': 0, 'O2(g)': 0, 'N2(g)': 0, 'Cl2(g)': 0, 'F2(g)': 0, 'C(s)': 0, 'S(s)': 0, 'Na(s)': 0, 'Mg(s)': 0, 'Al(s)': 0, 'Fe(s)': 0, 'Ca(s)': 0, 'Cu(s)': 0, 'I2(s)': 0,
    'H(g)': 217.97, 'O(g)': 249.17, 'N(g)': 472.704, 'C(g)': 716.681, 'Cl(g)': 121.3, 'I2(g)': 62.438, 'O3(g)': 142.7,
    'H2O(l)': -285.83, 'H2O(g)': -241.82, 'H2O2(l)': -187.78,
    'CO(g)': -110.52, 'CO2(g)': -393.51, 'CH4(g)': -74.6, 'C2H6(g)': -84.0, 'C2H4(g)': 52.4, 'C2H2(g)': 227.4, 'C3H8(g)': -103.8,
    'C6H6(l)': 49.1, 'CH3OH(l)': -239.2, 'C2H5OH(l)': -277.6, 'CH3COOH(l)': -484.3,
    'NH3(g)': -45.9, 'NO(g)': 90.25, 'NO2(g)': 33.2, 'N2O4(g)': 11.1, 'SO2(g)': -296.83, 'SO3(g)': -395.72, 'H2S(g)': -20.6,
    'HCl(g)': -92.307, 'HF(g)': -273.3, 'HBr(g)': -36.3, 'HI(g)': 26.48,
    'CaO(s)': -634.9, 'Ca(OH)2(s)': -985.2, 'NaCl(s)': -411.2, 'Al2O3(s)': -1676, 'Fe2O3(s)': -824.2, 'CuO(s)': -157.3,
  },
};

// 平均結合エネルギー [kJ/mol]（気体の分子の結合を切るのに必要なエネルギーの平均）
export const BOND = {
  values: {
    'H-H': [436, 'openstax72'], 'C-H': [415, 'openstax72'], 'N-H': [390, 'openstax72'], 'O-H': [464, 'openstax72'], 'S-H': [340, 'openstax72'],
    'H-F': [569, 'openstax72'], 'H-Cl': [432, 'openstax72'], 'H-Br': [370, 'openstax72'], 'H-I': [295, 'openstax72'],
    'C-C': [345, 'openstax72'], 'C=C': [611, 'openstax72'], 'C#C': [837, 'openstax72'], 'C-N': [290, 'openstax72'], 'C#N': [891, 'openstax72'],
    'C-O': [350, 'openstax72'], 'C=O': [741, 'openstax72'], 'C#O': [1080, 'openstax72'], 'C-Cl': [330, 'openstax72'],
    'O-O': [140, 'openstax72'], 'O=O': [498, 'openstax72'], 'F-F': [160, 'openstax72'], 'Cl-Cl': [243, 'openstax72'], 'Br-Br': [190, 'openstax72'], 'I-I': [150, 'openstax72'],
    'N#N': [946, 'openstax72'],
    // OpenStax の表にない値だけ Queen's University の表から（採用基準：OpenStax にある結合は OpenStax の値に統一する。v0.5.2 で N≡N を 945（Queen's 945.3）から 946（OpenStax）に統一）
    'C=O(CO2)': [804, 'queens9'],
  },
};
// 気体の分子の結合の内訳（結合エネルギーの計算に使う。構造式から数えたもの）
export const MOLECULE_BONDS = {
  H2: { 'H-H': 1 }, O2: { 'O=O': 1 }, N2: { 'N#N': 1 }, F2: { 'F-F': 1 }, Cl2: { 'Cl-Cl': 1 }, Br2: { 'Br-Br': 1 }, I2: { 'I-I': 1 },
  HF: { 'H-F': 1 }, HCl: { 'H-Cl': 1 }, HBr: { 'H-Br': 1 }, HI: { 'H-I': 1 },
  H2O: { 'O-H': 2 }, H2O2: { 'O-O': 1, 'O-H': 2 }, H2S: { 'S-H': 2 }, NH3: { 'N-H': 3 },
  CH4: { 'C-H': 4 }, C2H6: { 'C-C': 1, 'C-H': 6 }, C2H4: { 'C=C': 1, 'C-H': 4 }, C2H2: { 'C#C': 1, 'C-H': 2 }, C3H8: { 'C-C': 2, 'C-H': 8 },
  CO2: { 'C=O(CO2)': 2 }, CO: { 'C#O': 1 }, CH3OH: { 'C-H': 3, 'C-O': 1, 'O-H': 1 }, C2H5OH: { 'C-C': 1, 'C-H': 5, 'C-O': 1, 'O-H': 1 },
  HCN: { 'C-H': 1, 'C#N': 1 }, CH3Cl: { 'C-H': 3, 'C-Cl': 1 },
};
export const bondTeX = (b) => `\\ce{${b.replace('(CO2)', '').replace('#', '#')}}${b.includes('(CO2)') ? '\\,(\\ce{CO2}\\text{ 中})' : ''}`;
