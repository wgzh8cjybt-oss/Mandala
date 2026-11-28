/* ======================================================================
   07f-premium: подписка Mandala Premium (Telegram Stars, 30 дней, автопродление).
   Карточка в штабе, окно управления, экран-замок аналитики.
   Правда о доступе определяет сервер: клиент только показывает состояние и запрашивает покупку/отключение.
   Замок включается ТОЛЬКО когда сервер сообщил analytics_access = 'premium' (ANALYTICS_ACCESS у владельца);
   иначе аналитика открыта всем и Premium не продаётся (нечего продавать).
   ====================================================================== */
const Prem = (() => {
  const PRODUCT = 'premium_30';
  const st = { cur: null, ts: 0, err: '', note: '', busy: '', modal: null, loading: false, started: false, last: 0 };
  const fmtD = ms => { try { return new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { return ''; } };

  /* ---------- состояние ---------- */
  /** Самое свежее из известного: собственный ответ сервера или права, пришедшие вместе с магазином. */
  function get() {
    const r = Shop.rights && Shop.rights.premium;
    if (st.cur && (!r || st.ts >= (Shop.ts || 0))) return st.cur;
    return r || st.cur || null;
  }
  const isActive = p => !!p && p.active === true && Number(p.until) > Date.now();
  const gateOn = () => { const sh = Shop.shopInfo; return !!sh && sh.analytics_access === 'premium'; };
  /** Аналитика закрыта: сервер включил ограничение и действующей подписки нет. Без связи с сервером ограничения нет. */
  const locked = () => gateOn() && !isActive(get());

  async function load() {
    if (st.loading || !Shop.apiState().ok) return;
    st.loading = true;
    try { const j = await Shop.api('GET', '/api/premium'); if (j && j.premium) { st.cur = j.premium; st.ts = Date.now(); } st.err = ''; }
    catch (e) { st.err = e.message || 'Не удалось получить состояние подписки'; }
    finally { st.loading = false; st.last = Date.now(); }
    draw(); refreshViews();
  }
  function refreshViews() { try { if (UI.tab === 'analytics' || UI.tab === 'hq') scheduleRender(); } catch (e) { /* ignore */ } }
  function start() { if (st.started || !Shop.apiState().ok) return; st.started = true; load(); }
  function onShow() { if (Shop.apiState().ok && Date.now() - st.last > 20000 && (gateOn() || get())) load(); }

  /* ---------- тексты ---------- */
  function unavailable(a) {
    switch (a.code) {
      case 'loading': return 'Проверяю подключение…';
      case 'no_telegram': return 'Подписка оформляется через Telegram Stars, поэтому подключить и настроить Premium можно только внутри Telegram.';
      case 'no_server': return 'Эта сборка не подключена к серверу, поэтому подписка недоступна.';
      case 'offline': return 'Сервер сейчас недоступен. Попробуйте позже.';
      default: return a.text || 'Сейчас недоступно.';
    }
  }
  const banner = (tone, title, text) => '<div class="sh-banner ' + tone + '">' + I(tone === 'good' ? 'check' : tone === 'bad' ? 'warn' : 'info') +
    '<div class="tx"><b>' + esc(title) + '</b>' + (text ? '<span>' + esc(text) + '</span>' : '') + '</div></div>';
  const INCLUDED = [
    'Прогноз: вероятность достичь целей при вашем текущем темпе (это оценка, а не гарантия).',
    'Соблюдение сроков и календарь сроков.',
    'График по дням, календарь активности, выполнение и заходы.',
    'Выводы и советы по вашим данным.'
  ];
  const price = p => (p && p.price_stars) || 150;
  function terms(p) {
    return '<ul class="rem-list">' +
      '<li>' + price(p) + ' Stars каждые 30 дней. Списывает Telegram; первое списание — при подключении.</li>' +
      '<li>Автопродление можно отключить в любой момент здесь или в Telegram: Настройки → Звёзды → Подписки. Доступ сохранится до конца оплаченного периода.</li>' +
      '<li>Если списание не прошло, доступ закончится в конце оплаченного периода.</li>' +
      '<li>Возврат оформляет владелец бота: команда /paysupport в чате с ботом.</li>' +
      '<li>Расчёты аналитики идут на вашем устройстве, ваши данные для этого на сервер не отправляются.</li></ul>';
  }
  function buyBlock(p) {
    const s = Shop.status();
    if (!s.ok) return s.text;
    if (!p || p.purchasable === false) return 'Подписка сейчас недоступна для подключения.';
    return '';
  }

  /* ---------- окно управления ---------- */
  function html() {
    const a = Shop.apiState(), p = get();
    let h = '<h3>' + I('star') + ' Mandala Premium</h3>' +
      '<div class="msg rem-lead">Расширенная аналитика вашей мандалы. Оплата только Telegram Stars.</div>';
    if (!a.ok && !p) return h + banner('warn', a.code === 'loading' ? 'Проверяю подключение' : 'Сейчас недоступно', unavailable(a)) + '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button></div>';
    if (!p) {
      h += st.err ? banner('bad', 'Не удалось загрузить состояние', st.err) + '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button><button class="btn" data-a="sync">Повторить</button></div>'
        : banner('', 'Загружаю состояние…', '') + '<div class="btns"><button class="btn ghost" data-a="close">Закрыть</button></div>';
      return h;
    }
    const busy = !!st.busy, until = fmtD(p.until);
    if (p.status === 'active') h += banner('good', 'Premium активен', 'Действует до ' + until + '. Следующее списание в этот день: ' + price(p) + ' Stars.' + (p.renewals ? ' Продлений: ' + p.renewals + '.' : ''));
    else if (p.status === 'canceled') h += banner('warn', 'Автопродление отключено', 'Доступ действует до ' + until + ', после этой даты закончится и Stars больше не спишутся.');
    else if (p.status === 'expired') h += banner('warn', 'Premium закончился', 'Доступ был до ' + until + '. Подключить заново можно в любой момент.');
    else if (p.status === 'refunded') h += banner('warn', 'Платёж возвращён', 'Доступ закрыт. Подключить заново можно в любой момент.');
    else h += banner('', 'Premium не подключён', '');
    if (!a.ok) h += '<div class="rem-note">' + esc(unavailable(a)) + ' Показано последнее известное состояние.</div>';
    if (st.note) h += '<div class="rem-note rem-err">' + esc(st.note) + '</div>';

    const live = p.status === 'active' || p.status === 'canceled';
    // действие сразу под состоянием, подробности ниже: кнопка не прячется в конце длинного окна
    let act = '', after = '';
    if (live) {
      if (p.can_cancel) act = '<button class="btn ghost" data-a="cancel"' + (busy ? ' disabled' : '') + '>' + (st.busy === 'cancel' ? 'Отключаю…' : 'Отключить автопродление') + '</button>';
      else if (p.can_resume) {
        act = '<button class="btn" data-a="resume"' + (busy ? ' disabled' : '') + '>' + (st.busy === 'resume' ? 'Включаю…' : 'Включить автопродление') + '</button>';
        after = '<div class="rem-note">Если вы отключили подписку в самом Telegram, включить её можно только там: Настройки → Звёзды → Подписки.</div>';
      }
    } else if (!p.analytics_gate) {
      // покупать есть смысл, только когда аналитика действительно закрыта
      h += banner('', 'Сейчас аналитика открыта всем', 'Premium понадобится, когда доступ к расширенной аналитике станет платным. Пока подключать его не нужно.');
    } else {
      const block = buyBlock(p);
      act = '<button class="btn" data-a="buy"' + (busy || block ? ' disabled' : '') + '>' + (st.busy === 'buy' ? 'Открываю оплату…' : 'Подключить за ' + price(p) + ' Stars') + '</button>';
      after = block ? '<div class="rem-note">' + esc(block) + '</div>' : '';
    }
    if (act) h += '<div class="btns prem-btns">' + act + '</div>' + after;
    h += '<div class="rem-sec"><div class="t">Что входит</div><ul class="rem-list">' + INCLUDED.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul></div>';
    h += '<div class="rem-sec"><div class="t">Как работает подписка</div>' + terms(p) + '</div>';
    return h + '<div class="btns prem-btns"><button class="btn ghost" data-a="close">Закрыть</button></div>';
  }
  function draw() { const rec = st.modal; if (!rec) return; const b = $('#premBody', rec.el); if (b) b.innerHTML = html(); }
  function open() {
    if (st.modal) return;
    st.note = '';
    const rec = Modal.open('<div id="premBody" class="rem-body"></div>', { onClose: () => { st.modal = null; } });
    st.modal = rec;
    rec.el.addEventListener('click', onClick);
    draw();
    load();
  }
  function onClick(e) {
    const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    const a = b.dataset.a;
    if (a === 'close') { if (st.modal) Modal.close(st.modal); }
    else if (a === 'buy') buy();
    else if (a === 'cancel') change(true);
    else if (a === 'resume') change(false);
    else if (a === 'sync') { st.err = ''; draw(); load(); }
  }

  /* ---------- действия ---------- */
  async function buy() {
    if (st.busy) return;
    const p = get(); if (!p) return;
    st.busy = 'buy'; st.note = ''; draw();
    try {
      const r = await Shop.buy(PRODUCT, {
        product: { id: PRODUCT, title: 'Mandala Premium', price_stars: price(p), can_buy: true },
        confirmTitle: 'Подключить Premium?',
        confirmMsg: 'Mandala Premium: ' + price(p) + ' Stars каждые 30 дней.\nПервое списание — сейчас, дальше Telegram списывает раз в 30 дней, пока вы не отключите автопродление.\nОтключить можно здесь или в Telegram: Настройки → Звёзды → Подписки; доступ сохранится до конца оплаченного периода.\nДоступ открывает сервер после подтверждённого платежа.'
      });
      st.busy = ''; await load();
      if (r && r.ok) { const q = get(); if (q && q.until) toast('{ic:check} Premium подключён до ' + fmtD(q.until)); }
    } catch (e) { st.note = e.message || 'Не удалось оформить подписку'; }
    finally { st.busy = ''; draw(); refreshViews(); }
  }
  async function change(cancel) {
    if (st.busy) return;
    const p = get(); if (!p) return;
    const ok = await Modal.confirm(cancel
      ? { title: 'Отключить автопродление?', msg: 'Premium будет действовать до ' + fmtD(p.until) + ', потом доступ закончится, а Stars больше не спишутся. Снова включить автопродление можно до этой даты.', ok: 'Отключить' }
      : { title: 'Включить автопродление?', msg: 'Telegram снова будет списывать ' + price(p) + ' Stars раз в 30 дней. Следующее списание: ' + fmtD(p.until) + '.', ok: 'Включить' });
    if (!ok) return;
    st.busy = cancel ? 'cancel' : 'resume'; st.note = ''; draw();
    try {
      const j = await Shop.api('POST', '/api/premium/' + (cancel ? 'cancel' : 'resume'), {});
      if (j && j.premium) { st.cur = j.premium; st.ts = Date.now(); }
      toast(cancel ? 'Автопродление отключено. Доступ — до ' + fmtD(get().until) : 'Автопродление включено');
    } catch (e) { st.note = e.message || 'Не удалось изменить подписку'; load(); }
    finally { st.busy = ''; draw(); refreshViews(); }
  }

  /* ---------- карточка в штабе ---------- */
  /** Показываем, только когда есть что показать: сервер подключён и аналитика платная, либо подписка уже была оформлена. */
  function hqVisible() {
    if (!Shop.base) return false;
    const p = get();
    return gateOn() || (!!p && (p.status === 'active' || p.status === 'canceled'));
  }
  function hqSub() {
    const p = get();
    if (!p) return gateOn() ? 'не подключён' : '';
    if (p.status === 'active') return 'до ' + fmtD(p.until);
    if (p.status === 'canceled') return 'до ' + fmtD(p.until) + ', без продления';
    return p.status === 'expired' ? 'закончился' : 'не подключён';
  }
  function hqLine() {
    const p = get();
    if (!p) return 'Расширенная аналитика по подписке. Нажмите, чтобы посмотреть условия.';
    if (p.status === 'active') return 'Подписка действует. Следующее списание ' + fmtD(p.until) + ': ' + price(p) + ' Stars.';
    if (p.status === 'canceled') return 'Автопродление отключено, доступ закончится ' + fmtD(p.until) + '.';
    return 'Расширенная аналитика: ' + price(p) + ' Stars за 30 дней, автопродление можно отключить в любой момент.';
  }
  function hqCard() {
    if (!hqVisible()) return '';
    return Glass.card({ icon: 'star', title: 'Premium', sub: hqSub(), html: '<div class="row"><span class="note">' + esc(hqLine()) + '</span><button class="btn sm" data-act="prem-open">' + I('star') + ' Открыть</button></div>' });
  }

  /* ---------- экран-замок аналитики ---------- */
  const SAMPLE = '<svg class="prem-sample" viewBox="0 0 320 84" aria-hidden="true" focusable="false"><defs><linearGradient id="premG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
    '<path d="M0 66C40 60 60 38 100 44S170 66 210 36 280 18 320 12V84H0Z" fill="url(#premG)"/><path d="M0 66C40 60 60 38 100 44S170 66 210 36 280 18 320 12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>';
  function lockHtml() {
    const a = Shop.apiState(), p = get();
    let h = '<div class="box g-card prem-lock"><div class="prem-ic">' + I('lock') + '</div><h3>Аналитика — в Premium</h3>' +
      '<div class="note">Расширенная аналитика открывается по подписке Mandala Premium: ' + price(p) + ' Stars за 30 дней, автопродление можно отключить в любой момент.</div>' +
      '<div class="prem-prev">' + SAMPLE + '<span class="prem-tag">Пример оформления, цифры не ваши</span></div>' +
      '<ul class="rem-list">' + INCLUDED.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul>';
    if (!a.ok) h += '<div class="rem-note">' + esc(unavailable(a)) + '</div>';
    h += '<button class="btn" data-act="prem-open">' + I('star') + ' Подключить Premium</button>' +
      '<div class="rem-note">Ваши задачи, дневник и мандала при этом остаются бесплатными и никуда не пропадают.</div></div>';
    return h;
  }

  return {
    start, open, onShow, load, get, locked, lockHtml, hqCard, hqSub, hqLine,
    snapshot() { return { gate: gateOn(), locked: locked(), status: (get() || {}).status || null, err: st.err, busy: st.busy }; }
  };
})();
Shop.onChange(() => { try { Prem.start(); } catch (e) { /* ignore */ } });
Object.assign(ACT, {
  'prem-open'() { Snd.play('click'); Hap.select(); Prem.open(); }
});
