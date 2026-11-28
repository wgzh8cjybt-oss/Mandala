// Premium-подписка: клиентская часть (карточка в штабе, окно управления, экран-замок аналитики, покупка, отключение).
// Сервер здесь — ИМИТАЦИЯ (перехват запросов браузера); настоящий Telegram, настоящая оплата и продления не проверяются.
// Серверная логика (платежи, продления, возвраты, права) проверена отдельно: mandala-shop → npm test (test/premium.test.js).
const { launch, URL: APP } = require('./lib.cjs');
const fs = require('fs');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const BASE = 'http://localhost:8765';
const SHOTS = __dirname + '/shots';
if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS);
const DAY = 86400e3;

const TG = uid => `(() => {
  window.__inv = []; 
  window.Telegram = { WebApp: { initData: 'query_id=mock&user=%7B%22id%22%3A${uid}%7D&hash=mock', initDataUnsafe: { user: { id: ${uid} } }, platform: 'ios', version: '8.0', isVersionAtLeast: v => parseFloat(v) <= 8.0,
    ready() {}, expand() {}, disableVerticalSwipes() {}, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, onEvent() {},
    BackButton: { onClick() {}, show() {}, hide() {} }, HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} },
    openInvoice(link, cb) { window.__inv.push(link); fetch('/api/__pay', { method: 'POST' }).then(() => setTimeout(() => cb('paid'), 30)); } } };
})();`;

function fakeServer(o) {
  o = o || {};
  const st = { calls: [], gate: o.gate || 'premium', sub: o.sub || 'none', until: o.until || 0, renewals: o.renewals || 0, orders: [], resumeFail: false, down: false, etag: 1 };
  const json = (route, obj, status) => route.fulfill({ status: status || 200, contentType: 'application/json', body: JSON.stringify(obj) });
  const live = () => (st.sub === 'active' || st.sub === 'canceled') && st.until > Date.now();
  const P0 = () => {
    const a = live();
    return { feature: 'analytics_premium', product_id: 'premium_30', price_stars: 150, period_days: 30, purchasable: !a, analytics_gate: st.gate === 'premium',
      active: a, status: a ? st.sub : (st.sub === 'active' || st.sub === 'canceled' ? 'expired' : st.sub), until: st.until || null, started_at: st.until ? st.until - 30 * DAY : null, renewals: st.renewals, amount: 150,
      auto_renew: a && st.sub === 'active', can_cancel: a && st.sub === 'active', can_resume: a && st.sub === 'canceled' };
  };
  const shop = () => ({ enabled: true, bot_username: 'mandala_bot', analytics_access: st.gate });
  const rights = () => ({ slots: { extra: 0, total: 1, max: 12 }, items: [], consumables: [], etag: 'e' + st.etag, premium: P() });
  st.P = P0;
  const P = () => st.P();
  st.handler = async route => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname, m = req.method();
    st.calls.push(m + ' ' + path);
    const body = () => { try { return JSON.parse(req.postData() || '{}'); } catch (e) { return {}; } };
    if (st.down) return route.abort('failed');
    if (path === '/api/health') return json(route, { ok: true, time: Date.now() });
    if (path === '/api/catalog') return json(route, { ok: true, shop: shop(), categories: [], products: [], authenticated: true });
    if (path === '/api/me') return json(route, { ok: true, user: { id: 42 }, rights: rights(), terms: { version: 1, accepted: true }, shop: shop() });
    if (path === '/api/premium' && m === 'GET') return json(route, { ok: true, premium: P(), shop: shop() });
    if (path === '/api/premium/cancel' && m === 'POST') {
      if (!live() || st.sub !== 'active') return json(route, { ok: false, error: { code: 'already_canceled', message: 'Автопродление уже отключено.' } }, 409);
      st.sub = 'canceled'; st.etag++; return json(route, { ok: true, premium: P() });
    }
    if (path === '/api/premium/resume' && m === 'POST') {
      if (st.resumeFail) return json(route, { ok: false, error: { code: 'telegram_rejected', message: 'Не удалось возобновить автопродление. Если вы отключили подписку в самом Telegram, возобновите её там: Настройки → Звёзды → Подписки.' } }, 502);
      st.sub = 'active'; st.etag++; return json(route, { ok: true, premium: P() });
    }
    if (path === '/api/orders' && m === 'POST') {
      const b = body(); st.orders.push(b);
      if (b.product_id !== 'premium_30') return json(route, { ok: false, error: { code: 'not_found', message: 'Товар не найден.' } }, 404);
      return json(route, { ok: true, order: { id: 'o_prem1', product_id: 'premium_30', status: 'pending', amount: 150, invoice_link: 'https://t.me/$mockinv1' } });
    }
    if (path === '/api/__pay') { st.sub = 'active'; st.until = Date.now() + 30 * DAY; st.etag++; return json(route, { ok: true }); }
    if (path === '/api/orders/o_prem1') return json(route, { ok: true, order: { id: 'o_prem1', status: st.sub === 'active' ? 'paid' : 'pending' }, ...(st.sub === 'active' ? { rights: rights() } : {}) });
    return json(route, { ok: false, error: { code: 'not_found', message: 'нет маршрута' } }, 404);
  };
  return st;
}

async function device(o) {
  o = o || {};
  const h = await launch({ dsf: 1, init: o.uid ? TG(o.uid) : undefined, storage: o.storage });
  if (o.server) {
    await h.page.route(BASE + '/api/**', o.server.handler);
    await h.page.route(APP, async route => { const r = await route.fetch(); let b = await r.text(); b = b.replace('</head>', '<meta name="shop-api" content="' + BASE + '"></head>'); route.fulfill({ response: r, body: b }); });
  }
  await h.page.goto(APP); await h.page.waitForTimeout(1500);
  await h.page.evaluate(() => { while (Modal.closeTop()); });
  return h;
}
const tab = async (p, t) => { await p.click('#nav [data-tab="' + t + '"]'); await p.waitForTimeout(300); };
const hasCard = p => p.evaluate(() => !!document.querySelector('#hqScroll [data-act="prem-open"]'));
const anLocked = p => p.evaluate(() => !!document.querySelector('#anScroll .prem-lock'));
const anOpen = p => p.evaluate(() => !!document.querySelector('#anScroll .an-heroCard'));
const win = p => p.evaluate(() => { const m = document.querySelector('#premBody'); return m ? m.innerText.replace(/\s+/g, ' ') : ''; });
const click = (p, sel) => p.evaluate(s => { const b = document.querySelector(s); if (b) b.click(); return !!b; }, sel);
const openWin = async p => { await p.evaluate(() => Prem.open()); await p.waitForTimeout(500); };
const confirmYes = async p => { await p.waitForTimeout(300); const r = await p.evaluate(() => { const b = document.querySelector('[data-r="1"]'); const m = b && b.parentElement.previousElementSibling; return m ? m.innerText : ''; }); await click(p, '[data-r="1"]'); return r; };
const errs = d => d.errors.filter(e => !/404|Failed to load resource|net::ERR/.test(e));

(async () => {
  /* ---------- A. обычный браузер, сервера нет: ни карточки, ни замка, ни запросов ---------- */
  let d = await device({});
  let p = d.page;
  await tab(p, 'hq');
  ok('A: no server → no Premium card in HQ (no dead buttons)', !(await hasCard(p)));
  await tab(p, 'analytics');
  ok('A: analytics is open (nothing to sell without a server)', await anOpen(p) && !(await anLocked(p)));
  ok('A: Prem is idle and not locked', await p.evaluate(() => Prem.snapshot().locked === false && Prem.get() === null));
  await d.browser.close();

  /* ---------- B. сервер подключён, аналитика открыта всем: Premium не продаётся ---------- */
  let sv = fakeServer({ gate: 'free' });
  d = await device({ uid: 42, server: sv }); p = d.page;
  await tab(p, 'hq');
  ok('B: gate off and no subscription → no Premium card', !(await hasCard(p)));
  await tab(p, 'analytics');
  ok('B: analytics open for everyone', await anOpen(p) && !(await anLocked(p)));
  await openWin(p);
  let t = await win(p);
  ok('B: the window says analytics is open to everyone and has no buy button', /аналитика открыта всем/i.test(t) && !(await p.evaluate(() => !!document.querySelector('#premBody [data-a="buy"]'))), t);
  ok('B: nothing was ordered', sv.orders.length === 0);
  await d.browser.close();

  /* ---------- C. платная аналитика, подписки нет: замок, окно, покупка ---------- */
  sv = fakeServer({ gate: 'premium' });
  d = await device({ uid: 42, server: sv }); p = d.page;
  await tab(p, 'hq');
  ok('C: HQ shows the Premium card', await hasCard(p));
  ok('C: the card comes right before «Напоминания»', await p.evaluate(() => { const c = [...document.querySelectorAll('#hqScroll .g-card')].map(x => (x.querySelector('h3,.title,b') || x).textContent.trim()); const i = c.findIndex(x => /Premium/.test(x)), j = c.findIndex(x => /Напоминания/.test(x)); return i >= 0 && j === i + 1; }));
  await tab(p, 'analytics');
  ok('C: analytics shows the lock instead of the data', await anLocked(p) && !(await anOpen(p)));
  t = await p.evaluate(() => document.querySelector('#anScroll').innerText.replace(/\s+/g, ' '));
  ok('C: lock states price and period, marks the sample as not yours, says the rest stays free', /150 Stars за 30 дней/.test(t) && /Пример оформления, цифры не ваши/.test(t) && /остаются бесплатными/.test(t), t);
  ok('C: lock lists only real analytics sections', /Прогноз/.test(t) && /Соблюдение сроков/.test(t) && !/Success Score/i.test(t));
  await p.screenshot({ path: SHOTS + '/prem-lock.png' });
  await click(p, '#anScroll [data-act="prem-open"]'); await p.waitForTimeout(500);
  t = await win(p);
  ok('C: window shows status, included features, terms with the Telegram path for cancelling', /Premium не подключён/.test(t) && /Что входит/i.test(t) && /Настройки → Звёзды → Подписки/.test(t) && /каждые 30 дней/.test(t), t);
  ok('C: the buy button states the price', /Подключить за 150 Stars/i.test(t));
  await p.screenshot({ path: SHOTS + '/prem-window-none.png' });
  await click(p, '#premBody [data-a="buy"]');
  const cmsg = await confirmYes(p);
  ok('C: the confirmation explains recurring charge and how to cancel', /150 Stars каждые 30 дней/.test(cmsg) && /Настройки → Звёзды → Подписки/.test(cmsg) && /до конца оплаченного периода/.test(cmsg), cmsg);
  await p.waitForTimeout(2500);
  ok('C: exactly one order for premium_30 was created', sv.orders.length === 1 && sv.orders[0].product_id === 'premium_30', sv.orders);
  ok('C: the Telegram payment window was opened with the invoice link from the server', await p.evaluate(() => window.__inv.length === 1 && window.__inv[0] === 'https://t.me/$mockinv1'));
  t = await win(p);
  ok('C: after the server confirmed payment the window shows active Premium with a date', /Premium активен/.test(t) && /Действует до/.test(t) && /Отключить автопродление/i.test(t), t);
  await p.evaluate(() => { while (Modal.closeTop()); });
  await tab(p, 'analytics');
  ok('C: analytics is unlocked after payment', await anOpen(p) && !(await anLocked(p)));
  await tab(p, 'hq');
  ok('C: the HQ card now shows the end date', await p.evaluate(() => { const c = [...document.querySelectorAll('#hqScroll .g-card')].find(x => /Premium/.test(x.textContent) && x.querySelector('[data-act="prem-open"]')); return !!c && /Следующее списание/.test(c.textContent); }));
  ok('C: the client never granted anything itself (only ordered and read state)', sv.calls.every(c => !/grant|claim.*premium/.test(c)));

  /* ---------- D. отключение и возобновление автопродления ---------- */
  await openWin(p);
  await click(p, '#premBody [data-a="cancel"]');
  const cm2 = await confirmYes(p);
  ok('D: cancel asks first and says access lasts until the end date', /будет действовать до/.test(cm2) && /Stars больше не спишутся/.test(cm2), cm2);
  await p.waitForTimeout(500);
  ok('D: POST /api/premium/cancel was sent', sv.calls.includes('POST /api/premium/cancel'));
  t = await win(p);
  ok('D: window shows «Автопродление отключено», access date and the resume button', /Автопродление отключено/.test(t) && /Включить автопродление/i.test(t) && /включить её можно только там/.test(t), t);
  await p.screenshot({ path: SHOTS + '/prem-window-canceled.png' });
  await p.evaluate(() => { while (Modal.closeTop()); });
  await tab(p, 'analytics');
  ok('D: canceled but paid period still open → analytics stays unlocked', await anOpen(p));
  await openWin(p);
  sv.resumeFail = true;
  await click(p, '#premBody [data-a="resume"]'); await confirmYes(p); await p.waitForTimeout(600);
  t = await win(p);
  ok('D: if the server refuses to resume (cancelled inside Telegram) the window shows the hint and keeps the state', /Настройки → Звёзды → Подписки/.test(t) && /Автопродление отключено/.test(t) && /Включить автопродление/i.test(t), t);
  sv.resumeFail = false;
  await click(p, '#premBody [data-a="resume"]'); await confirmYes(p); await p.waitForTimeout(600);
  t = await win(p);
  ok('D: resume works when the server allows it', /Premium активен/.test(t) && /Отключить автопродление/i.test(t), t);
  ok('D: no page errors', errs(d).length === 0, errs(d));
  await d.browser.close();

  /* ---------- E. подписка закончилась: замок возвращается ---------- */
  sv = fakeServer({ gate: 'premium', sub: 'active', until: Date.now() - 2 * DAY, renewals: 2 });
  d = await device({ uid: 42, server: sv }); p = d.page;
  await tab(p, 'analytics');
  ok('E: expired subscription → locked', await anLocked(p));
  await openWin(p);
  t = await win(p);
  ok('E: window says Premium ended and offers to reconnect', /Premium закончился/.test(t) && /Подключить за 150 Stars/i.test(t), t);
  await d.browser.close();

  /* ---------- F. клиент не доверяет «active» с датой в прошлом ---------- */
  sv = fakeServer({ gate: 'premium', sub: 'active', until: Date.now() + 5 * DAY });
  const origP = sv.P;
  sv.P = () => ({ ...origP(), active: true, status: 'active', until: Date.now() - 1000, can_cancel: true });
  d = await device({ uid: 42, server: sv }); p = d.page;
  await tab(p, 'analytics');
  ok('F: a stale "active" whose end date has passed does not unlock analytics', await anLocked(p));
  await d.browser.close();

  /* ---------- G. связь пропала: последнее известное состояние сохраняется, но срок проверяется по часам ---------- */
  sv = fakeServer({ gate: 'premium', sub: 'active', until: Date.now() + 10 * DAY });
  d = await device({ uid: 42, server: sv }); p = d.page;
  await tab(p, 'analytics');
  ok('G: active subscription → analytics open', await anOpen(p));
  sv.down = true;
  await p.reload(); await p.waitForTimeout(1800);
  await tab(p, 'analytics');
  ok('G: offline restart with a cached active subscription → still open until the end date', await anOpen(p) && !(await anLocked(p)));
  await tab(p, 'hq');
  ok('G: offline the card is still there and shows the last known state', await hasCard(p));
  await openWin(p);
  t = await win(p);
  ok('G: offline window says the server is unavailable and shows the last known state', /Сервер сейчас недоступен/.test(t) && /Premium активен/.test(t), t);
  await d.browser.close();

  /* ---------- H. Telegram без сервера-магазина: честное сообщение, без запросов ---------- */
  d = await device({ uid: 42 }); p = d.page;
  await tab(p, 'hq');
  ok('H: Telegram but no shop server → no card', !(await hasCard(p)));
  await d.browser.close();

  console.log('\npremium client: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
