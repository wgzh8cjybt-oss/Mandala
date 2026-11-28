// Подписка Mandala Premium (Telegram Stars, 30 дней, автопродление).
//
// Как это работает:
//  1. Пользователь оформляет заказ товара premium_30 → createInvoiceLink с subscription_period = 2592000 (единственный период, который
//     допускает Telegram). Первую оплату обрабатывает тот же конвейер, что и обычные покупки (pre_checkout → successful_payment):
//     создаётся строка subscriptions и право entitlements(kind = 'premium', feature = analytics_premium). Права НЕ выдаются по pre_checkout.
//  2. Каждые 30 дней Telegram сам списывает Stars и присылает боту новое сообщение successful_payment (is_recurring = true) с тем же
//     invoice_payload и новым charge_id. Мы продлеваем paid_until. Если списание не прошло, сообщения нет — доступ заканчивается в paid_until.
//  3. Доступ всегда считается на сервере: active = (status = 'active' И paid_until > сейчас). Клиенту верят только в показе, не в правах.
//  4. Отмена автопродления — editUserStarSubscription(is_canceled = true): доступ сохраняется до конца оплаченного периода.
//     Возобновить так можно только подписку, отключённую ботом; если пользователь отключил её сам в Telegram, возобновляет он сам там же.
//  5. Возврат последнего платежа (refundStarPayment) сразу закрывает доступ, и мы пробуем отключить продление в Telegram.
import { all, one, run, tx } from './db.js';
import { audit, event } from './ctx.js';
import { getProduct, shopEnabled } from './catalog.js';
import { HttpError, dayKey } from './util.js';

export const PREMIUM_PRODUCT = 'premium_30';
export const PREMIUM_FEATURE = 'analytics_premium';
export const PERIOD_S = 2592000;                // 30 дней: единственное значение, которое принимает Telegram
export const SUB_GRACE_MS = 6 * 3600e3;         // запас для записи «закончилась»: продление может прийти на минуты позже срока
const DAY = 86400e3;

/** Товар Premium: добавляется при запуске, если его нет (владелец потом меняет цену в админке). */
export const PREMIUM_SEED = {
  id: PREMIUM_PRODUCT, category: 'premium', kind: 'premium', title: 'Mandala Premium',
  description: 'Расширенная аналитика: прогноз достижения целей, соблюдение сроков, календарь активности, выводы и советы. 30 дней, автопродление; отключить можно в любой момент, доступ сохранится до конца оплаченного периода.',
  price_stars: 150, grant: { feature: PREMIUM_FEATURE, period_s: PERIOD_S }, max_per_user: 0, sort: 1
};
export function ensurePremiumProduct(ctx) {
  const p = PREMIUM_SEED, t = ctx.now();
  return run(ctx.db, `INSERT OR IGNORE INTO products(id, category, kind, title, description, family, rights_status, preview_url, price_stars, status, grant_json, max_per_user, sort, created_at, updated_at)
    VALUES (?,?,?,?,?,'','own',NULL,?, 'active', ?,?,?,?,?)`, p.id, p.category, p.kind, p.title, p.description, p.price_stars, JSON.stringify(p.grant), p.max_per_user, p.sort, t, t).changes;
}

/* ---------------- состояние ---------------- */
const isLive = (s, now) => s.status === 'active' && s.paid_until > now;

/** Подписка пользователя: действующая с самым дальним сроком, иначе последняя. */
export function currentSub(ctx, tgId) {
  const now = ctx.now();
  const rows = all(ctx.db, 'SELECT * FROM subscriptions WHERE tg_id = ? ORDER BY id DESC', tgId);
  const live = rows.filter(s => isLive(s, now)).sort((a, b) => b.paid_until - a.paid_until)[0];
  return live || rows[0] || null;
}

/** Что видит клиент. active/until считает сервер; клиент ничего не «подтверждает». */
export function premiumState(ctx, tgId) {
  const now = ctx.now();
  const prod = getProduct(ctx, PREMIUM_PRODUCT);
  const s = currentSub(ctx, tgId);
  const active = !!s && isLive(s, now);
  const base = {
    feature: PREMIUM_FEATURE, product_id: PREMIUM_PRODUCT, price_stars: prod ? prod.price_stars : PREMIUM_SEED.price_stars, period_days: 30,
    purchasable: !!prod && prod.status === 'active' && shopEnabled(ctx) && !active,
    analytics_gate: ctx.cfg.analyticsAccess === 'premium'
  };
  if (!s) return { ...base, active: false, status: 'none', until: null, started_at: null, renewals: 0, auto_renew: false, can_cancel: false, can_resume: false };
  const status = s.status === 'refunded' ? 'refunded' : active ? (s.auto_renew ? 'active' : 'canceled') : 'expired';
  return {
    ...base, active, status, until: s.paid_until, started_at: s.started_at, renewals: s.renewals, amount: s.amount,
    auto_renew: active && !!s.auto_renew, can_cancel: active && !!s.auto_renew, can_resume: active && !s.auto_renew
  };
}

/** Проверка доступа к аналитике на сервере при каждом обращении. ANALYTICS_ACCESS=free — бесплатный период, premium — только подписчикам. */
export function analyticsAccess(ctx, tgId) {
  const mode = ctx.cfg.analyticsAccess;
  if (mode !== 'premium') return { allowed: true, mode, reason: 'free_period' };
  const st = premiumState(ctx, tgId);
  return st.active ? { allowed: true, mode, reason: 'premium', until: st.until } : { allowed: false, mode, reason: 'premium_required' };
}

/* ---------------- платежи подписки (вызываются из recordPayment внутри транзакции) ---------------- */
/** Срок окончания: берём подтверждённую Telegram дату, если она правдоподобна; иначе считаем сами (и помечаем). */
function pickExpiry(ctx, expSec, baseMs, periodS) {
  const t = ctx.now(), fallback = baseMs + periodS * 1000;
  if (Number.isSafeInteger(expSec) && expSec > 0) {
    const ms = expSec * 1000;
    if (ms > t - 3600e3 && ms <= t + 2 * periodS * 1000) return { ms, source: 'telegram' };
    return { ms: fallback, source: 'fallback', suspicious: true };
  }
  return { ms: fallback, source: 'fallback' };
}

/** Первая оплата: строка подписки и привязка платежа. Право (entitlement) выдаёт вызывающий и передаёт сюда его id. */
export function startSubscription(ctx, { tgId, product, order, payment, expSec }) {
  const t = ctx.now(), period = Number(product.grant && product.grant.period_s) || PERIOD_S;
  const exp = pickExpiry(ctx, expSec, t, period);
  const r = run(ctx.db, `INSERT INTO subscriptions(tg_id, product_id, feature_code, order_id, first_charge_id, last_charge_id, status, auto_renew, period_s, amount, started_at, paid_until, renewals, created_at, updated_at)
    VALUES (?,?,?,?,?,?, 'active', 1, ?,?,?,?, 0, ?,?)`, tgId, product.id, (product.grant && product.grant.feature) || PREMIUM_FEATURE, order.id, payment.charge_id, payment.charge_id, period, payment.amount, t, exp.ms, t, t);
  const id = Number(r.lastInsertRowid);
  run(ctx.db, 'UPDATE payments SET subscription_id = ?, sub_expires_at = ? WHERE id = ?', id, exp.ms, payment.id);
  event(ctx, 'subscription_started', { ref: id, tgId, data: { order: order.id, charge: payment.charge_id, paid_until: exp.ms, expiry_source: exp.source, suspicious: !!exp.suspicious } });
  return one(ctx.db, 'SELECT * FROM subscriptions WHERE id = ?', id);
}

/** Продление: новый платёж той же подписки. paid_until только растёт; поздно пришедшее продление возвращает доступ. */
export function renewSubscription(ctx, { sub, payment, expSec }) {
  const exp = pickExpiry(ctx, expSec, sub.paid_until, sub.period_s);
  const until = Math.max(sub.paid_until, exp.ms), t = ctx.now();
  const reactivated = sub.status === 'expired';
  run(ctx.db, `UPDATE subscriptions SET last_charge_id = ?, renewals = renewals + 1, paid_until = ?, status = 'active', ended_at = NULL, ended_reason = NULL, auto_renew = 1,
    canceled_at = CASE WHEN auto_renew = 0 THEN NULL ELSE canceled_at END, updated_at = ? WHERE id = ?`, payment.charge_id, until, t, sub.id);
  run(ctx.db, 'UPDATE payments SET subscription_id = ?, sub_expires_at = ? WHERE id = ?', sub.id, until, payment.id);
  if (reactivated) run(ctx.db, "UPDATE entitlements SET status = 'active', revoked_at = NULL, revoke_reason = NULL, revoked_by = NULL WHERE order_id = ? AND kind = 'premium' AND revoke_reason = 'subscription_expired'", sub.order_id);
  event(ctx, 'subscription_renewed', { ref: sub.id, tgId: sub.tg_id, data: { charge: payment.charge_id, paid_until: until, expiry_source: exp.source, suspicious: !!exp.suspicious, reactivated, was_canceled: !sub.auto_renew } });
  return one(ctx.db, 'SELECT * FROM subscriptions WHERE id = ?', sub.id);
}

/** Возврат платежа подписки. Если возвращён последний платёж — доступ закрывается сразу. */
export function endSubscriptionByRefund(ctx, payment, { by }) {
  const sub = one(ctx.db, 'SELECT * FROM subscriptions WHERE id = ?', payment.subscription_id);
  if (!sub) return { ended: false, revoked: 0 };
  const latest = one(ctx.db, 'SELECT id FROM payments WHERE subscription_id = ? ORDER BY COALESCE(sub_expires_at, 0) DESC, id DESC LIMIT 1', sub.id);
  const first = one(ctx.db, 'SELECT MIN(id) AS id FROM payments WHERE subscription_id = ?', sub.id);
  const out = { ended: false, revoked: 0, first: first && first.id === payment.id, sub };
  if (!latest || latest.id !== payment.id) return out;
  const t = ctx.now();
  run(ctx.db, "UPDATE subscriptions SET status = 'refunded', auto_renew = 0, paid_until = MIN(paid_until, ?), ended_at = ?, ended_reason = 'refund', updated_at = ? WHERE id = ?", t, t, t, sub.id);
  out.revoked = run(ctx.db, "UPDATE entitlements SET status = 'revoked', revoked_at = ?, revoke_reason = 'refund', revoked_by = ? WHERE order_id = ? AND kind = 'premium' AND status = 'active'", t, String(by), sub.order_id).changes;
  event(ctx, 'subscription_refunded', { ref: sub.id, tgId: sub.tg_id, data: { payment_id: payment.id, by: String(by) } });
  out.ended = true; out.sub = one(ctx.db, 'SELECT * FROM subscriptions WHERE id = ?', sub.id);
  return out;
}

/** Подписки, срок которых вышел: помечаем «закончилась» и снимаем право. Доступ по факту заканчивается ровно в paid_until (см. premiumState). */
export function expireSubscriptions(ctx) {
  return tx(ctx.db, () => {
    const t = ctx.now();
    const rows = all(ctx.db, "SELECT * FROM subscriptions WHERE status = 'active' AND paid_until + ? < ?", SUB_GRACE_MS, t);
    for (const s of rows) {
      run(ctx.db, "UPDATE subscriptions SET status = 'expired', ended_at = paid_until, ended_reason = ?, updated_at = ? WHERE id = ? AND status = 'active'", s.auto_renew ? 'not_renewed' : 'canceled', t, s.id);
      run(ctx.db, "UPDATE entitlements SET status = 'revoked', revoked_at = ?, revoke_reason = 'subscription_expired', revoked_by = 'system' WHERE order_id = ? AND kind = 'premium' AND status = 'active'", t, s.order_id);
      event(ctx, 'subscription_expired', { ref: s.id, tgId: s.tg_id, data: { reason: s.auto_renew ? 'not_renewed' : 'canceled', paid_until: s.paid_until } });
    }
    return rows.length;
  });
}

/* ---------------- отмена и возобновление автопродления ---------------- */
/** Telegram знает подписку по charge_id оплаты; пробуем первый платёж, затем последний (если они различаются). */
export async function editAtTelegram(ctx, sub, canceled) {
  const ids = [...new Set([sub.first_charge_id, sub.last_charge_id])];
  let err = null;
  for (const id of ids) {
    try { await ctx.tg.editUserStarSubscription(sub.tg_id, id, canceled); return { ok: true, chargeId: id }; }
    catch (e) { err = e; if (e && e.network) break; }
  }
  return { ok: false, error: err };
}

const CANCEL_FAIL = 'Не удалось отключить автопродление. Попробуйте позже или отключите в Telegram: Настройки → Звёзды → Подписки.';
const RESUME_FAIL = 'Не удалось возобновить автопродление. Если вы отключили подписку в самом Telegram, возобновите её там: Настройки → Звёзды → Подписки.';

export async function changeAutoRenew(ctx, tgId, canceled, { by = 'user', subId = null } = {}) {
  const now = ctx.now();
  const sub = subId != null ? one(ctx.db, 'SELECT * FROM subscriptions WHERE id = ? AND tg_id = ?', subId, tgId)
    : one(ctx.db, "SELECT * FROM subscriptions WHERE tg_id = ? AND status = 'active' AND paid_until > ? ORDER BY paid_until DESC LIMIT 1", tgId, now);
  if (!sub || !isLive(sub, now)) throw new HttpError(409, 'no_subscription', 'Подписка Premium сейчас не действует.');
  if (canceled && !sub.auto_renew) throw new HttpError(409, 'already_canceled', 'Автопродление уже отключено.');
  if (!canceled && sub.auto_renew) throw new HttpError(409, 'already_active', 'Автопродление уже включено.');
  const r = await editAtTelegram(ctx, sub, canceled);
  if (!r.ok) {
    tx(ctx.db, () => event(ctx, 'subscription_edit_failed', { ref: sub.id, tgId, data: { canceled, error: String((r.error && (r.error.description || r.error.message)) || '').slice(0, 200), network: !!(r.error && r.error.network) } }));
    ctx.log.warn('editUserStarSubscription не удался', { sub: sub.id, canceled, error: r.error && r.error.message });
    throw new HttpError(502, r.error && r.error.network ? 'telegram_unreachable' : 'telegram_rejected', canceled ? CANCEL_FAIL : RESUME_FAIL);
  }
  tx(ctx.db, () => {
    const t = ctx.now();
    run(ctx.db, 'UPDATE subscriptions SET auto_renew = ?, canceled_at = ?, canceled_by = ?, updated_at = ? WHERE id = ?', canceled ? 0 : 1, canceled ? t : null, canceled ? String(by) : null, t, sub.id);
    event(ctx, canceled ? 'subscription_canceled' : 'subscription_resumed', { ref: sub.id, tgId, data: { by: String(by), paid_until: sub.paid_until } });
    if (by !== 'user') audit(ctx, by, canceled ? 'subscription.cancel' : 'subscription.resume', sub.id, { tg_id: tgId });
  });
  return premiumState(ctx, tgId);
}

/** После возврата последнего платежа: отключить продление в Telegram (иначе Stars спишутся снова). Возвращает true, если получилось. */
export async function stopRenewalAfterRefund(ctx, sub) {
  const r = await editAtTelegram(ctx, sub, true);
  tx(ctx.db, () => event(ctx, r.ok ? 'subscription_renewal_stopped' : 'subscription_stop_failed', { ref: sub.id, tgId: sub.tg_id, data: r.ok ? {} : { error: String((r.error && (r.error.description || r.error.message)) || '').slice(0, 200) } }));
  return r.ok;
}

/* ---------------- админка ---------------- */
const stateOf = (s, now) => (s.status === 'refunded' ? 'refunded' : isLive(s, now) ? (s.auto_renew ? 'active' : 'canceled') : 'expired');

/** Сводка по подписке. Деньги — только факт в Stars; перевод в доллары ориентировочный и отдельный. */
export function premiumAdminView(ctx, days = 30) {
  const D = [7, 30, 90, 365].includes(Number(days)) ? Number(days) : 30;
  const now = ctx.now(), since = now - D * DAY, tz = ctx.cfg.statsTz;
  const subs = all(ctx.db, 'SELECT * FROM subscriptions');
  const counts = { active: 0, canceled: 0, expired: 0, refunded: 0, total: subs.length };
  for (const s of subs) counts[stateOf(s, now)]++;
  const pays = all(ctx.db, 'SELECT id, subscription_id, amount, status, created_at, refunded_at FROM payments WHERE subscription_id IS NOT NULL ORDER BY id');
  const firstOf = new Map();
  for (const p of pays) if (!firstOf.has(p.subscription_id)) firstOf.set(p.subscription_id, p.id);
  const inWin = ts => ts != null && ts >= since;
  let newSubs = 0, renewals = 0, gross = 0, refundedStars = 0, refunds = 0;
  const bucket = new Map();
  const dk = ts => dayKey(ts, tz);
  for (const p of pays) {
    const isFirst = firstOf.get(p.subscription_id) === p.id;
    if (inWin(p.created_at)) {
      gross += p.amount; if (isFirst) newSubs++; else renewals++;
      const k = dk(p.created_at), b = bucket.get(k) || { key: k, new: 0, renewals: 0, stars: 0 };
      if (isFirst) b.new++; else b.renewals++; b.stars += p.amount; bucket.set(k, b);
    }
    if (p.status === 'refunded' && inWin(p.refunded_at)) { refundedStars += p.amount; refunds++; }
  }
  const endedInWin = subs.filter(s => (s.ended_reason === 'not_renewed' || s.ended_reason === 'canceled') && inWin(s.ended_at));
  const liveAuto = subs.filter(s => isLive(s, now) && s.auto_renew), liveCanceled = subs.filter(s => isLive(s, now) && !s.auto_renew);
  const paidSubs = subs.filter(s => s.status !== 'refunded');
  const avgPeriods = paidSubs.length ? paidSubs.reduce((a, s) => a + 1 + s.renewals, 0) / paidSubs.length : null;
  const avgDays = paidSubs.length ? paidSubs.reduce((a, s) => a + ((s.ended_at && s.status !== 'active' ? s.ended_at : Math.min(now, s.paid_until)) - s.started_at) / DAY, 0) / paidSubs.length : null;
  const round = (v, n = 2) => (v == null ? null : Math.round(v * 10 ** n) / 10 ** n);
  const net = gross - refundedStars, rate = ctx.cfg.starUsdEstimate;
  return {
    generated_at: now, days: D, tz, currency: 'XTR', counts,
    window: {
      new_subscriptions: newSubs, renewals, ended_not_renewed: endedInWin.length, refunds,
      gross_stars: gross, refunded_stars: refundedStars, net_stars: net,
      renewal_rate: renewals + endedInWin.length ? round(renewals / (renewals + endedInWin.length), 3) : null
    },
    cancel_share: liveAuto.length + liveCanceled.length ? round(liveCanceled.length / (liveAuto.length + liveCanceled.length), 3) : null,
    retention: { avg_paid_periods: round(avgPeriods), avg_days: round(avgDays, 1) },
    expected_next_renewals_stars: liveAuto.reduce((a, s) => a + s.amount, 0),
    series: [...bucket.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
    estimate: { rate_usd_per_star: rate, net_usd: round(net * rate), note: 'Ориентировочный перевод по курсу из STAR_USD_ESTIMATE. Это не прибыль и не гарантия выплаты: условия вывода определяет Telegram. «Ожидаемые продления» — оценка: она предполагает, что все действующие подписчики продлятся.' }
  };
}

export function premiumSubscribers(ctx, { status = '', limit = 50, offset = 0 } = {}) {
  const now = ctx.now();
  const rows = all(ctx.db, `SELECT s.*, u.username, u.first_name,
      (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.subscription_id = s.id AND p.status IN ('succeeded','refund_pending')) AS paid_stars
    FROM subscriptions s LEFT JOIN users u ON u.tg_id = s.tg_id ORDER BY s.id DESC`);
  const list = rows.map(s => ({
    id: s.id, tg_id: s.tg_id, username: s.username, first_name: s.first_name, state: stateOf(s, now), started_at: s.started_at, paid_until: s.paid_until,
    auto_renew: !!s.auto_renew && isLive(s, now), renewals: s.renewals, amount: s.amount, paid_stars: s.paid_stars, canceled_at: s.canceled_at, canceled_by: s.canceled_by,
    ended_at: s.ended_at, ended_reason: s.ended_reason
  })).filter(s => !status || s.state === status);
  return { total: list.length, items: list.slice(offset, offset + limit) };
}

export const subscriptionsOf = (ctx, tgId) => all(ctx.db, 'SELECT * FROM subscriptions WHERE tg_id = ? ORDER BY id DESC', tgId).map(s => ({ ...s, state: stateOf(s, ctx.now()) }));
export const subOfPayload = (ctx, orderId) => one(ctx.db, 'SELECT * FROM subscriptions WHERE order_id = ?', orderId);
