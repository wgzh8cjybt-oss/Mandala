/* ============================================================
   07e-reminders: «Возвращение к своему пути» — напоминания в Telegram (клиентская часть).
   Принципы: только по согласию (по умолчанию выключено), без вины и давления, расписание хранит и исполняет сервер
   (приложение может быть закрыто), сообщения отправляет бот. Клиент: показывает настройки, отправляет на сервер
   краткий снимок цели (только пока напоминания включены; при выключении сервер его удаляет), и после долгого
   перерыва мягко показывает окно «Вернуться к своему пути». Нет Telegram или сервера — честно объясняем, что недоступно.
   ============================================================ */
const Rem = (() => {
  const KEY = 'mandal_art_rem_v1', SEEN = 'mandal_art_back_v1';
  const DAY = 864e5;
  const st = { view: null, loading: false, started: false, loadedAt: 0, err: '', busy: '', modal: null, testErr: '',
    pushedAt: 0, pushedHash: '', timer: 0, seen: 0, gapMs: 0, thr: 7 };
  const tgw = () => (window.Telegram && window.Telegram.WebApp) || null;
  const deviceTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } };
  const FREQ = [['daily', 'Ежедневно'], ['every2', 'Через день'], ['weekdays', 'По будням'], ['weekly_only', 'Итоги недели']];
  const STYLE = [['warm', 'Тёплый'], ['calm', 'Спокойный'], ['focus', 'По делу']];
  const STYLE_NOTE = { warm: 'Тёплые слова поддержки.', calm: 'Тихий, без восклицаний.', focus: 'Коротко и по делу.' };
  const INACT = [2, 3, 5, 7, 14];

  /* ---------- локальные пометки (не часть данных мандалы) ---------- */
  function readCache() {
    try { const j = JSON.parse(Store.read(KEY) || 'null'); if (j && j.v === 1 && Number.isInteger(j.thr) && j.thr >= 2 && j.thr <= 14) st.thr = j.thr; } catch (e) { /* ignore */ }
  }
  const writeCache = () => Store.write(KEY, JSON.stringify({ v: 1, thr: st.thr }));
  function readSeen() { const n = Number(Store.read(SEEN)); return Number.isFinite(n) && n > 0 && n <= Date.now() + DAY ? n : 0; }
  function markSeen(now) { st.seen = now || Date.now(); Store.write(SEEN, String(st.seen)); }

  /* ---------- снимок цели для сервера ---------- */
  /** Что видит сервер: главная цель, названия направлений с процентом, общий прогресс, неделя, серия, до 3 ближайших задач.
      Порядок ближайших задач: сначала со сроком «сегодня и позже», затем без срока, просроченные — в конце (мягче). */
  function collect() {
    const m = activeMandala(), today = dayKey(), w0 = Dt.add(today, -Dt.dow(today)), w1 = Dt.add(w0, 6);
    const txt = i => String((m.cells[i] && m.cells[i].text) || '').replace(/\s+/g, ' ').trim();
    const dirs = [], pend = []; let done = 0, total = 0, wd = 0, wp = 0;
    for (let b = 0; b < 9; b++) {
      if (b === 4) continue;
      let bd = 0, bt = 0;
      blockCells(b).forEach(i => {
        if (kindOf(i) !== 'task') return;
        const c = m.cells[i], t = txt(i); if (!t) return;
        bt++; total++; if (c.completed) { bd++; done++; }
        const dk = c.completed && c.dn ? dayKey(c.dn) : '';
        if ((c.due && c.due >= w0 && c.due <= w1) || (dk && dk >= w0 && dk <= w1)) { wp++; if (c.completed) wd++; }
        if (!c.completed) pend.push({ i, t, d: c.due || null });
      });
      const name = txt(blockCells(4)[b]);
      if (name) dirs.push({ n: name.slice(0, 40), p: bt ? Math.round(bd / bt * 100) : 0 });
    }
    const rank = p => (!p.d ? 1 : p.d >= today ? 0 : 2);
    pend.sort((a, b) => rank(a) - rank(b) || (a.d && b.d && a.d !== b.d ? (a.d < b.d ? -1 : 1) : a.i - b.i));
    const top = pend.slice(0, 3);
    const snap = {
      goal: txt(40).slice(0, 120), dirs: dirs.slice(0, 8), done, total, week: { done: wd, planned: wp },
      streak: Math.min(3650, streakInfo().cur), next: top.map(p => ({ t: p.t.slice(0, 80), d: p.d })), last_active: Date.now()
    };
    return { snap, idx: top.map(p => p.i), empty: !snap.goal && !total };
  }
  const hashOf = s => JSON.stringify(Object.assign({}, s, { last_active: 0 }));

  async function push(force) {
    const v = st.view; if (!v || !v.enabled || !Shop.apiState().ok) return false;
    const c = collect(), h = hashOf(c.snap);
    if (!force && h === st.pushedHash && Date.now() - st.pushedAt < 6 * 3600e3) return false;
    try { await Shop.api('PUT', '/api/reminders/snapshot', c.snap); st.pushedHash = h; st.pushedAt = Date.now(); return true; }
    catch (e) {
      if (e && e.code === 'reminders_disabled') { v.enabled = false; Hooks.change(); } else st.err = (e && e.message) || '';
      return false;
    }
  }

  /* ---------- загрузка настроек с сервера ---------- */
  function setView(v) {
    if (!v || typeof v !== 'object') return;
    st.view = v; st.loadedAt = Date.now();
    const days = v.enabled && v.settings && v.settings.inactivity && v.settings.inactivity.on ? v.settings.inactivity.days : 7;
    if (Number.isInteger(days) && days !== st.thr) { st.thr = days; writeCache(); }
  }
  async function put(patch) {
    try { return await Shop.api('PUT', '/api/reminders', patch); }
    catch (e) {
      if (patch.tz && e && e.code === 'bad_request') { const p = Object.assign({}, patch); delete p.tz; return Shop.api('PUT', '/api/reminders', p); }   // сервер не знает такой пояс — остаётся прежний
      throw e;
    }
  }
  async function load() {
    if (st.loading || !Shop.apiState().ok) return false;
    st.loading = true;
    try {
      const j = await Shop.api('GET', '/api/reminders'); setView(j.reminders); st.err = '';
    } catch (e) { st.err = (e && e.message) || 'Не удалось загрузить настройки'; st.loading = false; return false; }
    st.loading = false;
    const v = st.view;
    if (v && v.enabled) {
      const tz = deviceTz();
      if (tz && v.settings && v.settings.tz !== tz) { try { setView((await put({ tz })).reminders); } catch (e) { /* пояс не обновился — не страшно */ } }
      await push(true);
    }
    Hooks.change();
    return true;
  }
  function start() { if (st.started || !Shop.apiState().ok) return; st.started = true; load().then(() => draw()); }

  /* ---------- включение / выключение / правка ---------- */
  /** true — разрешение есть, false — пользователь отказал, null — этот Telegram не умеет спрашивать. */
  function askWrite() {
    const w = tgw(); if (!w) return Promise.resolve(null);
    try { if (w.initDataUnsafe && w.initDataUnsafe.user && w.initDataUnsafe.user.allows_write_to_pm === true) return Promise.resolve(true); } catch (e) { /* ignore */ }
    let ok = false; try { ok = typeof w.requestWriteAccess === 'function' && !!(w.isVersionAtLeast && w.isVersionAtLeast('6.9')); } catch (e) { /* ignore */ }
    if (!ok) return Promise.resolve(null);
    return new Promise(res => {
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      setTimeout(() => fin(null), 25000);
      try { w.requestWriteAccess(r => fin(!!r)); } catch (e) { fin(null); }
    });
  }
  async function enable() {
    if (st.busy) return;
    const a = Shop.apiState(); if (!a.ok) { toast(a.text, 'err'); return; }
    st.busy = 'on'; st.testErr = ''; draw();
    try {
      const w = await askWrite();
      if (w === false) { toast('Без разрешения бот не сможет вам писать, поэтому напоминания остались выключенными.', 'long'); return; }
      const patch = { enabled: true }, tz = deviceTz(); if (tz) patch.tz = tz; if (w === true) patch.write_access = true;
      setView((await put(patch)).reminders);
      await push(true);
      toast('{ic:check} Напоминания включены');
    } catch (e) { toast((e && e.message) || 'Не удалось включить напоминания', 'err'); }
    finally { st.busy = ''; draw(); Hooks.change(); }
  }
  async function change(patch, okMsg) {
    if (st.busy || !st.view) return;
    st.busy = 'save'; draw();
    try {
      setView((await put(patch)).reminders);
      if (patch.enabled === false) { st.pushedHash = ''; st.testErr = ''; }
      if (okMsg) toast(okMsg);
    } catch (e) { toast((e && e.message) || 'Не удалось сохранить', 'err'); }
    finally { st.busy = ''; draw(); Hooks.change(); }
  }
  async function testMsg() {
    if (st.busy) return;
    st.busy = 'test'; st.testErr = ''; draw();
    try { const j = await Shop.api('POST', '/api/reminders/test', undefined, { timeout: 20000 }); setView(j.reminders); toast('{ic:check} Пробное сообщение отправлено, загляните в чат с ботом', 'long'); }
    catch (e) {
      st.testErr = (e && e.message) || 'Не удалось отправить';
      toast(st.testErr, 'err');
      if (e && e.code === 'bot_unreachable') { st.busy = ''; await load(); }
    } finally { st.busy = ''; draw(); Hooks.change(); }
  }
  async function wipe() {
    if (st.busy) return;
    const ok = await Modal.confirm({ title: 'Удалить данные напоминаний?', msg: 'С сервера удалятся настройки, снимок цели и журнал отправок. Напоминания выключатся. Сама мандала на устройстве не изменится.', ok: 'Удалить', danger: true });
    if (!ok) return;
    st.busy = 'wipe'; draw();
    try { setView((await Shop.api('DELETE', '/api/reminders')).reminders); st.pushedHash = ''; st.testErr = ''; toast('{ic:check} Данные напоминаний удалены'); }
    catch (e) { toast((e && e.message) || 'Не удалось удалить', 'err'); }
    finally { st.busy = ''; draw(); Hooks.change(); }
  }

  /* ---------- окно настроек ---------- */
  const pad = n => String(n).padStart(2, '0');
  const banner = (tone, title, text) => '<div class="sh-banner ' + tone + '">' + I(tone === 'good' ? 'check' : tone === 'bad' ? 'warn' : 'info') +
    '<div class="tx"><b>' + esc(title) + '</b>' + (text ? '<span>' + esc(text) + '</span>' : '') + '</div></div>';
  const swRow = (label, k, on, dis) => '<div class="sw-row"><span>' + esc(label) + '</span><button class="switch' + (on ? ' on' : '') + '" role="switch" aria-checked="' + !!on + '" aria-label="' + esc(label) +
    '" data-a="sw" data-k="' + k + '"' + (dis ? ' disabled' : '') + '></button></div>';
  const segBtns = (k, items, cur, cls, dis) => '<div class="seg rem-seg ' + (cls || '') + '" role="group">' + items.map(it => '<button type="button" class="' + (String(it[0]) === String(cur) ? 'active' : '') + '" data-a="seg" data-k="' + k + '" data-v="' + it[0] + '"' + (dis ? ' disabled' : '') + '>' + esc(it[1]) + '</button>').join('') + '</div>';
  const timeRow = (label, k, val, dis) => '<label class="rem-time"><span>' + esc(label) + '</span><input type="time" class="field" step="300" value="' + esc(val) + '" data-a="time" data-k="' + k + '"' + (dis ? ' disabled' : '') + '></label>';
  function whenText(ms) {
    const k = dayKey(ms), d = Dt.diff(dayKey(), k);
    return (d === 0 ? 'сегодня' : d === 1 ? 'завтра' : Dt.WD_FULL[Dt.dow(k)]) + ', ' + timeStr(ms);
  }
  const quietOn = q => !!q && q.from !== q.to;

  function html() {
    const a = Shop.apiState(), v = st.view, busy = !!st.busy;
    let h = '<h3>' + I('clock') + ' Напоминания</h3>' +
      '<div class="msg rem-lead">Мягкие сообщения от бота в Telegram о вашей цели: без давления и упрёков, не чаще одного в день. По умолчанию выключены.</div>';
    if (!a.ok) {
      h += banner('warn', a.code === 'loading' ? 'Проверяю подключение' : 'Сейчас недоступно', a.text);
      return h + '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button></div>';
    }
    if (!v) {
      h += st.err ? banner('bad', 'Не удалось загрузить настройки', st.err) + '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button><button class="btn" data-a="retry">Повторить</button></div>'
        : banner('', 'Загружаю настройки…', '') + '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button></div>';
      return h;
    }
    const s = v.settings;
    if (!v.enabled) {
      h += '<ul class="rem-list">' +
        '<li>Сообщения приходят от бота в личный чат. Telegram спросит разрешение, чтобы бот мог вам писать.</li>' +
        '<li>Расписание хранит сервер, поэтому сообщения приходят, даже когда приложение закрыто.</li>' +
        '<li>Чтобы сообщения были про вас, на сервер отправляются: главная цель, названия направлений с процентами, общий прогресс и до 3 ближайших задач. Когда вы выключите напоминания, эти данные удалятся.</li>' +
        '<li>Остановить можно в любой момент: кнопкой здесь или командой /stop в чате с ботом.</li></ul>';
      h += '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button><button class="btn" data-a="on"' + (busy ? ' disabled' : '') + '>' + (st.busy === 'on' ? 'Включаю…' : 'Включить') + '</button></div>';
      return h;
    }
    // включено: состояние, затем настройки
    if (v.chat && v.chat.state === 'blocked') h += banner('bad', 'Бот не может вам написать', 'Откройте чат с ботом и нажмите «Запустить» (или разблокируйте бота), затем отправьте пробное сообщение.');
    else if (v.paused) h += banner('warn', 'Напоминания на паузе', 'Вы давно не заходили, и бот не будет писать ещё. Откройте приложение, и сообщения продолжатся.');
    else if (!s.daily.on && !s.weekly.on && !s.inactivity.on) h += banner('warn', 'Все типы сообщений выключены', 'Включите хотя бы один ниже, иначе бот ничего не пришлёт.');
    else h += banner('good', 'Напоминания включены', v.next_at ? 'Ближайшее: ' + whenText(v.next_at) + '. Если вы в этот день уже занимались, ежедневное сообщение не придёт.' : 'Сообщения придут по расписанию ниже.');
    if (st.testErr) h += '<div class="rem-note rem-err">' + esc(st.testErr) + '</div>';

    h += '<div class="rem-sec"><div class="t">Ежедневное</div>' + swRow('Напоминание о цели', 'daily.on', s.daily.on, busy) +
      (s.daily.on ? segBtns('freq', FREQ, s.freq, 'two', busy) : '') +
      timeRow('Время сообщений', 'daily.time', s.daily.time, busy) + '</div>';

    h += '<div class="rem-sec"><div class="t">Итоги недели</div>' + swRow('Раз в неделю подвести итоги', 'weekly.on', s.weekly.on, busy) +
      (s.weekly.on ? segBtns('weekly.day', Dt.WD.map((n, i) => [i + 1, n]), s.weekly.day, '', busy) + timeRow('Время итогов', 'weekly.time', s.weekly.time, busy) : '') + '</div>';

    h += '<div class="rem-sec"><div class="t">Если давно не заходили</div>' + swRow('Бережно напомнить о возвращении', 'inactivity.on', s.inactivity.on, busy) +
      (s.inactivity.on ? segBtns('inactivity.days', INACT.map(n => [n, n + ' дн.']), s.inactivity.days, '', busy) +
        '<div class="rem-note">Придёт в то же время, не чаще раза в неделю и не больше трёх раз подряд.</div>' : '') + '</div>';

    h += '<div class="rem-sec"><div class="t">Стиль сообщений</div>' + segBtns('style', STYLE, s.style, '', busy) + '<div class="rem-note">' + esc(STYLE_NOTE[s.style] || '') + '</div></div>';

    const qo = quietOn(s.quiet);
    h += '<div class="rem-sec"><div class="t">Тихие часы</div>' + swRow('Не беспокоить в это время', 'quiet.on', qo, busy) +
      (qo ? '<div class="grid2">' + timeRow('С', 'quiet.from', s.quiet.from, busy) + timeRow('До', 'quiet.to', s.quiet.to, busy) + '</div>' +
        '<div class="rem-note">Если время сообщения попало в тихие часы, оно сдвинется на конец тихих часов или пропустится.</div>' : '') + '</div>';

    h += '<div class="rem-sec"><button class="btn sm" data-a="test"' + (busy ? ' disabled' : '') + '>' + (st.busy === 'test' ? 'Отправляю…' : 'Прислать пробное сообщение') + '</button>' +
      '<div class="rem-note">Часовой пояс: ' + esc(s.tz) + ' (берётся с устройства). Остановить сообщения можно и командой /stop в чате с ботом.</div></div>';

    h += '<div class="btns"><button class="btn ghost" data-a="off"' + (busy ? ' disabled' : '') + '>Выключить</button><button class="btn" data-a="close">Готово</button></div>' +
      '<button class="btn sm ghost danger rem-wipe" data-a="wipe"' + (busy ? ' disabled' : '') + '>Удалить мои данные на сервере</button>';
    return h;
  }
  function draw() { const rec = st.modal; if (!rec) return; const b = $('#remBody', rec.el); if (b) b.innerHTML = html(); }

  function onClick(e) {
    const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    const a = b.dataset.a, k = b.dataset.k, v = st.view;
    if (a === 'close') { Snd.play('click'); Modal.close(st.modal); return; }
    Snd.play('click'); Hap.select();
    if (a === 'on') enable();
    else if (a === 'off') change({ enabled: false }, '{ic:check} Напоминания выключены, данные на сервере удалены');
    else if (a === 'test') testMsg();
    else if (a === 'wipe') wipe();
    else if (a === 'retry') { st.err = ''; draw(); load().then(draw); }
    else if (a === 'sw' && v) {
      const s = v.settings;
      if (k === 'daily.on') change(s.daily.on ? { daily: { on: false } } : (s.freq === 'weekly_only' ? { daily: { on: true }, freq: 'daily' } : { daily: { on: true } }));
      else if (k === 'weekly.on') change({ weekly: { on: !s.weekly.on } });
      else if (k === 'inactivity.on') change({ inactivity: { on: !s.inactivity.on } });
      else if (k === 'quiet.on') change(quietOn(s.quiet) ? { quiet: null } : { quiet: { from: '22:00', to: '08:00' } });
    } else if (a === 'seg' && v) {
      if (k === 'freq') change(b.dataset.v === 'weekly_only' ? { freq: 'weekly_only', weekly: { on: true } } : { freq: b.dataset.v });
      else if (k === 'weekly.day') change({ weekly: { day: Number(b.dataset.v) } });
      else if (k === 'inactivity.days') change({ inactivity: { days: Number(b.dataset.v) } });
      else if (k === 'style') change({ style: b.dataset.v });
    }
  }
  function onInput(e) {
    const el = e.target; if (!el || el.dataset.a !== 'time' || !/^\d\d:\d\d$/.test(el.value)) return;
    const p = el.dataset.k.split('.');
    change({ [p[0]]: { [p[1]]: el.value } });
  }
  function open() {
    if (st.modal) return;
    const rec = Modal.open('<div id="remBody" class="rem-body"></div>', { onClose: () => { st.modal = null; } });
    st.modal = rec;
    rec.el.addEventListener('click', onClick);
    rec.el.addEventListener('change', onInput);
    draw();
    if (Shop.apiState().ok) load().then(() => draw());
  }

  /* ---------- карточка в штабе ---------- */
  function hqSub() {
    const a = Shop.apiState(), v = st.view;
    if (!a.ok) return a.code === 'loading' ? 'проверяю…' : 'недоступны здесь';
    if (!v) return st.err ? 'не загрузились' : 'загружаю…';
    return v.enabled ? (v.chat && v.chat.state === 'blocked' ? 'бот не может писать' : 'включены') : 'выключены';
  }
  function hqLine() {
    const a = Shop.apiState(), v = st.view;
    if (!a.ok) return a.text;
    if (!v) return st.err || 'Загружаю настройки…';
    if (!v.enabled) return 'Мягкие сообщения от бота о вашей цели. Выключены, пока вы сами не включите.';
    const s = v.settings, parts = [];
    if (s.daily.on && s.freq !== 'weekly_only') parts.push(({ daily: 'ежедневно', every2: 'через день', weekdays: 'по будням' })[s.freq] + ' в ' + s.daily.time);
    if (s.weekly.on) parts.push('итоги: ' + Dt.WD[s.weekly.day - 1] + ' ' + s.weekly.time);
    return parts.length ? parts.join(' · ') : 'Все типы сообщений выключены';
  }

  /* ---------- окно «Вернуться к своему пути» ---------- */
  function showReturn(days) {
    const c = collect(); if (c.empty) return false;
    const next = c.snap.next[0], idx = c.idx[0];
    let h = '<h3>' + I('flag') + ' Вернуться к своему пути</h3>' +
      '<div class="msg">С возвращением! Вас не было ' + Dt.num(days, ['день', 'дня', 'дней']) + ', и это нормально. Мандала сохранена, ничего не потеряно: можно продолжить с того места, где вы остановились.</div>';
    if (c.snap.goal) h += '<div class="rem-goal"><span>Ваша цель</span><b>«' + esc(c.snap.goal) + '»</b></div>';
    if (next) h += '<div class="rem-goal"><span>Можно начать с малого</span><b>«' + esc(next.t) + '»</b></div>';
    const showSet = !(st.view && st.view.enabled);
    h += '<div class="btns"><button class="btn ghost" data-a="later">Позже</button><button class="btn" data-a="go">' + (next ? 'К задаче' : 'К мандале') + '</button></div>' +
      (showSet ? '<button class="btn sm ghost rem-wipe" data-a="set">Настроить напоминания</button>' : '');
    const rec = Modal.open(h);
    rec.el.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      Snd.play('click'); Hap.select(); Modal.close(rec);
      if (b.dataset.a === 'go') {
        switchTab('mandala');
        if (next && idx != null) setMode('block', blockOfIdx(idx)); else setMode('all');
      } else if (b.dataset.a === 'set') open();
    });
    return true;
  }
  function maybeReturn() {
    const days = Math.floor(st.gapMs / DAY), need = Math.max(3, st.thr);
    st.gapMs = 0;
    if (!S || !S.meta || !S.meta.welcome || days < need || Modal.stack.length) return false;
    return showReturn(days);
  }

  /* ---------- вызовы из запуска приложения ---------- */
  function boot() {
    readCache();
    const prev = readSeen(), now = Date.now();
    st.gapMs = prev ? now - prev : 0; markSeen(now);
    setTimeout(maybeReturn, 1600);
  }
  function onSaved() {
    if (Date.now() - st.seen > 60000) markSeen();
    if (!st.view || !st.view.enabled) return;
    clearTimeout(st.timer); st.timer = setTimeout(() => push(false), 20000);   // снимок цели уходит с задержкой и только если изменился
  }
  function onHide() { markSeen(); clearTimeout(st.timer); st.timer = 0; push(false); }
  function onShow() {
    const now = Date.now(); st.gapMs = st.seen ? now - st.seen : 0; markSeen(now);
    setTimeout(maybeReturn, 600);
    if (st.started && now - st.loadedAt > 30000) load();
  }

  return {
    boot, start, open, onSaved, onHide, onShow, hqSub, hqLine, collect, push,
    get view() { return st.view; },
    snapshot() { return { started: st.started, enabled: !!(st.view && st.view.enabled), thr: st.thr, pushedAt: st.pushedAt, err: st.err }; }
  };
})();
Shop.onChange(() => { try { Rem.start(); } catch (e) { /* ignore */ } });
Object.assign(ACT, {
  'rem-open'() { Snd.play('click'); Hap.select(); Rem.open(); }
});
