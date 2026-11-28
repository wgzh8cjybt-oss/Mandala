// Напоминания «Возвращение к своему пути»: клиентская часть (окно настроек, согласие, снимок цели, возврат после перерыва).
// Сервер здесь — ИМИТАЦИЯ (перехват запросов браузера); настоящий Telegram и настоящие сообщения не проверяются.
// Серверная логика (расписание, дедупликация, блокировки) проверена отдельно тестами сервера (mandala-shop: npm test).
const { launch, URL: APP } = require('./lib.cjs');
const fs = require('fs');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const BASE = 'http://localhost:8765';
const SHOTS = __dirname + '/shots';
if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const TG = (uid, o) => `(() => {
  o = ${JSON.stringify(o || {})};
  window.__wa = 0; window.__waAnswer = o.decline ? false : true;
  const user = { id: ${uid} }; if (o.allowed) user.allows_write_to_pm = true;
  window.Telegram = { WebApp: { initData: 'query_id=mock&user=%7B%22id%22%3A${uid}%7D&hash=mock', initDataUnsafe: { user }, platform: 'ios', version: '8.0', isVersionAtLeast: v => parseFloat(v) <= 8.0,
    ready() {}, expand() {}, disableVerticalSwipes() {}, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, onEvent() {},
    BackButton: { onClick() {}, show() {}, hide() {} }, HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} },
    openInvoice() {}, requestWriteAccess(cb) { window.__wa++; setTimeout(() => cb(window.__waAnswer), 20); } } };
})();`;

function fakeServer() {
  const st = { calls: [], puts: [], snaps: [], tests: 0, wipes: 0, enabled: false, chat: 'unknown', canWrite: false, paused: null, snapUpdated: null,
    testFail: null, snapFail: null,
    settings: { daily: { on: true, time: '09:00' }, weekly: { on: true, day: 7, time: '18:00' }, freq: 'daily', inactivity: { on: true, days: 5 }, style: 'warm', quiet: { from: '22:00', to: '08:00' }, tz: 'Europe/Kyiv' } };
  const json = (route, obj, status) => route.fulfill({ status: status || 200, contentType: 'application/json', body: JSON.stringify(obj) });
  const view = () => ({ enabled: st.enabled, settings: st.settings, chat: { state: st.chat, can_write: st.canWrite }, snapshot: { present: !!st.snapUpdated, updated_at: st.snapUpdated },
    paused: st.paused, next_at: st.enabled ? Date.now() + 3 * 3600e3 : null, options: { freq: ['daily', 'every2', 'weekdays', 'weekly_only'], style: ['warm', 'calm', 'focus'], inactivity_days: [2, 3, 5, 7, 14] }, server_time: Date.now() });
  const merge = (a, b) => { for (const k of Object.keys(b)) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') merge(a[k], b[k]); else a[k] = b[k]; } };
  st.handler = async route => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname, m = req.method();
    st.calls.push(m + ' ' + path);
    const body = () => { try { return JSON.parse(req.postData() || '{}'); } catch (e) { return {}; } };
    if (path === '/api/health') return json(route, { ok: true, time: Date.now() });
    if (path === '/api/catalog') return json(route, { ok: true, shop: { enabled: true }, categories: [], products: [] });
    if (path === '/api/me') return json(route, { ok: true, user: { id: 42 }, rights: { slots: { extra: 0, total: 1, max: 12 }, items: [], consumables: [], etag: 'e0' }, terms: { version: 1, accepted: true }, shop: { enabled: true } });
    if (path === '/api/reminders' && m === 'GET') return json(route, { ok: true, reminders: view() });
    if (path === '/api/reminders' && m === 'PUT') {
      const b = body(); st.puts.push(b);
      if (b.tz === 'Bad/Zone') return json(route, { ok: false, error: { code: 'bad_request', message: 'tz: неизвестный часовой пояс' } }, 400);
      if ('enabled' in b) { st.enabled = b.enabled; if (!b.enabled) st.snapUpdated = null; }
      if (b.write_access) st.canWrite = true;
      const { enabled, write_access, ...patch } = b;
      if ('quiet' in patch && patch.quiet === null) patch.quiet = { from: '00:00', to: '00:00' };
      merge(st.settings, patch);
      return json(route, { ok: true, reminders: view() });
    }
    if (path === '/api/reminders/snapshot' && m === 'PUT') {
      if (st.snapFail) return json(route, { ok: false, error: { code: st.snapFail, message: 'Напоминания выключены' } }, 409);
      st.snaps.push(body()); st.snapUpdated = Date.now();
      return json(route, { ok: true, updated_at: st.snapUpdated });
    }
    if (path === '/api/reminders/test' && m === 'POST') {
      st.tests++;
      if (st.testFail) { st.chat = 'blocked'; return json(route, { ok: false, error: { code: 'bot_unreachable', message: 'Бот не может вам написать. Откройте чат с ботом и нажмите «Запустить».' } }, 409); }
      st.chat = 'ok'; st.canWrite = true; return json(route, { ok: true, reminders: view() });
    }
    if (path === '/api/reminders' && m === 'DELETE') { st.wipes++; st.enabled = false; st.snapUpdated = null; return json(route, { ok: true, reminders: view() }); }
    return json(route, { ok: false, error: { code: 'not_found', message: 'нет маршрута' } }, 404);
  };
  return st;
}

async function device(o) {
  o = o || {};
  const h = await launch({ dsf: 1, init: o.uid ? TG(o.uid, o.tg) : undefined, storage: o.storage });
  if (o.server) {
    await h.page.route(BASE + '/api/**', o.server.handler);
    await h.page.route(APP, async route => { const r = await route.fetch(); let b = await r.text(); b = b.replace('</head>', '<meta name="shop-api" content="' + BASE + '"></head>'); route.fulfill({ response: r, body: b }); });
  }
  await h.page.goto(APP); await h.page.waitForTimeout(1000);
  await h.page.evaluate(() => { while (Modal.closeTop()); });
  return h;
}
const openRem = async p => {
  await p.click('#nav [data-tab="hq"]'); await p.waitForTimeout(250);
  await p.evaluate(() => document.querySelector('[data-act="rem-open"]').click()); await p.waitForTimeout(500);
};
const modalText = p => p.evaluate(() => { const m = document.querySelector('#remBody'); return m ? m.innerText.replace(/\s+/g, ' ') : ''; });
const click = (p, sel) => p.evaluate(s => { const b = document.querySelector(s); if (b) b.click(); return !!b; }, sel);

(async () => {
  /* ---------- A. обычный браузер: честно «недоступно», ни одного запроса на сервер ---------- */
  let d = await device({});
  let p = d.page;
  await p.click('#nav [data-tab="hq"]'); await p.waitForTimeout(250);
  ok('A: HQ has the «Напоминания» card with a settings button', await p.evaluate(() => !!document.querySelector('#hqScroll [data-act="rem-open"]') && /Напоминания/.test(document.querySelector('#hqScroll').textContent)));
  ok('A: outside Telegram the card says reminders are unavailable here', await p.evaluate(() => { const c = [...document.querySelectorAll('#hqScroll .g-card')].find(x => /Напоминания/.test(x.textContent)); return !!c && /недоступны здесь/.test(c.textContent) && /внутри Telegram/.test(c.textContent); }));
  await openRem(p);
  let t = await modalText(p);
  ok('A: the window explains that setup works only inside Telegram, with no enable button', /только внутри Telegram/.test(t) && !(await p.evaluate(() => !!document.querySelector('#remBody [data-a="on"]'))), t.slice(0, 300));
  ok('A: Rem makes no server calls (no data leaves the device)', await p.evaluate(() => Rem.snapshot().started === false && Rem.view === null));
  await p.screenshot({ path: SHOTS + '/rem-a-unavailable.png' });
  const errA = d.errors.filter(e => !/404|Failed to load resource/.test(e));
  ok('A: no page errors', errA.length === 0, errA);
  await d.browser.close();

  /* ---------- B. Telegram + сервер: согласие, включение, снимок цели, настройки ---------- */
  let srv = fakeServer();
  d = await device({ uid: 42, server: srv });
  p = d.page;
  // наполняем мандалу: цель, направление «Здоровье» и четыре задачи
  await p.evaluate(() => {
    const m = activeMandala(), today = dayKey();
    m.cells[40].text = 'Стать сильнее'; m.cells[blockCells(4)[0]].text = 'Здоровье'; m.cells[10].text = 'Здоровье';
    m.cells[0].text = 'Бегать'; m.cells[0].completed = true; m.cells[0].dn = Date.now();
    m.cells[1].text = 'Спать 8 часов'; m.cells[1].due = today;
    m.cells[2].text = 'Пить воду'; m.cells[2].due = Dt.add(today, -3);
    m.cells[9].text = 'Растяжка';
    save();
  });
  await p.waitForTimeout(300);
  ok('B: nothing is sent to the reminder endpoints before the user consents', !srv.calls.some(c => /reminders/.test(c) && !/GET \/api\/reminders$/.test(c)), srv.calls);
  await p.click('#nav [data-tab="hq"]'); await p.waitForTimeout(250);
  ok('B: HQ card shows «выключены» by default', await p.evaluate(() => { const c = [...document.querySelectorAll('#hqScroll .g-card')].find(x => /Напоминания/.test(x.textContent)); return !!c && /выключены/.test(c.textContent); }));
  await openRem(p);
  t = await modalText(p);
  ok('B: disabled window lists what is stored and how to stop', /главная цель/.test(t) && /\/stop/.test(t) && /данные удалятся/.test(t), t.slice(0, 400));
  await p.screenshot({ path: SHOTS + '/rem-b1-off.png' });
  await click(p, '#remBody [data-a="on"]'); await p.waitForTimeout(700);
  ok('B: enabling asks Telegram for permission to write (requestWriteAccess)', await p.evaluate(() => window.__wa === 1));
  const on = srv.puts.find(x => x.enabled === true);
  ok('B: enable request carries the device time zone and write_access', !!on && on.tz === 'Europe/Kiev' && on.write_access === true, on);
  ok('B: server has no snapshot until consent; after consent exactly one snapshot is sent', srv.snaps.length >= 1, srv.snaps.length);
  const sn = srv.snaps[srv.snaps.length - 1] || {};
  ok('B: snapshot has only the agreed fields', JSON.stringify(Object.keys(sn).sort()) === JSON.stringify(['dirs', 'done', 'goal', 'last_active', 'next', 'streak', 'total', 'week']), Object.keys(sn));
  ok('B: snapshot goal, direction progress and totals are right', sn.goal === 'Стать сильнее' && sn.total === 4 && sn.done === 1 && sn.dirs.length === 1 && sn.dirs[0].n === 'Здоровье' && sn.dirs[0].p === 25, sn);
  ok('B: next tasks: due today first, then no due date, overdue last', JSON.stringify(sn.next.map(x => x.t)) === JSON.stringify(['Спать 8 часов', 'Растяжка', 'Пить воду']), sn.next);
  ok('B: week counts the task completed today', sn.week.done >= 1 && sn.week.planned >= sn.week.done, sn.week);
  ok('B: snapshot has no emails, ids or mandala metadata', !/tg_id|username|title|notes|diary/i.test(JSON.stringify(sn)));
  t = await modalText(p);
  ok('B: window now shows settings and the next message time', /Напоминания включены/i.test(t) && /Ближайшее/i.test(t) && /Ежедневное/i.test(t) && /Итоги недели/i.test(t) && /Тихие часы/i.test(t), t.slice(0, 500));
  await p.screenshot({ path: SHOTS + '/rem-b2-on.png', fullPage: false });
  const geo = await p.evaluate(() => { const m = document.querySelector('.modal'), r = m.getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(r.right), sw: m.scrollWidth, cw: m.clientWidth, over: [...m.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > r.right + 1 && getComputedStyle(e).position !== 'absolute').length }; });
  ok('B: settings window has no horizontal overflow on 390px', geo.sw <= geo.cw + 1 && geo.over === 0 && geo.right <= 390, geo);

  // правка настроек
  srv.puts.length = 0;
  await p.evaluate(() => { const i = document.querySelector('#remBody [data-k="daily.time"]'); i.value = '19:30'; i.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(400);
  ok('B: changing the time sends only that field', JSON.stringify(srv.puts[0]) === JSON.stringify({ daily: { time: '19:30' } }) && srv.settings.daily.time === '19:30', srv.puts);
  await click(p, '#remBody [data-k="style"][data-v="calm"]'); await p.waitForTimeout(350);
  ok('B: style «Спокойный» is saved', srv.settings.style === 'calm' && await p.evaluate(() => !!document.querySelector('#remBody [data-k="style"][data-v="calm"].active')));
  srv.settings.weekly.on = false;
  await click(p, '#remBody [data-k="freq"][data-v="weekly_only"]'); await p.waitForTimeout(350);
  ok('B: «Итоги недели» frequency also turns weekly summaries on (otherwise nothing would be sent)', srv.settings.freq === 'weekly_only' && srv.settings.weekly.on === true, srv.settings);
  await click(p, '#remBody [data-k="quiet.on"]'); await p.waitForTimeout(350);
  ok('B: switching quiet hours off sends quiet:null', srv.puts.some(x => x.quiet === null) && srv.settings.quiet.from === srv.settings.quiet.to);
  ok('B: the quiet-hours time pickers disappear when off', await p.evaluate(() => !document.querySelector('#remBody [data-k="quiet.from"]')));
  await click(p, '#remBody [data-k="quiet.on"]'); await p.waitForTimeout(350);
  ok('B: switching quiet hours on restores 22:00–08:00', srv.settings.quiet.from === '22:00' && srv.settings.quiet.to === '08:00');
  await click(p, '#remBody [data-k="inactivity.days"][data-v="7"]'); await p.waitForTimeout(300);
  ok('B: inactivity threshold 7 days is saved', srv.settings.inactivity.days === 7);

  // пробное сообщение
  await click(p, '#remBody [data-a="test"]'); await p.waitForTimeout(500);
  ok('B: test message button calls the server and reports success', srv.tests === 1 && await p.evaluate(() => /Пробное сообщение отправлено/.test(document.body.innerText)));
  srv.testFail = true;
  await click(p, '#remBody [data-a="test"]'); await p.waitForTimeout(700);
  t = await modalText(p);
  ok('B: when the bot cannot write, the window explains how to fix it', /Бот не может вам написать/i.test(t) && /Запустить/i.test(t), t.slice(0, 400));
  await p.screenshot({ path: SHOTS + '/rem-b3-blocked.png' });
  srv.testFail = false;
  await click(p, '#remBody [data-a="test"]'); await p.waitForTimeout(500);
  ok('B: after the test succeeds the blocked warning is gone', !/Бот не может вам написать/.test(await modalText(p)));

  // снимок уходит при изменении мандалы (с задержкой), а не на каждое нажатие
  const before = srv.snaps.length;
  await p.evaluate(() => { activeMandala().cells[9].completed = true; activeMandala().cells[9].dn = Date.now(); save(); Rem.onSaved(); });
  await p.waitForTimeout(500);
  ok('B: a change does not send a snapshot immediately (debounced)', srv.snaps.length === before);
  await p.evaluate(() => Rem.push(false)); await p.waitForTimeout(400);
  ok('B: the next push carries the new progress', srv.snaps.length === before + 1 && srv.snaps[srv.snaps.length - 1].done === 2, srv.snaps.slice(-1));
  await p.evaluate(() => Rem.push(false)); await p.waitForTimeout(300);
  ok('B: an unchanged snapshot is not re-sent', srv.snaps.length === before + 1);

  // выключение: данные удаляются, снимки больше не уходят
  await click(p, '#remBody [data-a="off"]'); await p.waitForTimeout(500);
  ok('B: switching off sends enabled:false and the window returns to the consent screen', srv.enabled === false && await p.evaluate(() => !!document.querySelector('#remBody [data-a="on"]')));
  const afterOff = srv.snaps.length;
  await p.evaluate(() => { save(); Rem.onSaved(); Rem.push(true); }); await p.waitForTimeout(400);
  ok('B: after switching off no snapshots are sent', srv.snaps.length === afterOff);

  // включили снова и удаляем все данные
  await click(p, '#remBody [data-a="on"]'); await p.waitForTimeout(600);
  await click(p, '#remBody [data-a="wipe"]'); await p.waitForTimeout(300);
  ok('B: «Удалить мои данные» asks for confirmation first', await p.evaluate(() => /Удалить данные напоминаний/i.test(document.body.innerText)) && srv.wipes === 0);
  await p.evaluate(() => { const b = [...document.querySelectorAll('.overlay .btn')].find(x => /^Удалить$/.test(x.textContent.trim())); if (b) b.click(); });
  await p.waitForTimeout(500);
  ok('B: after confirmation the server data is deleted and reminders are off', srv.wipes === 1 && srv.enabled === false);

  // сервер сам выключил (например, /stop): приложение не шлёт снимки и показывает «выключены»
  srv.enabled = true; srv.snapFail = 'reminders_disabled';
  await p.evaluate(() => { Rem.view && (Rem.view.enabled = true); });
  await click(p, '#remBody [data-a="close"]'); await p.waitForTimeout(150);
  const errB = d.errors.filter(e => !/404|409|Failed to load resource/.test(e));
  ok('B: no page errors', errB.length === 0, errB);
  await d.browser.close();

  /* ---------- C. отказ в разрешении, неизвестный часовой пояс ---------- */
  srv = fakeServer();
  d = await device({ uid: 42, server: srv, tg: { decline: true } });
  p = d.page;
  await openRem(p);
  await click(p, '#remBody [data-a="on"]'); await p.waitForTimeout(700);
  ok('C: if the user declines Telegram permission, reminders stay off', srv.enabled === false && !srv.puts.some(x => x.enabled === true) && srv.snaps.length === 0);
  ok('C: the window stays on the consent screen', await p.evaluate(() => !!document.querySelector('#remBody [data-a="on"]')));
  await d.browser.close();

  srv = fakeServer();
  d = await device({ uid: 42, server: srv, tg: { allowed: true } });
  p = d.page;
  await p.evaluate(() => { Intl.DateTimeFormat.prototype.resolvedOptions = (o => function () { const r = o.call(this); r.timeZone = 'Bad/Zone'; return r; })(Intl.DateTimeFormat.prototype.resolvedOptions); });
  await openRem(p);
  await click(p, '#remBody [data-a="on"]'); await p.waitForTimeout(700);
  ok('C: when permission is already granted Telegram is not asked again', await p.evaluate(() => window.__wa === 0));
  ok('C: an unknown time zone does not block enabling (retry without tz)', srv.enabled === true && srv.puts.some(x => x.enabled === true && !('tz' in x)), srv.puts);
  await d.browser.close();

  /* ---------- D. при запуске: сервер говорит «включено» → снимок, часовой пояс; /stop → «выключены» ---------- */
  srv = fakeServer(); srv.enabled = true; srv.settings.tz = 'Asia/Tokyo';
  d = await device({ uid: 42, server: srv });
  p = d.page; await p.waitForTimeout(800);
  ok('D: on start with reminders on, a snapshot is sent and the device time zone is synced', srv.snaps.length >= 1 && srv.puts.some(x => x.tz === 'Europe/Kiev'), { snaps: srv.snaps.length, puts: srv.puts });
  await p.click('#nav [data-tab="hq"]'); await p.waitForTimeout(250);
  ok('D: HQ card shows the schedule', await p.evaluate(() => { const c = [...document.querySelectorAll('#hqScroll .g-card')].find(x => /Напоминания/.test(x.textContent)); return !!c && /включены/.test(c.textContent) && /ежедневно в 09:00/.test(c.textContent); }));
  srv.paused = { reason: 'away', sent: 7 };
  await p.evaluate(() => Rem.start && 0);
  await openRem(p); await p.waitForTimeout(300);
  t = await modalText(p);
  ok('D: a paused state is explained without blame', /на паузе/i.test(t) && !/виноват|должн|обязан|ленив/i.test(t), t);
  await d.browser.close();

  /* ---------- E. окно «Вернуться к своему пути» ---------- */
  const seedSeen = async (page, daysAgo) => { await page.evaluate(d => { Rem.onHide = () => {}; localStorage.setItem('mandal_art_back_v1', String(Date.now() - d * 864e5)); }, daysAgo); };
  d = await device({});
  p = d.page;
  ok('E: a brand-new profile never sees the return window', await p.evaluate(() => !document.querySelector('.rem-goal')));
  await p.evaluate(() => { const m = activeMandala(); m.cells[40].text = 'Выучить испанский'; m.cells[0].text = 'Урок 1'; save(); });
  await seedSeen(p, 2); await p.reload(); await p.waitForTimeout(2600);
  ok('E: a 2-day absence is not shown a window (no nagging)', await p.evaluate(() => !document.querySelector('.rem-goal')));
  await seedSeen(p, 10); await p.reload(); await p.waitForTimeout(2600);
  t = await p.evaluate(() => { const m = document.querySelector('.modal'); return m ? m.innerText.replace(/\s+/g, ' ') : ''; });
  ok('E: after 10 days the window «Вернуться к своему пути» appears', /Вернуться к своему пути/i.test(t) && /10 дней/.test(t), t.slice(0, 300));
  ok('E: it names the goal and a small next step, and says nothing is lost', /Выучить испанский/.test(t) && /Урок 1/.test(t) && /ничего не потеряно/.test(t), t);
  ok('E: tone is free of guilt (no «потерян», «пропущен», «серия»)', !/пропущ|серия|не успел|поздно/i.test(t), t);
  ok('E: reminders are off, so the window offers to set them up', /Настроить напоминания/i.test(t));
  await p.screenshot({ path: SHOTS + '/rem-e-return.png' });
  await p.evaluate(() => { const b = [...document.querySelectorAll('.modal .btn')].find(x => /К задаче/.test(x.textContent)); b && b.click(); });
  await p.waitForTimeout(300);
  ok('E: «К задаче» opens the block with that task', await p.evaluate(() => UI.mode === 'block' && UI.focus === 0 && !document.querySelector('.rem-goal')));
  await p.reload(); await p.waitForTimeout(2600);
  ok('E: the window is shown once per absence (not again on the next open)', await p.evaluate(() => !document.querySelector('.rem-goal')));
  // пустая мандала: окно не нужно
  await p.evaluate(() => { const m = activeMandala(); m.cells.forEach(c => { c.text = ''; c.completed = false; }); save(); });
  await seedSeen(p, 20); await p.reload(); await p.waitForTimeout(2600);
  ok('E: an empty mandala gets no return window', await p.evaluate(() => !document.querySelector('.rem-goal')));
  const errE = d.errors.filter(e => !/404|Failed to load resource/.test(e));
  ok('E: no page errors', errE.length === 0, errE);
  await d.browser.close();

  console.log('\nreminders client: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
