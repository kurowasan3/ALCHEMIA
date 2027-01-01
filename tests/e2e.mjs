// ブラウザでの通し操作（Playwright・Chromium、iPhone 幅 390×844）
//   node tests/e2e.mjs
// 5つの出題形式の採点、図鑑の7ページ、一部のデータだけ古いときの警告、オフライン、同期、
// Lemma v0.27 に合わせた学習の流れ（今日の学習・前回の続き・ブックマーク・解答の形式・類題・バックアップ・消去）を確かめる。
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { createMockSupabase } from './mock-supabase.mjs';
import { freshState as E2E_FRESH } from '../js/store.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
let fakeDataVersion = null;
const mock = createMockSupabase({ key: 'sb_publishable_e2e' });   // 同期のテスト用（このサーバーの /mock/ で応える）   // Service Worker のテスト用：index.json の dataVersion を差し替える
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (p.startsWith('/mock/')) {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', async () => {
      const r = await mock.handle({ method: req.method, url: req.url, headers: req.headers, body: body || null });
      res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(r.body);
    });
    return;
  }
  if (p === '/js/config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    const v = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8').match(/FILE_VERSION = '([^']+)'/)[1];
    return res.end(`export const FILE_VERSION = '${v}';
export const SUPABASE_URL = 'http://localhost:${server.address().port}/mock';
export const SUPABASE_KEY = 'sb_publishable_e2e';`);
  }
  if (fakeDataVersion && p === '/data/index.json') {
    const d = JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); d.dataVersion = fakeDataVersion;
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(d));
  }
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const U = `http://localhost:${server.address().port}/`;

let fail = 0, pass = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('FAIL', msg); } };
const browser = await chromium.launch();

async function newPage({ state = null, route = null, sw = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: sw ? 'allow' : 'block' });
  if (state) await ctx.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('alchemia.v1', s); } }, JSON.stringify(state));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  page.requested = [];
  page.on('request', r => page.requested.push(new URL(r.url()).pathname));
  if (route) await route(page);
  return page;
}
const next = (page) => page.locator('button:has-text("次")').first().click();

try {
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/state-v1.json'), 'utf8'));
  const LS = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('alchemia.v1')));
  const conf = (page) => page.locator('#conf button').nth(1).click();
  // 1. 起動・タブ・5つの出題形式を入力して採点
  {
    const page = await newPage();
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    const tabs = await page.locator('.tabbar a span').allInnerTexts();
    ok(tabs.join() === '今日,図鑑,計算,暗記,定着度,設定', `タブが化学版の構成 ${tabs}`);
    ok(await page.locator('#lvq .tog[data-l]').count() === 6 && await page.locator('#lvopen').count() === 1, '難易度ボタンが6つと出題の設定（Lemma と同じ）');
    ok(await page.locator('.fmt-card').count() === 6 && await page.locator('.fmt-card:disabled').count() === 0, '「形式ごとに演習」に6つの形式があり、すべて問題がある');
    ok(await page.locator('.banner').count() === 0, '起動時に警告が出ない');
    await page.evaluate("__alchemia.open(['INO-PPT-001', 'INO-PPT-007', 'THE-PER-001', 'INO-GPR-015', 'THE-MOL-001', 'ORG-ARO-001'])"); await page.waitForTimeout(1200);
    // 一問一答（語句・化学式）
    await conf(page);
    const inp = page.locator('#inputs input');
    ok(await inp.count() === 3, '一問一答：小問の欄が3つ');
    await inp.nth(0).fill('Cu(OH)₂'); await inp.nth(1).fill('[Cu(NH3)4]2+'); await inp.nth(2).fill('てとらあんみん銅（Ⅱ）イオン');
    ok(await page.locator('.preview .katex').count() >= 2, '化学式の入力は下付き・上付きで見える');
    await page.click('#judge'); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '一問一答：表記ゆれ（全角・下付き文字・ひらがな）を吸収して完答');
    ok(await page.locator('.zk-open').count() === 1, '解いたあとに「図鑑で確かめる」');
    await next(page); await page.waitForTimeout(900);
    // 条件判断（すべて選ぶ）：選びすぎると不正解、正しく選ぶと正解
    await conf(page);
    ok(await page.locator('.field.pick .opt').count() === 6, '条件判断：選択肢が6つ');
    for (const i of [0, 1, 2]) await page.locator('.field.pick .opt').nth(i).click();
    await page.click('#judge'); await page.waitForTimeout(500);
    ok((await page.locator('#feedback').innerText()).includes('違う'), '条件判断：選びすぎは不正解');
    await page.locator('.field.pick .opt').nth(2).click(); await page.locator('.field.pick .opt').nth(4).click();
    await page.click('#judge'); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '条件判断：選び直して正解（2回目）');
    await next(page); await page.waitForTimeout(900);
    // 比較（並べかえ）
    await conf(page);
    for (const t of ['Si', 'Mg', 'Al', 'Na']) await page.locator(`.field.order .pool button:has-text("${t}")`).click();
    ok(await page.locator('.field.order .placed').count() === 4, '比較：タップした順に並ぶ');
    await page.click('#judge'); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '比較：Si > Mg > Al > Na で完答');
    await next(page); await page.waitForTimeout(900);
    // 反応式補完（係数）
    await conf(page);
    ok(await page.locator('.field.short').count() === 5 && await page.locator('#kp').count() === 0, '反応式補完：係数の欄は小さく、数式キーボードは出ない');
    for (const [i, v] of ['1', '4', '1', '2', '1'].entries()) await page.locator('#inputs input').nth(i).fill(v);
    await page.click('#judge'); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '反応式補完：係数を答えて完答');
    await next(page); await page.waitForTimeout(900);
    // 計算（有効数字つきの数値）
    await conf(page);
    for (const [i, v] of ['0.10', '6.0×10^22', '2.24'].entries()) await page.locator('#inputs input').nth(i).fill(v);
    await page.click('#judge'); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '計算：6.0×10^22 のような書き方も採点できる');
    await next(page); await page.waitForTimeout(900);
    // 反応経路
    await conf(page);
    ok(await page.locator('.question .katex').count() >= 1, '反応経路：経路の図（数式）が出る');
    await page.locator('#inputs input').nth(0).fill('ニトロベンゼン'); await page.locator('#inputs input').nth(1).fill('C6H5NH2');
    await page.locator('.field.pick .opt').first().click();
    await page.click('#judge'); await page.waitForTimeout(800);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '反応経路：名称でも示性式でも正解');
    await page.locator('.zk-open').click(); await page.waitForTimeout(1500);
    ok(page.url().includes('#zukan=organic') && await page.locator('.org-map svg .onode').count() > 20, '「図鑑で確かめる」で反応経路の地図が開く');
    const st = await LS(page);
    ok(['INO-PPT-001', 'INO-PPT-007', 'THE-PER-001', 'INO-GPR-015', 'THE-MOL-001', 'ORG-ARO-001'].every(id => st.pstat[id]), '結果が問題ID で記録される');
    ok(st.log.find(l => l.p === 'INO-PPT-007').g === 2, '2回目で正解した問題は「一部・ヒントあり」と同じ扱い');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 2. 図鑑の7つのページ
  {
    const page = await newPage();
    await page.goto(U + '#zukan'); await page.waitForTimeout(1200);
    ok(await page.locator('.zk-card').count() === 7, '図鑑のトップに7つのページ');
    await page.goto(U + '#zukan=ions'); await page.waitForTimeout(1200);
    // 試験管立て（場所法）：17 本の場所は試薬を変えても同じ。スポイトで試薬を加え、過剰で 2 段目、かくして覚える
    const order = async () => (await page.locator('.rslot').evaluateAll(bs => bs.map(b => b.dataset.i))).join(',');
    const o1 = await order();
    await page.locator('.dropper[data-r="NH3"]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.rslot').count() === 17 && await order() === o1 && o1.startsWith('Ag+,Pb^2+'), '試験管立て：17 本の場所は試薬を変えても同じ（第1属から順）');
    await page.click('#rex'); await page.waitForTimeout(300);
    await page.locator('.rslot[data-i="Cu^2+"]').click(); await page.waitForTimeout(300);
    ok((await page.locator('#rdetail').innerText()).includes('テトラアンミン銅') && (await page.locator('.rslot[data-i="Cu^2+"]').innerText()).length >= 0 && await page.locator('.rslot[data-i="Cu^2+"] text', { hasText: '溶' }).count() === 1, '試験管立て：NH₃ 過剰で Cu²⁺ は「溶」、タップで錯イオン');
    await page.check('#rhide2'); await page.waitForTimeout(300);
    ok(await page.locator('.rslot svg rect[fill="var(--rack-cover)"]').count() >= 10, '試験管立て：かくして覚える');
    await page.uncheck('#rhide2'); await page.waitForTimeout(200);
    await page.locator('#imode button[data-t="table"]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.ion-table tbody tr').count() === 17 && await page.locator('.ion-table thead th').count() === 14, '反応表：17イオン × 13試薬');
    await page.locator('.ion-table td[data-c="Cu^2+"][data-r="NH3-ex"]').click(); await page.waitForTimeout(300);
    ok((await page.locator('#idetail').innerText()).includes('テトラアンミン銅') && await page.locator('#idetail .katex').count() >= 2, '反応表：マスをタップすると錯イオンと反応式');
    await page.check('#ihide'); await page.waitForTimeout(300);
    ok(await page.locator('.ion-table.hide').count() === 1, '反応表：かくして覚える');
    await page.locator('#imode button[data-t="tube"]').click(); await page.waitForTimeout(300);
    await page.selectOption('#tion', 'Al^3+');
    await page.locator('.reag button[data-r="NaOH"]').click(); await page.waitForTimeout(200);
    ok((await page.locator('#tres').innerText()).includes('白色の沈殿') && await page.locator('#tex').count() === 1, '試験管：Al³⁺ に NaOH 少量で白色沈殿、「さらに過剰」ボタン');
    await page.click('#tex'); await page.waitForTimeout(200);
    ok((await page.locator('#tres').innerText()).includes('沈殿が溶ける'), '試験管：過剰で溶ける');
    await page.locator('#imode button[data-t="sys"]').click(); await page.waitForTimeout(300);
    for (let i = 0; i < 6; i++) { await page.click('#snext'); await page.waitForTimeout(80); }
    ok(await page.locator('.sys-steps li').count() === 6 && (await page.locator('.sys-steps').innerText()).includes('AgCl'), '系統分析：6段階をたどる');
    await page.locator('#imode button[data-t="flame"]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.flame').count() === 7, '炎色反応：7元素');
    await page.goto(U + '#zukan=reactions'); await page.waitForTimeout(1000);
    ok(await page.locator('.rx-card').count() >= 18, '製法：気体の製法の一覧');
    await page.check('#rhide'); await page.waitForTimeout(300);
    const hid = page.locator('.rhs.hid').first();
    await hid.click();
    ok(await page.locator('.rhs.hid.shown').count() === 1, '製法：右辺をかくして、タップで表示');
    await page.locator('#rmode button[data-t="industry"]').click(); await page.waitForTimeout(300);
    ok((await page.locator('#rbody').innerText()).includes('オストワルト法'), '製法：工業的製法');
    await page.locator('#rmode button[data-t="gtable"]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.gas-table tbody tr').count() >= 15, '製法：気体の性質の表');
    await page.goto(U + '#zukan=organic'); await page.waitForTimeout(1000);
    await page.locator('#omap button[data-t="aromatic"]').click(); await page.waitForTimeout(300);
    await page.locator('.onode[data-c="aniline"]').click(); await page.waitForTimeout(800);
    ok((await page.locator('#odetail').innerText()).includes('アニリン') && await page.locator('#odetail .struct svg').count() === 1, '反応経路：化合物をタップすると構造式と反応');
    await page.check('#opath'); await page.waitForTimeout(200);
    await page.locator('.onode[data-c="benzene"]').click(); await page.waitForTimeout(200);
    await page.locator('.onode[data-c="aspirin"]').click(); await page.waitForTimeout(500);
    ok(await page.locator('.path-steps > li').count() >= 4 && await page.locator('.oedge.on').count() >= 4, '反応経路：経路さがし（ベンゼン → アセチルサリチル酸）');
    await page.goto(U + '#zukan=tests'); await page.waitForTimeout(1000);
    ok(await page.locator('.test-card').count() >= 13, '検出反応：反応ごとの一覧');
    await page.locator('#tmode button[data-t="matrix"]').click(); await page.waitForTimeout(300);
    ok(await page.locator('.test-table td.tv.pos').count() >= 30, '検出反応：化合物 × 反応の表');
    await page.goto(U + '#zukan=polymers/nylon66'); await page.waitForTimeout(1500);
    ok(await page.locator('.poly-card[data-p="nylon66"] .struct svg').count() >= 2 && (await page.locator('.poly-card[data-p="nylon66"]').innerText()).includes('226'), '高分子：単量体と繰り返し単位の構造式、式量');
    await page.goto(U + '#zukan=elements/Cu'); await page.waitForTimeout(1200);
    ok(await page.locator('#ptable .el[data-s]').count() === 118, '周期表：118元素');
    ok((await page.locator('#edetail').innerText()).includes('3d10 4s1'), '電子配置：Cu は 3d¹⁰ 4s¹');
    await page.selectOption('#eprop', 'en'); await page.waitForTimeout(200);
    ok((await page.locator('#elegend').innerText()).includes('〜'), '塗り分け：電気陰性度');
    await page.locator('#iechart .pt[data-s="Na"]').click(); await page.waitForTimeout(200);
    ok((await page.locator('#edetail').innerText()).includes('ナトリウム'), 'イオン化エネルギーのグラフの点をタップすると元素が選ばれる');
    await page.goto(U + '#zukan=ions'); await page.waitForTimeout(800);
    await page.locator('.zk-prob').click(); await page.waitForTimeout(1200);
    ok(await page.locator('#conf button').count() === 3, '図鑑から関連する問題を解ける');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 3. 自己採点を含む問題・法則・設定・定着度
  {
    const page = await newPage();
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__alchemia.open(['INO-PPT-016'])"); await page.waitForTimeout(1000);
    await conf(page);
    ok(await page.locator('.field.self').count() === 1, '記述の小問は自己採点');
    const inp = page.locator('#inputs input');
    for (const [i, v] of ['AgCl', 'CuS', 'Fe(OH)3', '赤褐色', 'ZnS', 'BaCO3', '炎色反応'].entries()) await inp.nth(i).fill(v);
    await page.click('#judge'); await page.waitForTimeout(600);
    ok(await page.locator('#self button').count() === 3 && await page.locator('#solbox').count() === 1, '記述の小問があると、解説を見てから自己採点');
    await page.locator('#self button[data-g="full"]').click(); await page.waitForTimeout(400);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '自動採点と自己採点を合わせて完答');
    await page.goto(U + '#concepts'); await page.waitForTimeout(800);
    ok(await page.locator('a.law').count() === 41, '「法則」タブに理論化学の定義・法則（41件）');
    await page.goto(U + '#law=ideal-gas-law'); await page.waitForTimeout(1000);
    ok(await page.locator('ol.derivation li.open').count() === 1, '法則のページ：導出は1段目だけ開いている');
    await page.click('#dall'); await page.waitForTimeout(200);
    ok(await page.locator('ol.derivation li:not(.open)').count() === 0 && await page.locator('.law-page .katex').count() > 5, 'すべて表示で導出が全部出る');
    await page.goto(U + '#law=boyle'); await page.waitForTimeout(800);
    ok((await page.locator('.law-page').innerText()).includes('この法則の根拠'), '実験から得た法則は根拠を出す');
    await page.goto(U + '#settings'); await page.waitForTimeout(600);
    await page.locator('.segment.theme button:has-text("ダーク")').click();
    ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'ダークモード');
    await page.goto(U + '#zukan=elements'); await page.waitForTimeout(1000);
    ok(await page.locator('#ptable .el').count() > 100, 'ダークモードでも図鑑が出る');
    await page.goto(U + '#map'); await page.waitForTimeout(600);
    ok((await page.locator('#view').innerText()).includes('定着度'), '定着度画面');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 3'. 暗記カード
  {
    const page = await newPage();
    await page.goto(U + '#cards'); await page.waitForTimeout(1200);
    ok(await page.locator('.deck-card').count() >= 15, `暗記：デッキが並ぶ（${await page.locator('.deck-card').count()}）`);
    await page.goto(U + '#study=flame'); await page.waitForTimeout(1000);
    ok(await page.locator('#grade').isHidden(), '暗記：答えを見るまで評価ボタンは出ない');
    await page.click('#flash'); await page.waitForTimeout(200);
    ok(await page.locator('.fback').isVisible() && await page.locator('#grade button').count() === 3, '暗記：タップで裏が出て、3つの評価ボタン');
    await page.click('#grade .g-again'); await page.waitForTimeout(200);
    for (let i = 0; i < 8; i++) { if (!(await page.locator('#flash').count())) break; await page.click('#flash'); await page.click('#grade .g-good'); await page.waitForTimeout(120); }
    ok((await page.locator('#view').innerText()).includes('おつかれさま'), '暗記：「もう一度」のカードももう一度出て、最後まで学習できる');
    const st = await LS(page);
    const ks = Object.keys(st.cards || {}).filter(k => k.startsWith('flame/'));
    ok(ks.length === 7 && ks.every(k => st.cards[k].box === 1 && st.cards[k].due > Date.now()), '暗記：記録がカードごとに残り、次は1日後');
    await page.goto(U + '#deck=flame'); await page.waitForTimeout(800);
    ok(await page.locator('.ctag.mid').count() === 7, '暗記：デッキの一覧で「学習中」になる');
    await page.goto(U + '#deck=laws'); await page.waitForTimeout(800);
    await page.locator('.deck-row summary').first().click(); await page.waitForTimeout(400);
    { const r = await page.locator('.deck-row').first().evaluate(d => ({ row: d.getBoundingClientRect().width, title: d.querySelector('.dr-title').getBoundingClientRect().width, band: getComputedStyle(d.querySelector('summary'), '::before').transform }));
      ok(r.title > r.row * 0.5, `暗記：開いたカードのタイトルが横に広がる（${Math.round(r.title)} / ${Math.round(r.row)} px）`); }
    await page.locator('.deck-row .linkbtn').first().click(); await page.waitForTimeout(1000);
    ok(page.url().includes('#law=') && await page.locator('.law-page').count() === 1, '暗記：「定義・法則」のカードから導出・根拠のページへ');
    await page.goto(U + '#cards'); await page.waitForTimeout(600);
    await page.check('#crev');
    await page.goto(U + '#study=constants'); await page.waitForTimeout(800);
    ok((await page.locator('.fface').innerText()).includes('10'), '暗記：裏から出す（値 → 名前）');
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    ok(await page.locator('.cards-teaser').count() === 1, '今日の画面に暗記カードの入口');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 4. 学習記録のある端末：CSV・続きに記録
  {
    const page = await newPage({ state: fixture });
    await page.goto(U + '#settings'); await page.waitForTimeout(1200);
    const dl = page.waitForEvent('download');
    await page.click('#csvall');
    const csv = fs.readFileSync(await (await dl).path(), 'utf8');
    ok(csv.split('\n').filter(l => l.trim()).length === fixture.log.length + 1, `CSV に記録 ${fixture.log.length}件がすべて出る`);
    await page.evaluate("__alchemia.open(['THE-MOL-001'])"); await page.waitForTimeout(1000);
    await conf(page);
    for (const [i, v] of ['0.1', '6e22', '2.24'].entries()) await page.locator('#inputs input').nth(i).fill(v);
    await page.click('#judge'); await page.waitForTimeout(600);
    ok((await page.locator('.verdict').innerText()).includes('完答'), '記録のある端末で解ける');
    const st = await LS(page);
    ok(Object.keys(fixture.pstat).every(k => st.pstat[k]), '前の復習状態がすべて残る');
    ok(st.log.length === fixture.log.length + 1, '学習記録が続きに足される');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 5. 一部の data/ だけ古い
  {
    const page = await newPage({ route: (p) => p.route('**/data/f-INO-08.json', async (r) => {
      const res = await r.fetch(); const d = await res.json(); d._meta = { dataVersion: 'old000000000' };
      await r.fulfill({ response: res, body: JSON.stringify(d) });
    }) });
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__alchemia.open(['INO-PPT-001'])"); await page.waitForTimeout(800);
    const b = page.locator('.banner');
    ok(await b.count() === 1 && (await b.innerText()).includes('data/f-INO-08.json'), '古い本文ファイルを読むと警告が出る');
    ok(await page.locator('#inputs input').count() > 0, '警告が出ても問題は解ける');
  }
  // 6. 検索・問題セット・共有リンク
  {
    const page = await newPage({ state: fixture });
    await page.goto(U + '#today'); await page.waitForTimeout(1500);
    ok(await page.locator('#sets .set-card').count() === 3, '今日の画面に問題セット3つ');
    await page.fill('#sq', '錯イオン'); await page.press('#sq', 'Enter'); await page.waitForTimeout(1200);
    ok(await page.locator('.res-row').count() >= 2, '検索できる');
    await page.goto(U + '#set=col-ions-start'); await page.waitForTimeout(1500);
    ok(page.url().endsWith('#today') && await page.locator('#conf button').count() === 3, '#set= のリンクで問題セットが始まる');
    await page.goto(U + '#ids=ORG-ARO-001'); await page.waitForTimeout(1500);
    ok((await page.locator('.chip').allInnerTexts()).some(t => t.includes('有機化学・芳香族化合物')), '#ids= のリンクで指定の問題が出る');
    await page.goto(U + '#today'); await page.waitForTimeout(800);
    ok(await page.locator('#conf button').count() === 3 || await page.locator('.hero').count() === 1, '今日の画面へ戻れる');
    ok(page.errors.length === 0, `ページのエラーなし ${page.errors}`);
  }
  // 7'. Service Worker：自分のキャッシュだけを管理し、同じドメインの他のアプリのキャッシュは消さない。オフラインでも問題・図鑑が使える
  {
    const page = await newPage({ sw: true });
    await page.goto(U + '#today');
    await page.evaluate(async () => { await (await caches.open('lemma-v0.9.0')).put('/x', new Response('lemma')); await (await caches.open('celestia-v0.5.0')).put('/y', new Response('c')); });
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
    await page.reload(); await page.waitForTimeout(1200);
    await page.evaluate("__alchemia.open(['INO-PPT-001'])"); await page.waitForTimeout(1500);
    await page.goto(U + '#zukan=organic'); await page.waitForTimeout(1500);
    await page.locator('.onode[data-c="ethanol"]').click(); await page.waitForTimeout(800);
    await page.evaluate("__alchemia.open(['THE-EQL-057'])"); await page.waitForTimeout(1500);
    await page.goto(U + '#calc'); await page.waitForTimeout(1500);
    const v = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8')).dataVersion;
    const keys = await page.evaluate(async () => caches.keys());
    ok(keys.includes('alchemia-data-' + v) && keys.includes('alchemia-v0.8.5'), `コード用とデータ用のキャッシュ ${keys}`);
    ok(keys.includes('lemma-v0.9.0') && keys.includes('celestia-v0.5.0'), '同じドメインの他のアプリのキャッシュを消さない');
    await page.context().setOffline(true);
    await page.goto(U + '#today'); await page.waitForTimeout(1200);
    await page.evaluate("__alchemia.open(['INO-PPT-001'])"); await page.waitForTimeout(1500);
    ok(await page.locator('#inputs input').count() === 3, 'オフラインでも開いた問題が解ける');
    await page.goto(U + '#zukan=organic'); await page.waitForTimeout(1500);
    await page.locator('.onode[data-c="ethanol"]').click(); await page.waitForTimeout(800);
    ok(await page.locator('#odetail .struct svg').count() === 1, 'オフラインでも図鑑（構造式）が使える');
    await page.goto(U + '#calc=stoich'); await page.waitForTimeout(1500);
    ok(await page.locator('.wb-final').count() === 1, 'オフラインでも計算ワークベンチが使える（一度開いたあと）');
    await page.goto(U + '#settings'); await page.waitForTimeout(600); await page.click('#amode [data-m="self"]'); await page.waitForTimeout(300);
    await page.evaluate("__alchemia.open(['THE-EQL-057'])"); await page.waitForTimeout(1500);
    await page.locator('#conf button').first().click(); await page.click('#reveal'); await page.waitForTimeout(1500);
    ok(await page.locator('#solbox .viz-body .cchart.viz > svg').count() === 2, 'オフラインでも計算して描く図（運動エネルギーの分布）が出る（図の部品は Service Worker が先に保存）');
    await page.goto(U + '#calc=thermo-eq/hess'); await page.waitForTimeout(1500);
    ok((await page.locator('.wb-final').innerText()).replace(/\u2212/g, '-').includes('-111'), 'オフラインでも v0.5 の熱化学のツール（ヘスの法則）が使える（Service Worker が先に保存）');
    await page.context().setOffline(false);
    fakeDataVersion = 'e2enewversion';
    await page.goto(U + '#today'); await page.waitForTimeout(1500);
    await page.evaluate(async () => fetch('data/index.json', { cache: 'no-cache' }));
    await page.waitForTimeout(500);
    const keys2 = await page.evaluate(async () => caches.keys());
    ok(keys2.includes('alchemia-data-e2enewversion') && !keys2.includes('alchemia-data-' + v) && keys2.includes('lemma-v0.9.0'), `データの版が変わると自分の古いデータ用キャッシュだけを消す ${keys2}`);
    fakeDataVersion = null;
  }
  // 7. アカウントと同期：2台の端末でログインすると記録が合わさる（にせ Supabase）
  {
    const login = async (page) => {
      await page.goto(U + '#settings'); await page.waitForTimeout(1500);
      await page.fill('#acct-email', 'me@example.com'); await page.click('#acct-send'); await page.waitForTimeout(500);
      await page.fill('#acct-code', '123456'); await page.click('#acct-verify'); await page.waitForTimeout(1500);
      // 端末とアカウントの両方に記録があるときは、合わせるかを聞かれる（Lemma v0.27 と同じ）
      page.asked = await page.locator('.chooser').count() > 0;
      if (page.asked) { await page.click('.chooser [data-k="merge"]'); await page.waitForTimeout(1500); }
    };
    const A = await newPage({ state: { ...fixture, log: fixture.log.slice(0, 25) } });
    await login(A);
    ok((await A.locator('#acct').innerText()).includes('Lemma と共通'), 'アカウントが Lemma と共通であることを表示');
    const B = await newPage({ state: { ...fixture, log: fixture.log.slice(20) } });
    await login(B);
    ok(!A.asked && B.asked, 'ログイン時：アカウントにも端末にも記録があるときだけ、合わせるかを聞く');
    const nB = (await LS(B)).log.length;
    ok(nB === fixture.log.length, `端末B：両方の端末の記録が合わさる（${nB}件）`);
    ok(await B.evaluate(() => !!localStorage.getItem('alchemia.auth') && !localStorage.getItem('lemma.auth')), 'ログイン情報は alchemia.auth に保存（Lemma と別）');
    ok([...mock.rows.values()][0] && mock.rows.size === 1, 'サーバーの表 alchemia_state に1行');
    const real = (es) => es.filter(e => !/status of 403/.test(e));
    ok(real(A.errors).length === 0 && real(B.errors).length === 0, `ページのエラーなし ${A.errors} ${B.errors}`);
  }
  // 8. Lemma v0.27 に合わせた学習の流れ：今日の学習・前回の続き・ブックマーク・解答の形式・類題・バックアップ・消去
  {
    mock.users.clear(); mock.rows.clear();
    const P = await newPage();
    await P.goto(U + '#today'); await P.waitForTimeout(1500);
    ok(await P.locator('.first-run #firstgo').count() === 1 && (await P.locator('h1').innerText()) === '今日', '初めて：「今日」と「まず8問」');
    await P.click('#firstgo'); await P.waitForTimeout(1500);
    ok((await P.locator('.why').innerText()).includes('はじめての演習'), '出題の理由を表示する');
    // 1問解いて中断 → 前回の続き
    await P.evaluate("__alchemia.open(['INO-GPR-007', 'INO-HAL-001', 'THE-MOL-001'])"); await P.waitForTimeout(1200);
    await P.click('#pmenu-btn'); await P.click('[data-bm="INO-GPR-007"]'); await P.waitForTimeout(200);
    ok(await P.locator('[data-bm="INO-GPR-007"].on').count() === 1 && await P.locator('.bm-star:not([hidden])').count() === 1, 'ブックマーク：問題画面の「⋯」から付けられ、上の段に ★ が出る');
    await P.click('#pmenu-btn');
    await P.locator('#conf button').first().click();
    await P.fill('#inputs input', 'NH3'); await P.click('#judge'); await P.waitForTimeout(800);
    ok((await P.locator('.conf-note').innerText()).includes('自信がないまま正解'), '自信なしで正解：早めに復習に出すと知らせる');
    const g = (await LS(P)).log.at(-1);
    ok(g.g === 2 && g.md === 'input', `自信なしの正解は「ヒントあり」と同じ評価（g=${g.g}）・答え方を記録`);
    ok(await P.locator('#similar').count() === 1, '解いたあとに「類題を1問追加」');
    await P.click('#similar'); await P.waitForTimeout(800);
    ok((await P.locator('#similar').innerText()).includes('追加しました'), '類題を次に差し込む');
    await P.click('#next'); await P.waitForTimeout(800);
    ok((await P.locator('.why').innerText()).includes('類題'), '類題には理由「類題」');
    await P.click('#quit'); await P.waitForTimeout(800);
    ok((await P.locator('#resume').innerText()).includes('4問の 2問目'), `中断すると「前回の続き」（${await P.locator('#resume').innerText()}）`);
    ok((await P.locator('#bmset').innerText()).includes('1問') && await P.locator('.goal').count() === 1, 'ホームに今日の目標とブックマーク');
    await P.click('#resume'); await P.waitForTimeout(1200);
    ok((await P.locator('.count').innerText()).startsWith('2 /'), '前回の続きから再開できる');
    await P.click('#quit'); await P.waitForTimeout(500);
    await P.click('#todaygo'); await P.waitForTimeout(1500);
    ok(await P.locator('.why').count() === 1, '今日の演習：出題の理由つき');
    await P.click('#quit'); await P.waitForTimeout(500);
    // 解答の形式：選択式（語句の欄が4択に）・自己採点
    await P.goto(U + '#settings'); await P.waitForTimeout(800);
    await P.click('#amode [data-m="choice"]'); await P.waitForTimeout(300);
    await P.evaluate("__alchemia.open(['INO-GPR-007'])"); await P.waitForTimeout(1200);
    ok(await P.locator('#inputs .ch-opt').count() === 4 && await P.locator('#inputs input').count() === 0, '選択式：語句・化学式の欄が4つの選択肢になる');
    await P.locator('#conf button').nth(2).click();
    await P.locator('#inputs .ch-opt').filter({ hasNotText: 'NH' }).first().click(); await P.click('#judge'); await P.waitForTimeout(800);
    ok(await P.locator('#inputs .ch-opt.right').count() === 1 && await P.locator('.verdict').count() === 1, '選択式：まちがえるとやり直しなしで答えを見せる');
    ok((await P.locator('.conf-note.warn').innerText()).includes('確実'), '「確実」で不正解：思い込みの確認を促す');
    ok((await LS(P)).log.at(-1).md === 'choice', '答え方（選択式）を記録');
    await P.goto(U + '#settings'); await P.waitForTimeout(800);
    await P.click('#amode [data-m="self"]'); await P.waitForTimeout(300);
    await P.evaluate("__alchemia.open(['INO-GPR-007'])"); await P.waitForTimeout(1200);
    ok(await P.locator('#inputs').count() === 0 && await P.locator('#reveal').count() === 1, '自己採点：入力欄なしで答え合わせ');
    await P.goto(U + '#settings'); await P.waitForTimeout(800);
    await P.click('#amode [data-m="input"]'); await P.waitForTimeout(300);
    // バックアップ：形式つきで書き出し → 別のファイルは断る → 置き換え → 控えから戻す
    const [exp] = await Promise.all([P.waitForEvent('download'), P.click('#exp')]);
    const bk = JSON.parse(fs.readFileSync(await exp.path(), 'utf8'));
    ok(bk.format === 'alchemia-backup' && bk.version === 1 && bk.schema === 3 && /^fnv1a32:/.test(bk.hash) && bk.state.log.length === 2, '書き出し：形式・版・確認用の値つきのバックアップ');
    await P.setInputFiles('#imp', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await P.waitForTimeout(400);
    ok((await P.locator('.toast').innerText()).includes('ALCHEMIA の学習記録のファイルではありません'), '読み込み：別のファイルは断る');
    await P.setInputFiles('#imp', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
    await P.waitForTimeout(400);
    await P.click('.chooser [data-k="replace"]'); await P.waitForTimeout(800);
    ok((await P.locator('.chooser').innerText()).includes('読み込みました'), '読み込み：結果（件数・点検）を表示する');
    await P.click('.chooser [data-k="ok"]'); await P.waitForTimeout(400);
    const st = await LS(P);
    ok(st.log.length === fixture.log.length && st.resetAt > 0 && st.schema === 3, `読み込み：v0.2 の記録を移行して置き換え、消した印が付く（${st.log.length}件）`);
    await P.goto(U + '#settings'); await P.waitForTimeout(800);
    ok(await P.locator('.snap-back').count() >= 1 && (await P.locator('.integrity summary').innerText()).includes('記録の点検'), '設定：記録の点検と自動の控えが見える');
    await P.click('.snap-back >> nth=0'); await P.waitForTimeout(300);
    await P.click('.chooser [data-k="replace"]'); await P.waitForTimeout(800);
    await P.click('.chooser [data-k="ok"]'); await P.waitForTimeout(400);
    ok((await LS(P)).log.length === bk.state.log.length, '控えの時点に戻せる');
    // 消去：控えを残してから消す
    await P.goto(U + '#settings'); await P.waitForTimeout(800);
    await P.click('#reset'); await P.waitForTimeout(300);
    await P.click('.chooser [data-k="all"]'); await P.waitForTimeout(800);
    const st2 = await LS(P);
    ok(st2.log.length === 0 && st2.resetAt > 0 && (await P.evaluate(() => JSON.parse(localStorage.getItem('alchemia.snap.v1')).length)) >= 1, '記録をすべて消す：消す前の記録は控えに残る');
    ok(P.errors.length === 0, `ページのエラーなし ${P.errors}`);
    // 壊れた記録は上書きせずに退避する
    const Q = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await Q.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('alchemia.v1', '{壊れた'); } });
    const q = await Q.newPage();
    await q.goto(U + '#today'); await q.waitForTimeout(1500);
    ok((await q.locator('.banner').innerText()).includes('読めませんでした') && await q.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('alchemia.v1.broken.'))), '読めない記録は退避して知らせる');
  }
  // 9. 計算ワークベンチ（v0.4）：目的から選ぶ・9 段の計算過程・条件を変えると更新・係数の自動決定・単位の換算・練習モード・記録・ほかの機能とのつながり
  {
    const W = await newPage();
    await W.goto(U + '#calc'); await W.waitForTimeout(1800);
    ok((await W.locator('h1').innerText()) === '何を求めたい？' && await W.locator('.wb-theme').count() === 12 && await W.locator('.tabbar a.on').innerText() === '計算', '計算ワークベンチ：目的から選ぶホーム（12 テーマ：物質量・気体・熱化学）');
    await W.goto(U + '#calc=stoich'); await W.waitForTimeout(1800);
    ok(await W.locator('.wb-report > .wb-final').count() === 1 && await W.locator('.wb-report > .wb-use').count() === 1 && await W.locator('.wb-fold[data-fold="steps"]:not([open])').count() === 1 && (await W.locator('.wb-fold[data-fold="why"] .wb-sec h3').allTextContents()).join('|').includes('公式が成り立つ理由'), '計算の報告：答え → 使う公式を先に、途中式と「条件・理由・単位」は折りたたみ');
    await W.click('.wb-fold[data-fold="steps"] > summary'); await W.waitForTimeout(200);
    ok(await W.locator('.wb-fold[data-fold="steps"] .wb-tex .katex').first().isVisible(), '「途中式を見る」を開くと途中式が見える');
    ok((await W.locator('.wb-final').innerText()).includes('限定反応物') && await W.locator('#wbchart svg').count() === 1 && await W.locator('.wb-tex .katex').count() >= 4, '過不足：限定反応物・反応表・グラフ');
    await W.fill('#wb-a1', '64'); await W.waitForTimeout(800);
    ok((await W.locator('.wb-final').innerText()).includes('36'), '条件を変えるとすぐに計算し直す（O2 64 g → H2 が限定、H2O 36 g）');
    await W.fill('#wb-eq', 'H2 + O2 -> H2O'); await W.waitForTimeout(800);
    ok((await W.locator('.wb-err').innerText()).includes('つり合っていません'), 'つり合わない反応式は計算せずに理由を出す');
    await W.click('#wbfix'); await W.waitForTimeout(800);
    ok((await W.inputValue('#wb-eq')) === '2H2 + O2 -> 2H2O' && await W.locator('.wb-final').count() === 1, '係数を自動で求めて計算できる');
    await W.selectOption('[data-preset="eq"]', { index: 1 }); await W.waitForTimeout(800);
    ok((await W.inputValue('#wb-eq')).includes('->'), '図鑑の反応式から選べる');
    // v0.5.4（G1・G2）：量の種類を選ぶ。水溶液は濃度 × 体積、反応する量を結果に出す
    await W.fill('#wb-eq', 'H2SO4 + 2NaOH -> Na2SO4 + 2H2O'); await W.waitForTimeout(600);
    await W.fill('#wb-a1', ''); await W.waitForTimeout(300);   // 前の操作で入れた値を消す（NaOH は量を与えない）
    ok(await W.locator('[data-key="a0k"][data-opt="mass"].on').count() === 1 && await W.locator('#wb-a0c').count() === 0, '量の種類：初めは質量（濃度の欄はない）');
    await W.fill('#wb-a0', '9.8'); await W.click('[data-key="a0k"][data-opt="soln"]'); await W.waitForTimeout(500);
    ok(await W.locator('#wb-a0c').count() === 1 && (await W.inputValue('#wb-a0')) === '', '水溶液を選ぶと濃度の欄が出て、質量で入れた値は消える');
    await W.fill('#wb-a0c', '0.10'); await W.fill('#wb-a0', '10.0'); await W.waitForTimeout(800);
    const g12 = await W.locator('.wb-final').innerText();
    ok(g12.includes('NaOH（必要量）') && (/2\.0\s*×\s*10/.test(g12.replace(/\n/g, ' ')) || g12.includes('0.0020')), `水溶液 0.10 mol/L × 10.0 mL から、NaOH の必要量 2.0 mmol（${g12.slice(0, 80).replace(/\n/g, ' ')}）`);
    await W.goto(U + '#calc=mole'); await W.waitForTimeout(1500);
    await W.fill('#wb-formula', 'O2'); await W.click('[data-key="kind"][data-opt="volume"]'); await W.waitForTimeout(400);
    await W.fill('#wb-q', '560'); await W.selectOption('[data-k="q@u"]', 'mL'); await W.waitForTimeout(800);
    ok((await W.locator('.wb-final').innerText()).includes('0.0250') && (await W.locator('.wb-fold[data-fold="steps"]').textContent()).includes('0.560'), '単位の換算：560 mL → 0.560 L → 0.0250 mol');
    ok((await LS(W)).calc.mole.u >= 1, '使った計算ツールを記録する');
    await W.fill('#wb-q', '-3'); await W.waitForTimeout(800);
    ok((await W.locator('.wb-err').innerText()).includes('負'), '負の量は受け付けない');
    // 練習モード：途中式を 1 段ずつ。正しい値で正解、まちがいはヒント、答えを見た段階を記録
    await W.goto(U + '#calc=dilute/dilute/practice?lv=0'); await W.waitForTimeout(1800);
    const pr = await W.locator('.wb-prompt').innerText();
    const [c1, v1, v2] = pr.match(/([\d.]+) mol\/L の溶液 ([\d.]+) mL に水を加えて ([\d.]+) mL/).slice(1).map(Number);
    await W.fill('#wbans', String(c1 * v1 / 1000 * 1000)); await W.click('#wbcheck'); await W.waitForTimeout(400);
    ok((await W.locator('#wbhint').innerText()).includes('10^3'), '練習：1000 倍のずれ（mL のまま）を知らせる');
    await W.fill('#wbans', String(c1 * v1 / 1000)); await W.click('#wbcheck'); await W.waitForTimeout(400);
    ok(await W.locator('.wb-asks li.mid').count() === 1, '練習：2 回目で正解した段階');
    await W.fill('#wbans', String(c1 * v1 / v2)); await W.click('#wbcheck'); await W.waitForTimeout(500);
    ok((await W.locator('.wb-pdone').innerText()).includes('つまずいた段階') && (await LS(W)).calc.dilute.n === 1 && (await LS(W)).calc.dilute.g[0] === 2, '練習の結果を記録し、つまずいた段階を示す');
    await W.click('#wbagain'); await W.waitForTimeout(500);
    await W.fill('#wbans', '999'); await W.click('#wbcheck'); await W.waitForTimeout(300);
    await W.click('#wbshow'); await W.waitForTimeout(300); await W.fill('#wbans', '999'); await W.click('#wbcheck'); await W.waitForTimeout(300); await W.click('#wbshow'); await W.waitForTimeout(400);
    ok((await LS(W)).calc.dilute.n === 2 && (await LS(W)).calc.dilute.g[1] === 1 && await W.locator('.wb-asks li.ng').count() === 2, '答えを見たら「解けず」として記録');
    // つながり：法則・暗記カード・関連問題・復習に追加・今日の画面・問題からワークベンチへ
    await W.goto(U + '#calc=conc'); await W.waitForTimeout(1500);
    ok(await W.locator('.wb-links a[href^="#law="]').count() >= 1 && await W.locator('.wb-links a[href^="#deck="]').count() >= 1 && await W.locator('.wb-prob').count() >= 5, 'テーマから法則の説明・暗記カード・関連問題へ');
    ok(await W.locator('.wb-tools a').count() === 2 && await W.locator('.wb-tech details').count() === 8 && await W.locator('.wb-levels li').count() === 6, '1 テーマに複数のツール・8 つの解き方の観点・6 段階の難易度');
    await W.click('.wb-fold[data-fold="links"] > summary'); await W.click('#wbmark'); await W.waitForTimeout(400);
    ok((await LS(W)).calc.conc.mark === true, '復習に追加できる');
    await W.goto(U + '#today'); await W.waitForTimeout(1500);
    ok((await W.locator('.calc-teaser[href="#calc"]').innerText()).includes('練習の復習'), '今日の画面に計算練習の復習');
    await W.goto(U + '#law=mole-def'); await W.waitForTimeout(1500);
    ok(await W.locator('#lawCalc a[href="#calc=mole"]').count() === 1, '法則のページから、その法則を使う計算へ');
    await W.goto(U + '#settings'); await W.waitForTimeout(600); await W.click('#amode [data-m="self"]'); await W.waitForTimeout(300);
    await W.evaluate("__alchemia.open(['THE-MOL-004'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(500);
    await W.click('#self [data-g="full"]'); await W.waitForTimeout(1200);
    ok(await W.locator('.calc-open[href="#calc=stoich/stoich?from=THE-MOL-004"]').count() === 1, '問題を解いたあと、対応する計算テーマへ（問題の数値を渡して）移れる');
    // Phase 1 段階 1：解説の補足（explain.json）。部品に分けた解説・AI 作成の表示・もとの解説の保持
    for (const [w, h] of [[390, 844], [1280, 900]]) for (const scheme of ['light', 'dark']) {
      await W.setViewportSize({ width: w, height: h }); await W.emulateMedia({ colorScheme: scheme });
      await W.evaluate("__alchemia.open(['THE-ACB-003'])"); await W.waitForTimeout(1500);
      await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(800);
      const xs = await W.evaluate(() => {
        const x = document.querySelector('#solbox .xp');
        if (!x) return null;
        return { sections: x.dataset.sections, ai: [...x.querySelectorAll('.xp-ai')].map(e => e.innerText), sol: (x.querySelector('.xp-sec.xp-steps .sol') || {}).innerText || '',
          katex: x.querySelectorAll('.katex').length, kerr: x.querySelectorAll('.katex-error').length, over: x.scrollWidth > x.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
          heads: [...x.querySelectorAll('.xp-sec > h4, .xp-sec > summary')].map(e => e.innerText.trim()), open: [...x.querySelectorAll('details.xp-sec')].filter(d => /検算|誤答の原因/.test(d.querySelector('summary').innerText)).map(d => d.open), calc: document.querySelectorAll('#solbox .calc-open').length,
          dup: [...document.querySelectorAll('#solbox .concept-box .chip')].filter(c => /中和の量的関係|酸・塩基と中和/.test(c.innerText)).length };
      });
      ok(xs && xs.sections === 'organize laws strategy graph steps check pitfalls advanced related', `${w}px・${scheme}：補足の部品が決まった順に出る（${xs && xs.sections}）`);
      ok(xs && xs.ai.length === 1 && xs.ai[0].includes('AI 作成') && xs.ai[0].includes('人の確認はまだ'), `${w}px・${scheme}：「AI 作成・人の確認はまだ」が 1 回`);
      ok(xs && xs.sol.includes('硫酸は 2 価'), `${w}px・${scheme}：もとの解説が「解き方」に出る`);
      ok(xs && xs.katex > 10 && xs.kerr === 0, `${w}px・${scheme}：補足の数式・化学式を KaTeX で描ける（${xs && xs.katex} 式）`);
      ok(xs && !xs.over, `${w}px・${scheme}：補足が横にはみ出さない`);
      ok(xs && xs.open.every(Boolean) && xs.heads.includes('検算') && xs.heads.includes('誤答の原因'), `${w}px・${scheme}：検算・誤答の原因は開いた状態`);
      ok(xs && xs.dup === 0, `${w}px・${scheme}：補足に出した法則・概念を、下の概念の欄で繰り返さない`);
      ok(xs && xs.calc === 0, `${w}px・${scheme}：酸・塩基の問題に計算ワークベンチの案内は出ない（A5 の判断のまま）`);
    }
    // Phase 2：計算して描く図（滴定曲線・運動エネルギーの分布）。幅・ライト/ダーク・色の対比・はみ出し・凡例と線の対応
    const shotDir = path.join(root, 'docs', 'phase2');
    fs.mkdirSync(shotDir, { recursive: true });
    for (const [w, h] of [[390, 844], [1280, 900]]) for (const scheme of ['light', 'dark']) for (const [pid, nSer, nPanels] of [['THE-ACB-003', 2, 1], ['THE-EQL-057', 2, 2]]) {
      await W.setViewportSize({ width: w, height: h }); await W.emulateMedia({ colorScheme: scheme });
      await W.evaluate(`__alchemia.open(['${pid}'])`); await W.waitForTimeout(1500);
      await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(1500);
      const v = await W.evaluate(() => {
        const body = document.querySelector('#solbox .viz-body');
        if (!body) return null;
        const svgs = [...body.querySelectorAll('.cchart.viz > svg')];
        // 色を [r, g, b, a]（0〜255、a は 0〜1）に。color(srgb …) の書き方にも対応
        const rgba = (c) => { const n = (c.match(/[\d.]+/g) || []).map(Number); if (/^color\(srgb/.test(c)) return [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1]; return [n[0], n[1], n[2], n[3] ?? 1]; };
        const rgb = (c) => rgba(c).slice(0, 3);
        const lum = (c) => { const a = rgb(c).map(x => x / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; };
        const card = getComputedStyle(document.querySelector('#solbox')).backgroundColor;
        // 実際に見える背景：半透明の背景を、不透明な祖先の背景に重ねた色
        const layers = []; for (let e = body; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 1) break; }
        if (!layers.length || layers.at(-1)[3] < 1) layers.push([255, 255, 255, 1]);
        let mix = layers.pop().slice(0, 3); while (layers.length) { const c = layers.pop(); mix = mix.map((v, i) => c[i] * c[3] + v * (1 - c[3])); }
        const bg = `rgb(${mix.map(Math.round).join(', ')})`;
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        const paths = [...body.querySelectorAll('path.ser')];
        const fs_ = [...body.querySelectorAll('.cchart.viz text.ax')].map(t => t.getBoundingClientRect().height);
        return {
          panels: svgs.length, series: svgs.map(s => s.querySelectorAll('path.ser').length),
          widthOK: svgs.every(s => Math.abs(+s.getAttribute('width') - body.clientWidth) <= 10 || body.clientWidth > 560),
          over: body.scrollWidth > body.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1, overWhat: [...document.querySelectorAll('#solbox *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).filter(e => ![...e.children].some(c => c.getBoundingClientRect().right >= e.getBoundingClientRect().right - 0.5 && c.getBoundingClientRect().right > innerWidth + 1) ).slice(0, 8).map(e => e.tagName + '.' + (e.className.baseVal ?? e.className) + ':' + Math.round(e.getBoundingClientRect().right) + ':' + (e.innerText || '').slice(0, 30).replace(/\s+/g, ' ')).join(' | ') + ' ### ' + [...body.querySelectorAll('*')].filter(e => !e.closest('.vtable table') && e.getBoundingClientRect().right > body.getBoundingClientRect().right + 1).slice(0, 4).map(e => e.tagName + '.' + e.className.baseVal + e.className + ':' + Math.round(e.getBoundingClientRect().right - body.getBoundingClientRect().right)).join(' '),
          minContrast: Math.min(...paths.map(p => ratio(getComputedStyle(p).stroke, bg))),
          textContrast: Math.min(...[...body.querySelectorAll('.cchart.viz text.ax, .cchart.viz text.axl')].map(t => ratio(getComputedStyle(t).fill, bg))),
          minText: Math.min(...fs_),
          dashes: paths.map(p => getComputedStyle(p).strokeDasharray), glyphDashes: [...body.querySelectorAll('.legend .lg line')].map(l => getComputedStyle(l).strokeDasharray),
          strokes: paths.map(p => getComputedStyle(p).stroke), glyphStrokes: [...body.querySelectorAll('.legend .lg line')].map(l => getComputedStyle(l).stroke),
          lowText: [...body.querySelectorAll('.cchart.viz text.ax, .cchart.viz text.axl')].filter(t => ratio(getComputedStyle(t).fill, bg) < 4.5).slice(0, 3).map(t => t.getAttribute('class') + ':' + getComputedStyle(t).fill + ' bg ' + bg).join(' / '), tbl: 'svgW ' + svgs.map(x => x.getAttribute('width')).join(',') + ' bodyW ' + body.clientWidth + ' sw ' + body.scrollWidth + ' doc ' + document.documentElement.scrollWidth + '/' + innerWidth + ' ' + [...body.querySelectorAll('.vtable table')].map(t => getComputedStyle(t).display + ' ' + t.clientWidth + '/' + t.scrollWidth + ' body ' + body.clientWidth).join(' '),
          table: body.querySelectorAll('.vtable tbody tr').length, note: (body.querySelector('.viz-note') || {}).innerText || '', bg,
        };
      });
      const tag = `${pid}・${w}px・${scheme}`;
      ok(v && v.panels === nPanels && v.series.every(n => n === nSer), `${tag}：図が描かれる（${v && v.panels} 枚・系列 ${v && v.series}）`);
      ok(v && v.widthOK && !v.over, `${tag}：図は枠の幅で描かれ、横にはみ出さない ${v && (v.over || !v.widthOK) ? v.overWhat + ' ' + v.tbl : ''}`);
      ok(v && v.minContrast >= 3, `${tag}：線と背景の対比 ${v && v.minContrast.toFixed(2)}:1（3:1 以上）`);
      ok(v && v.textContrast >= 4.5, `${tag}：軸の文字と背景の対比 ${v && v.textContrast.toFixed(2)}:1（4.5:1 以上）${v && v.textContrast < 4.5 ? v.lowText : ''}`);
      ok(v && v.minText >= 10, `${tag}：目盛りの文字の高さ ${v && v.minText.toFixed(1)}px（縮んで読めなくならない）`);
      ok(v && v.dashes.length === v.glyphDashes.length && v.glyphDashes.every((d, i) => d === v.dashes[i] && v.glyphStrokes[i] === v.strokes[i]), `${tag}：凡例の見本の線の種類・色が図の線と同じ`);
      ok(v && v.table >= 6 && v.note.length > 40, `${tag}：数値の表と計算条件の注がある`);
      if (w === 390 || w === 1280) await W.locator('#solbox .viz-body').first().screenshot({ path: path.join(shotDir, `${pid}-${w}-${scheme}.png`) });
    }
    // 酢酸の滴定（緩衝領域・半中和点）を同じ部品で描いた見本（報告書用のスクリーンショット）
    for (const scheme of ['light', 'dark']) {
      await W.setViewportSize({ width: 390, height: 844 }); await W.emulateMedia({ colorScheme: scheme });
      await W.evaluate(async () => {
        const { renderComponent } = await import('./js/viz/render.js');
        let d = document.querySelector('#vizdemo'); if (!d) { d = document.createElement('div'); d.id = 'vizdemo'; d.className = 'card'; d.style.cssText = 'padding:12px;margin:12px'; document.querySelector('main, body').prepend(d); }
        d.innerHTML = '<div class="viz-body">' + renderComponent('titration', { analyte: { name: 'CH_3COOH', label: 'CH_3COOH 0.100 mol/L・25.0 mL', C: 0.1, V: 25, steps: [{ key: 'CH3COOH' }] }, titrant: { name: 'NaOH', C: 0.1 }, Vmax: 50 }, 360).html + '</div>';
      });
      await W.locator('#vizdemo').screenshot({ path: path.join(shotDir, `acetic-390-${scheme}.png`) });
      await W.evaluate(() => document.querySelector('#vizdemo').remove());
    }
    await W.setViewportSize({ width: 390, height: 844 }); await W.emulateMedia({ colorScheme: 'light' });
    await W.evaluate("__alchemia.open(['THE-ACB-002'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(800);
    ok(await W.locator('#solbox .xp').count() === 0 && await W.locator('#solbox > .qhtml.sol').count() === 1, '補足の無い問題の解説は今までどおり');
    await W.evaluate("__alchemia.open(['INO-PPT-016'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(800);
    ok((await W.locator('#solbox .xp').getAttribute('data-sections')) === 'organize prereq strategy steps check pitfalls related' && (await W.locator('#solbox .xp-check').innerText()).includes('もれ・重なり'), 'INO-PPT-016：系統分析の補足（基礎知識・もれと重なりの検算）');
    await W.click('#solbox .xp-related a[href^="#zukan=ions/"]'); await W.waitForTimeout(1500);
    ok(W.url().includes('#zukan=ions/'), '補足の「関連」から図鑑へ移れる');
    // PC の広い画面：入力とグラフ（左）・計算過程（右）の 2 段組
    await W.setViewportSize({ width: 1280, height: 900 });
    await W.goto(U + '#calc=dilute'); await W.waitForTimeout(1500);
    const cols = await W.evaluate(() => getComputedStyle(document.querySelector('.wb-grid')).gridTemplateColumns.split(' ').length);
    ok(cols === 2, `PC では 2 段組（${cols}）`);
    await W.setViewportSize({ width: 390, height: 844 });
    await W.goto(U + '#calc=dilute'); await W.waitForTimeout(1200);
    const cols2 = await W.evaluate(() => getComputedStyle(document.querySelector('.wb-grid')).gridTemplateColumns.split(' ').length);
    const over = await W.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    ok(cols2 === 1 && !over, 'スマートフォンでは 1 段・横にはみ出さない');
    ok(W.errors.length === 0, `ページのエラーなし ${W.errors}`);
  }
  // 10. v0.5：気体・熱化学・問題の数値の受け渡し・選択の段・PC/スマートフォン・ライト/ダーク
  {
    const W = await newPage();
    await W.goto(U + '#calc'); await W.waitForTimeout(1800);
    const h2 = (await W.locator('.wb h2').allInnerTexts()).join('|');
    ok(h2.includes('気体') && h2.includes('熱化学') && !(await W.locator('.wb-later').innerText().catch(() => '')).includes('気体'), 'ホームに気体・熱化学の領域（「これから追加」から外れる）');
    // 気体の状態方程式：R の単位系を変えても同じ体積
    await W.goto(U + '#calc=gas-state/idealgas'); await W.waitForTimeout(1800);
    const v1 = await W.locator('.wb-final').innerText();
    await W.click('[data-key="sys"][data-opt="SI"]'); await W.waitForTimeout(800);
    const v2 = await W.locator('.wb-final').innerText();
    ok(v1.includes('12') && v2.includes('12') && (await W.locator('.wb-sec', { hasText: '単位の確認' }).textContent()).includes('m³'), 'PV=nRT：R を SI（m³）にしても 12 L（単位の確認に m³）');
    ok((await W.locator('.wb-sec', { hasText: '公式の適用条件' }).textContent()).includes('理想気体'), '公式の適用条件（理想気体）');
    await W.fill('#wb-T', '-300'); await W.waitForTimeout(800);
    ok((await W.locator('.wb-err').innerText()).includes('0 K'), '0 K より低い温度は計算せずに理由を出す');
    // 水上置換：水蒸気圧の表と出典、帯グラフ
    await W.goto(U + '#calc=gas-mix'); await W.waitForTimeout(1800);
    const wt = await W.locator('#wbout').textContent();
    ok(wt.includes('CRC') && wt.includes('補間') && await W.locator('#wbchart .seg').count() === 2, '水上置換：水蒸気圧（CRC の表・補間）と全圧の内訳のグラフ');
    ok((await W.locator('.wb-basics').textContent()).includes('飽和蒸気圧'), '基本の考え方');
    // 気体の反応と体積：体積の棒グラフ
    await W.goto(U + '#calc=gas-rxn'); await W.waitForTimeout(1800);
    ok((await W.locator('.wb-final').innerText()).includes('5.0') && (await W.locator('#wbchart').textContent()).includes('体積') && (await W.locator('.wb-warn').innerText()).includes('液体の水'), '体積比：反応後 5.0 mL・体積のグラフ・液体の水の注意');
    // ヘスの法則：エンタルピー図・発展の印・解き方の観点（導出・連立・検算）
    await W.goto(U + '#calc=thermo-eq/hess'); await W.waitForTimeout(1800);
    ok((await W.locator('.wb-final').innerText()).replace(/\u2212/g, '-').includes('-111') && await W.locator('#wbchart .lvl').count() === 2, 'ヘスの法則：−111 kJ とエンタルピー図');
    ok(await W.locator('.wb-basics .chip.adv').count() >= 1 && (await W.locator('.wb-tech summary').allTextContents()).join('|').includes('連立方程式で解く'), '発展の印・連立方程式の解き方');
    // 熱量：比熱の単位を誤ったときの注意（エラーと注意を分ける）
    await W.goto(U + '#calc=heat'); await W.waitForTimeout(1800);
    ok((await W.locator('.wb-final').innerText()).replace(/\u2212/g, '-').includes('-28'), '溶解エンタルピー −28 kJ/mol');
    await W.fill('#wb-c', '4200'); await W.waitForTimeout(800);
    ok(await W.locator('.wb-warn').count() >= 1 && await W.locator('.wb-err').count() === 0 && (await W.locator('.wb-warn').first().innerText()).includes('比熱'), 'ありえない比熱は「注意」（計算は止めない）');
    // 練習：何が一定かから法則を選ぶ（選択の段）→ 値を入れる。記録
    await W.goto(U + '#calc=gas-state/gaslaw/practice?lv=3'); await W.waitForTimeout(1800);
    ok(await W.locator('.wb-choice').count() === 5, '練習：法則を選ぶ段（5 つの法則）');
    // 問題文の状況から正しい法則を決め、まずわざと違う法則を選ぶ（乱数の問題でも必ず誤答の場合を確かめる）
    const lp = await W.locator('.wb-prompt').innerText();
    const right = /温度を保った/.test(lp) ? 'ボイル' : /体積は変わらない/.test(lp) ? '体積一定' : /大気圧のもと/.test(lp) ? 'シャルル' : /同じ温度・圧力/.test(lp) ? 'アボガドロ' : 'ボイル・シャルル';
    const opts = await W.locator('.wb-choice').allInnerTexts();
    const wrongIdx = opts.findIndex(o => !o.startsWith(right));
    await W.locator('.wb-choice').nth(wrongIdx).click(); await W.waitForTimeout(350);
    const wrongSeen = await W.locator('.wb-choice').count() === 5 && (await W.locator('#wbhint').innerText()).includes('一定');
    await W.locator('.wb-choice').nth(opts.findIndex(o => o.startsWith(right))).click(); await W.waitForTimeout(350);
    ok(wrongSeen && await W.locator('.wb-choice').count() === 0 && await W.locator('#wbans').count() === 1, '誤った法則には理由を示し、正しい法則を選ぶと次の段へ');
    await W.click('#wbshow').catch(async () => { await W.fill('#wbans', '1'); await W.click('#wbcheck'); await W.waitForTimeout(300); await W.click('#wbshow'); });
    await W.waitForTimeout(300);
    if (await W.locator('#wbshow').count()) { await W.fill('#wbans', '1'); await W.click('#wbcheck'); await W.waitForTimeout(300); await W.click('#wbshow'); await W.waitForTimeout(400); }
    ok((await LS(W)).calc.gaslaw && (await LS(W)).calc.gaslaw.n === 1, '気体の法則の練習を記録する');
    // 問題の数値の受け渡し：答えは渡さない
    await W.goto(U + '#settings'); await W.waitForTimeout(600); await W.click('#amode [data-m="self"]'); await W.waitForTimeout(300);
    await W.evaluate("__alchemia.open(['THE-GAS-001'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(500);
    await W.click('#self [data-g="full"]'); await W.waitForTimeout(1200);
    const href = await W.locator('.calc-open').getAttribute('href');
    ok(href === '#calc=gas-state/gaslaw?from=THE-GAS-001', `問題 → 計算ワークベンチ（気体の法則・問題 ID）${href}`);
    await W.click('.calc-open'); await W.waitForTimeout(2000);
    const fromTxt = await W.locator('#wbfrom').innerText();
    ok(await W.locator('[data-from]').count() === 3 && fromTxt.includes('温度一定') && !fromTxt.includes('0.50'), '問題文の数値 3 つと条件（答えの 0.50 L は出さない）');
    ok((await W.inputValue('#wb-P1')) === '' && await W.locator('.wb-final').count() === 0, '入力欄は空から（初期値の数値と混ざらない）');
    await W.click('[data-key="law"][data-opt="boyle"]'); await W.waitForTimeout(500);
    for (const k of [0, 1, 2]) { await W.locator('[data-from]').nth(k).click(); await W.waitForTimeout(400); }
    ok((await W.inputValue('#wb-P1')) === '1.0×10^5' && (await W.inputValue('#wb-V1')) === '2.0' && (await W.inputValue('#wb-P2')) === '4.0×10^5' && (await W.locator('.wb-final').innerText()).includes('0.50'), '数値を上から順に入れて計算できる（0.50 L）');
    await W.evaluate("__alchemia.open(['THE-THC-002'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(500);
    await W.click('#self [data-g="full"]'); await W.waitForTimeout(1200);
    await W.click('.calc-open'); await W.waitForTimeout(2000);
    for (let k = 0; k < 5; k++) { await W.locator('[data-from]').nth(k).click(); await W.waitForTimeout(400); }
    ok((await W.locator('.wb-final').innerText()).replace(/\u2212/g, '-').includes('-111'), 'THE-THC-002 の式と ΔH を入れると −111 kJ（ヘスの法則）');
    // v0.5.1：温度差（ΔT）の受け渡し・対応表（接続不要の問題）・ヘスの判断の 7 段
    await W.evaluate("__alchemia.open(['THE-THC-005'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal'); await W.waitForTimeout(500);
    await W.click('#self [data-g="full"]'); await W.waitForTimeout(1200);
    await W.click('.calc-open'); await W.waitForTimeout(2000);
    await W.click('[data-key="mode"][data-opt="rxn"]').catch(() => {}); await W.waitForTimeout(400);
    const chipsT = await W.locator('[data-from]').allInnerTexts();
    const dtIdx = chipsT.findIndex(t => t.includes('ΔT'));
    ok(dtIdx >= 0, `「6.7 K 上がった」を温度差 ΔT として並べる ${chipsT.join(' / ')}`);
    for (const [k, t] of chipsT.entries()) if (/100\s*g|4\.2|ΔT/.test(t)) { await W.locator('[data-from]').nth(k).click(); await W.waitForTimeout(400); }
    await W.fill('#wb-n', '0.050'); await W.selectOption('[data-k="n@u"]', 'mol'); await W.waitForTimeout(800);
    ok((await W.inputValue('#wb-dT')) === '6.7' && await W.locator('#wb-t1').count() === 0 && (await W.locator('.wb-final').innerText()).replace(/\u2212/g, '-').includes('-56'), 'ΔT は温度変化の欄へ（温度の欄には入れない）→ −56 kJ/mol');
    await W.evaluate("__alchemia.open(['THE-GAS-007'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal').catch(() => {}); await W.waitForTimeout(500);
    await W.locator('#self [data-g="full"], #check').first().click().catch(() => {}); await W.waitForTimeout(1200);
    ok((await W.locator('.calc-open').getAttribute('href')) === '#calc=gas-state/idealgas' && (await W.locator('.calc-open').innerText()).includes('考え方'), '概念の確認だけの問題（concept_only）は、数値を渡さずにツールの考え方へ');
    await W.evaluate("__alchemia.open(['THE-GAS-012'])"); await W.waitForTimeout(1500);
    await W.locator('#conf button').first().click(); await W.click('#reveal').catch(() => {}); await W.waitForTimeout(500);
    await W.locator('#self [data-g="full"], #check').first().click().catch(() => {}); await W.waitForTimeout(1200);
    ok(await W.locator('.calc-open').count() === 0, 'ツールで対応できない問題（unsupported：気液共存の等温線）には計算ボタンを出さない');
    // v0.5.2：問題文の原子量・R を使う（THE-THC-023：Mg = 24.3 → −468 kJ/mol）
    await W.goto(U + '#calc=heat/heat?from=THE-THC-023'); await W.waitForTimeout(2000);
    const c23 = await W.locator('[data-from]').allInnerTexts();
    ok(c23.some(t => t.includes('Mg=24.3')), `問題文の原子量を候補に並べる ${c23.join(' / ')}`);
    await W.locator('[data-from]').nth(c23.findIndex(t => t.includes('Mg=24.3'))).click(); await W.waitForTimeout(400);
    await W.click('[data-key="tmode"][data-opt="dT"]'); await W.waitForTimeout(400);
    await W.fill('#wb-m', '100'); await W.fill('#wb-c', '4.18'); await W.fill('#wb-dT', '11.2'); await W.fill('#wb-formula', 'Mg'); await W.fill('#wb-n', '0.243'); await W.selectOption('[data-k="n@u"]', 'g'); await W.waitForTimeout(900);
    ok((await W.inputValue('#wb-_aw')) === 'O=16.0, Mg=24.3' && (await W.locator('.wb-final').innerText()).replace(/\u2212/g, '-').includes('-468'), '原子量を問題文に合わせると正答（−468 kJ/mol）。既定の Mg = 24 では −462');
    await W.goto(U + '#calc=gas-state/idealgas?from=THE-GAS-003'); await W.waitForTimeout(2000);
    const c3 = await W.locator('[data-from]').allInnerTexts();
    await W.locator('[data-from]').nth(c3.findIndex(t => t.includes('気体定数'))).click(); await W.waitForTimeout(400);
    ok((await W.inputValue('#wb-Rc')) === '8.3×10^3', '問題文の R（8.3×10³）を候補から入れられる');
    await W.goto(U + '#calc=thermo-eq/hess'); await W.waitForTimeout(1800);
    const hn = await W.locator('#wbout').textContent();
    ok(['①', '④', '⑤', '⑦'].every(k => hn.includes(k)) && hn.includes('一致'), 'ヘスの法則：判断の 7 段（照合まで）');
    // PC・スマートフォン × ライト・ダーク：はみ出し・グラフ・数式
    for (const [w, h] of [[1280, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
      await W.setViewportSize({ width: w, height: h }); await W.emulateMedia({ colorScheme: scheme });
      for (const t of ['gas-mix', 'thermo-eq/hess', 'bond', 'gas-state/gaslaw']) {
        await W.goto(U + '#calc=' + t); await W.waitForTimeout(1100);
        const over = await W.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        const bad = await W.locator('#wbout .katex-error').count();
        ok(!over && bad === 0 && await W.locator('#wbchart svg').count() === 1, `${w}px・${scheme}：${t} がはみ出さず、数式とグラフが描ける`);
      }
      const bg = await W.evaluate(() => getComputedStyle(document.body).backgroundColor);
      ok(scheme === 'dark' ? !/255, 255, 255/.test(bg) : true, `${scheme} の背景 ${bg}`);
    }
    await W.emulateMedia({ colorScheme: 'light' });
    ok(W.errors.length === 0, `ページのエラーなし ${W.errors}`);
  }
  // 問題の内容の版（v0.8.3。Lemma v0.70.14 から移植）：作り直す前の問題を解いた記録は残すが、「済」・復習には使わない
  {
    const t0 = Date.UTC(2026, 10, 1);
    const st = { ...E2E_FRESH(), log: [{ p: 'INO-ALK-023', t: t0, g: 4 }, { p: 'THE-THC-001', t: t0 + 1000, g: 4 }],
      problems: { 'INO-ALK-023': { last: t0, n: 1 }, 'THE-THC-001': { last: t0 + 1000, n: 1 } }, pstat: {} };
    const R = await newPage({ state: st });
    await R.goto(U + '#ids=INO-ALK-023'); await R.waitForTimeout(1500);
    const note = await R.locator('.archived-note').innerText().catch(() => '');
    ok(note.includes('作り直しました') && note.includes('1回'), `改題した問題に、改題前の記録の注記が出る（${note.slice(0, 40)}）`);
    await R.goto(U + '#ids=THE-THC-001'); await R.waitForTimeout(1200);
    ok(await R.locator('.archived-note').count() === 0, '改題していない問題には注記が出ない');
    const csv = await R.evaluate(() => JSON.parse(localStorage.getItem('alchemia.v1')).log.length);
    ok(csv === 2, `改題前の記録は消えない（${csv}件）`);
    ok(R.errors.length === 0, `ページのエラーなし ${R.errors}`);
  }
  // v0.8.4：Lemma と同じ配置（PC は左の縦メニュー、iPad・スマホは下のタブ）と、解説の小問ごとの枠・答の枠
  {
    for (const [w, h, side] of [[1280, 800, true], [820, 1180, false], [390, 844, false]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block' });
      const L = await ctx.newPage();
      await L.goto(U + '#today'); await L.waitForTimeout(1200);
      const tb = await L.locator('.tabbar').boundingBox();
      const vw = await L.locator('.view').boundingBox();
      const over = await L.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      ok(side ? (tb.width === 200 && tb.x === 0 && vw.x >= 200 && vw.width <= 720) : (tb.y + tb.height >= h - 1 && vw.width <= 720), `${w}px：${side ? '左の縦メニューと 720px の本文' : '下のタブと本文'}（はみ出し ${over}px）`);
      ok(over === 0, `${w}px：横にはみ出さない`);
      await ctx.close();
    }
    const S = await newPage();
    await S.goto(U + '#ids=THE-MOL-015'); await S.waitForTimeout(1500);
    await S.locator('#conf button').first().click(); await S.click('#reveal'); await S.waitForTimeout(800);
    ok(await S.locator('.ans-callout .ans-tag').count() === 1 && await S.locator('.key-callout').count() === 1, '答え合わせのあと：答 → 核となる考え方（Lemma と同じ並び）');
    ok(await S.locator('#solbox .solsec').count() >= 4 && await S.locator('#solbox .ansrow').count() >= 2, '解説が小問ごとの枠に分かれ、答の枠がある');
    ok(await S.locator('#solbox .katex-error').count() === 0 && !(await S.locator('#solbox').innerText()).includes('□'), '解説の数式が描け、終わりの印は出さない');
    ok((await S.locator('#self button').allInnerTexts()).map(x => x.trim()).join() === '不正解,一部正解,完答', '振り返りのボタンの並びが Lemma と同じ');
    ok(S.errors.length === 0, `ページのエラーなし ${S.errors}`);
  }
  // v0.8.5：計算トレーニング（その場で作る問題・自動採点・ヒント3段・記録・自己ベスト）
  {
    const D = await newPage();
    await D.goto(U + '#today'); await D.waitForTimeout(1500);
    ok(await D.locator('#calcT a[href="#drill"]').count() === 1, 'ホームに計算トレーニングの入口');
    await D.goto(U + '#calc'); await D.waitForTimeout(1500);
    ok(await D.locator('.wb .drill-teaser[href="#drill"]').count() === 1, '計算ワークベンチに計算トレーニングの入口');
    await D.goto(U + '#drill'); await D.waitForTimeout(1200);
    ok(await D.locator('.drill-card').count() === 10, `分野のカードが10枚（${await D.locator('.drill-card').count()}）`);
    ok(await D.locator('.tabbar a.on').getAttribute('data-tab') === 'calc', '計算トレーニングは「計算」タブの中');
    await D.locator('#dsize').selectOption('5');
    await D.locator('.dband button[data-b="0"]').click(); await D.waitForTimeout(200);
    ok(await D.locator('.dband button.on').innerText() === '基礎', '難しさを選べる');
    await D.locator('.drill-card[data-t="mol"]').click(); await D.waitForTimeout(500);
    ok(await D.evaluate(() => document.body.classList.contains('immersive')), '解いている間は下のタブを隠す');
    const answer = async (f = 1) => D.evaluate(async (f) => {
      const el = document.querySelector('.drill'); const M = await import('/js/drill.js');
      const p = M.makeFromTemplate(el.dataset.tid, +el.dataset.seed);
      return p.exact ? String(p.v + (f === 1 ? 0 : 1)) : (p.v * f).toPrecision(p.sig);
    }, f);
    const lv = await D.locator('.dmeta .chip').innerText();
    ok(lv === '基礎', `選んだ難しさの問題（${lv}）`);
    // 1問目：正解 → 自動で次へ
    await D.fill('#dans', await answer()); await D.press('#dans', 'Enter'); await D.waitForTimeout(300);
    ok(await D.locator('#dfb .result.ok').count() === 1, '正しい値を入れると正解');
    await D.waitForTimeout(700);
    ok((await D.locator('.count').innerText()).startsWith('2'), '正解のあとは自動で次の問題');
    // 2問目：不正解 → 答えと立式が出る
    await D.fill('#dans', await answer(1.3)); await D.click('#dgo'); await D.waitForTimeout(300);
    ok(await D.locator('#dfb .result.ng').count() === 1 && await D.locator('#dfb .ans-callout').count() === 1, '違う値は不正解で、答えが出る');
    await D.click('#dnext'); await D.waitForTimeout(300);
    // 3問目：ヒントを3段開いて、答えを見る
    for (let k = 0; k < 3; k++) { await D.click('#dhint'); await D.waitForTimeout(120); }
    ok(await D.locator('.dhint').count() === 3 && (await D.locator('#dhint').innerText()).includes('答えを見る'), 'ヒントは3段（着眼点・使う関係・立式）');
    ok(await D.locator('.dhint .katex-error').count() === 0, 'ヒントの数式が描ける');
    await D.click('#dhint'); await D.waitForTimeout(300);
    ok((await D.locator('#dfb').innerText()).includes('答えを見ました'), '4回目で答えを見る（不正解として記録）');
    await D.click('#dnext'); await D.waitForTimeout(300);
    // 4問目：読めない入力は記録せず、書き方を知らせる → 正解
    await D.fill('#dans', 'abc'); await D.click('#dgo'); await D.waitForTimeout(200);
    ok(await D.locator('#dfb .inline-err').count() === 1 && await D.locator('#dgo').count() === 1, '読めない入力は不正解にしない');
    await D.fill('#dans', await answer()); await D.click('#dgo'); await D.waitForTimeout(1000);
    // 5問目：正解
    await D.fill('#dans', await answer()); await D.click('#dgo'); await D.waitForTimeout(1100);
    ok((await D.locator('h1').innerText()).includes('3 / 5'), `結果：3 / 5 正解（${await D.locator('h1').innerText()}）`);
    ok(await D.locator('.drows li').count() === 5 && await D.locator('.drows li.ng').count() === 2, '結果の一覧（5問・不正解2問）');
    ok(await D.locator('.view .katex-error').count() === 0, '結果の数式が描ける');
    const st = await D.evaluate(() => JSON.parse(localStorage.getItem('alchemia.v1')).drill);
    ok(st && st.log.length === 5 && st.log.filter(e => e.ok).length === 3 && st.log.some(e => e.h === 4) && st.best['mol@0'] && st.best['mol@0'].ok === 3, `計算の記録と自己ベストを保存（${JSON.stringify(st && st.best)}）`);
    ok(!(await D.evaluate(() => document.body.classList.contains('immersive'))), '結果の画面では下のタブを戻す');
    await D.click('#dhome'); await D.waitForTimeout(300);
    ok((await D.locator('.drill-card[data-t="mol"] small').innerText()).includes('ベスト 3/5'), 'カードに自己ベスト');
    ok(D.errors.length === 0, `ページのエラーなし ${D.errors}`);
    for (const [w, h] of [[1280, 800], [820, 1180], [390, 844]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block' });
      const P = await ctx.newPage();
      await P.goto(U + '#drill'); await P.waitForTimeout(1200);
      const o1 = await P.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await P.locator('.drill-card[data-t="mix"]').click(); await P.waitForTimeout(500);
      let o2 = 0;
      for (let k = 0; k < 3; k++) { await P.click('#dhint'); await P.waitForTimeout(100); }
      o2 = await P.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      ok(o1 === 0 && o2 === 0, `${w}px：計算トレーニングが横にはみ出さない（${o1}, ${o2}）`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`e2e: ${pass} 件 OK${fail ? `、${fail} 件失敗` : ''}`);
process.exitCode = fail ? 1 : 0;
