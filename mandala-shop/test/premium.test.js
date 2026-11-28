// Подписка Mandala Premium (Telegram Stars, раз в 30 дней): первая оплата, продления, отмена и возобновление,
// истечение, возвраты, сверка, защита от дублей, доступ к аналитике, админ-данные, миграция базы.
// Telegram здесь имитирован: поведение editUserStarSubscription — модель по документации, а не настоящий сервер (см. test/helpers.js).
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { BOT_COMMANDS } from '../src/telegram.js';
import { SCHEMA_VERSION, openDb } from '../src/db.js';
import { ADMIN_ID, BOT_TOKEN, WEBHOOK_SECRET, startServer } from './helpers.js';

const DAY = 86400e3, P = 30 * DAY;
let t;
before(async () => { t = await startServer({ timeoutMs: 400 }); });
after(async () => { await t.close(); });
beforeEach(() => t.clock.advance(61000));

let n = 0;
const newUser = () => 11000 + (++n);
const subRow = u => t.q1('SELECT * FROM subscriptions WHERE tg_id = ? ORDER BY id DESC', u);
const payRow = chargeId => t.q1('SELECT * FROM payments WHERE charge_id = ?', chargeId);
const prem = async u => (await t.as(u).get('/api/premium')).json.premium;
const premEnts = u => t.q("SELECT * FROM entitlements WHERE tg_id = ? AND kind = 'premium' ORDER BY id", u);
const subscribe = async (u, o) => { const b = await t.buy(u, 'premium_30', o); assert.equal(b.paid, true, JSON.stringify(b.answer)); return b; };
const cmd = async (u, text) => {
  const before = t.mock.messagesTo(u).length;
  await t.webhook({ update_id: t.nextUpdateId(), message: { message_id: 1, date: 1, chat: { id: u, type: 'private' }, from: { id: u, first_name: 'U' }, text } });
  return t.mock.messagesTo(u).slice(before).map(m => m.text).join('\n');
};
const events = (type, ref) => t.q('SELECT * FROM events_log WHERE type = ? AND ref = ?', type, String(ref));

test('счёт на подписку: ровно 30 дней, Stars, 150; в общем каталоге Premium нет, на экране Premium он доступен', async () => {
  const u = newUser();
  const ord = await t.order(u, 'premium_30');
  const inv = t.mock.invoices.get(ord.invoice_link);
  assert.equal(inv.subscription_period, 2592000);
  assert.equal(inv.currency, 'XTR');
  assert.equal(inv.amount, 150);
  const cat = await t.as(u).get('/api/catalog');
  assert.ok(!cat.json.products.some(p => p.id === 'premium_30'), 'подписка продаётся отдельным экраном');
  assert.ok(!cat.json.categories.some(c => c.id === 'premium'));
  const p = await prem(u);
  assert.equal(p.status, 'none');
  assert.equal(p.active, false);
  assert.equal(p.price_stars, 150);
  assert.equal(p.purchasable, true);
});

test('pre_checkout не выдаёт Premium; доступ появляется только после successful_payment', async () => {
  const u = newUser();
  const ord = await t.order(u, 'premium_30');
  const inv = t.mock.invoices.get(ord.invoice_link);
  await t.webhook(t.preCheckoutUpdate({ userId: u, payload: inv.payload, amount: inv.amount }));
  assert.equal((await prem(u)).active, false);
  assert.equal(subRow(u), null);
  assert.equal(premEnts(u).length, 0);
});

test('первая оплата: подписка, право, срок из Telegram, сообщение пользователю, права в /api/me', async () => {
  const u = newUser();
  const b = await subscribe(u);
  const s = subRow(u);
  assert.equal(s.status, 'active');
  assert.equal(s.auto_renew, 1);
  assert.equal(s.renewals, 0);
  assert.equal(s.first_charge_id, b.chargeId);
  assert.equal(s.last_charge_id, b.chargeId);
  assert.equal(s.paid_until, b.update.message.successful_payment.subscription_expiration_date * 1000);
  const pay = payRow(b.chargeId);
  assert.equal(pay.is_recurring, 1);
  assert.equal(pay.is_first_recurring, 1);
  assert.equal(pay.subscription_id, s.id);
  assert.equal(premEnts(u).length, 1);
  const p = await prem(u);
  assert.equal(p.active, true);
  assert.equal(p.status, 'active');
  assert.equal(p.until, s.paid_until);
  assert.equal(p.auto_renew, true);
  assert.equal(p.can_cancel, true);
  assert.equal(p.can_resume, false);
  const r = await t.rights(u);
  assert.equal(r.premium.active, true);
  assert.ok(!r.items.some(i => i.kind === 'premium'), 'Premium не смешивается с обычными правами');
  assert.ok(t.mock.messagesTo(u).some(m => /Premium подключён до/.test(m.text) && /раз в 30 дней/.test(m.text)));
  assert.equal(t.mock.subOf(u).canceledBy, null);
});

test('повторная доставка того же платежа не создаёт вторую подписку и второе право', async () => {
  const u = newUser();
  const b = await subscribe(u);
  const again = await t.webhook(b.update);
  assert.equal(again.status, 200);
  const sameCharge = t.successfulPaymentUpdate({ userId: u, payload: b.update.message.successful_payment.invoice_payload, amount: 150, chargeId: b.chargeId, recurring: true, first: true });
  assert.equal((await t.webhook(sameCharge)).status, 200);
  assert.equal(t.q('SELECT * FROM subscriptions WHERE tg_id = ?', u).length, 1);
  assert.equal(t.q('SELECT * FROM payments WHERE tg_id = ?', u).length, 1);
  assert.equal(premEnts(u).length, 1);
});

test('вторая подписка при действующей блокируется, а после окончания покупка снова возможна', async () => {
  const u = newUser();
  await subscribe(u);
  const r = await t.as(u).post('/api/orders', { product_id: 'premium_30' });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'already_premium');
  assert.equal((await prem(u)).purchasable, false);
  t.clock.advance(P + DAY);                              // продления не было
  t.app.jobs.housekeeping();
  assert.equal((await prem(u)).purchasable, true);
  const b = await subscribe(u);
  assert.equal(b.paid, true);
  assert.equal(t.q('SELECT * FROM subscriptions WHERE tg_id = ?', u).length, 2);
});

test('продление: срок растёт, новый платёж привязан к подписке, право не дублируется; дубль продления игнорируется', async () => {
  const u = newUser();
  const b = await subscribe(u);
  const first = subRow(u);
  t.clock.advance(P);
  const r = await t.renew(u);
  assert.equal(r.res.status, 200);
  const s = subRow(u);
  assert.equal(s.renewals, 1);
  assert.equal(s.first_charge_id, b.chargeId);
  assert.equal(s.last_charge_id, r.chargeId);
  assert.ok(s.paid_until > first.paid_until);
  assert.equal(s.paid_until, r.update.message.successful_payment.subscription_expiration_date * 1000);
  const pay = payRow(r.chargeId);
  assert.equal(pay.is_recurring, 1);
  assert.equal(pay.is_first_recurring, 0);
  assert.equal(pay.subscription_id, s.id);
  assert.equal(premEnts(u).length, 1);
  assert.equal((await prem(u)).renewals, 1);
  await t.webhook(r.update);                              // Telegram прислал то же обновление ещё раз
  await t.webhook(t.successfulPaymentUpdate({ userId: u, payload: r.update.message.successful_payment.invoice_payload, amount: 150, chargeId: r.chargeId, recurring: true }));
  assert.equal(subRow(u).renewals, 1);
  assert.equal(t.q('SELECT * FROM payments WHERE tg_id = ?', u).length, 2);
});

test('неправдоподобная дата окончания от Telegram не принимается: срок считается сам и событие помечено', async () => {
  const u = newUser();
  const b = await subscribe(u, { update: { expires: Math.floor(t.clock.now() / 1000) + 400 * 86400 } });
  const s = subRow(u);
  assert.equal(s.paid_until, s.started_at + P);
  assert.equal(JSON.parse(events('subscription_started', s.id)[0].data).suspicious, true);
  assert.ok(b.paid);
});

test('отключение автопродления: Telegram получает запрос, доступ сохраняется до конца срока, продлений больше нет', async () => {
  const u = newUser();
  await subscribe(u);
  const c = await t.as(u).post('/api/premium/cancel');
  assert.equal(c.status, 200, c.text);
  assert.equal(c.json.premium.status, 'canceled');
  assert.equal(c.json.premium.active, true);
  assert.equal(c.json.premium.can_resume, true);
  assert.equal(t.mock.subOf(u).canceledBy, 'bot');
  assert.equal(t.mock.callsOf('editUserStarSubscription').at(-1).params.is_canceled, true);
  assert.equal(subRow(u).canceled_by, 'user');
  const again = await t.as(u).post('/api/premium/cancel');
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'already_canceled');
  assert.equal((await t.rights(u)).premium.active, true, 'оплаченный период действует');
  t.clock.advance(P + 1000);
  assert.equal(await t.renew(u), null, 'Telegram не списывает отключённую подписку');
  assert.equal((await prem(u)).active, false, 'доступ закончился ровно в конце периода, даже до служебной очистки');
  assert.equal((await prem(u)).status, 'expired');
});

test('возобновление автопродления до конца срока возвращает подписку в обычный режим', async () => {
  const u = newUser();
  await subscribe(u);
  await t.as(u).post('/api/premium/cancel');
  const r = await t.as(u).post('/api/premium/resume');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.premium.status, 'active');
  assert.equal(r.json.premium.auto_renew, true);
  assert.equal(t.mock.subOf(u).canceledBy, null);
  assert.equal(subRow(u).canceled_at, null);
  const twice = await t.as(u).post('/api/premium/resume');
  assert.equal(twice.status, 409);
  assert.equal(twice.json.error.code, 'already_active');
  t.clock.advance(P);
  assert.ok(await t.renew(u), 'продление идёт как обычно');
});

test('подписку отключили в самом Telegram: бот не может её возобновить, пользователь получает понятную подсказку, состояние не меняется', async () => {
  const u = newUser();
  await subscribe(u);
  await t.as(u).post('/api/premium/cancel');
  t.mock.userCancelSub(u);
  const r = await t.as(u).post('/api/premium/resume');
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, 'telegram_rejected');
  assert.match(r.json.error.message, /Настройки → Звёзды → Подписки/);
  assert.equal(subRow(u).auto_renew, 0);
  assert.equal((await prem(u)).can_resume, true);
  assert.equal(events('subscription_edit_failed', subRow(u).id).length, 1);
});

test('какой номер платежа принимает Telegram, заранее не известно: сервер пробует первый и последний', async () => {
  const a = newUser(), b2 = newUser();
  // политика «только последний платёж»
  t.mock.subPolicy = 'last';
  await subscribe(a);
  t.clock.advance(P); await t.renew(a);
  const before = t.mock.callsOf('editUserStarSubscription').length;
  assert.equal((await t.as(a).post('/api/premium/cancel')).status, 200);
  const calls = t.mock.callsOf('editUserStarSubscription').slice(before);
  assert.equal(calls.length, 2, 'первый платёж отклонён, второй принят');
  assert.equal(calls[0].params.telegram_payment_charge_id, subRow(a).first_charge_id);
  assert.equal(calls[1].params.telegram_payment_charge_id, subRow(a).last_charge_id);
  assert.equal(t.mock.subOf(a).canceledBy, 'bot');
  // политика «только первый платёж»
  t.mock.subPolicy = 'first';
  await subscribe(b2);
  t.clock.advance(P); await t.renew(b2);
  assert.equal((await t.as(b2).post('/api/premium/cancel')).status, 200);
  assert.equal(t.mock.subOf(b2).canceledBy, 'bot');
  t.mock.subPolicy = 'any';
});

test('Telegram недоступен при отключении: понятная ошибка, автопродление остаётся включённым, сбой записан', async () => {
  const u = newUser();
  await subscribe(u);
  t.mock.failNext('editUserStarSubscription', { network: true, times: 1 });
  const r = await t.as(u).post('/api/premium/cancel');
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, 'telegram_unreachable');
  assert.equal(subRow(u).auto_renew, 1);
  assert.equal(t.mock.subOf(u).canceledBy, null);
  assert.equal(events('subscription_edit_failed', subRow(u).id).length, 1);
  assert.equal((await t.as(u).post('/api/premium/cancel')).status, 200, 'повторная попытка проходит');
});

test('отключать и возобновлять нечего без подписки; чужая подписка недоступна', async () => {
  const a = newUser(), b = newUser();
  assert.equal((await t.as(a).post('/api/premium/cancel')).json.error.code, 'no_subscription');
  assert.equal((await t.as(a).post('/api/premium/resume')).json.error.code, 'no_subscription');
  await subscribe(b);
  assert.equal((await t.as(a).post('/api/premium/cancel')).status, 409, 'пользователь A не может отключить подписку B');
  assert.equal(subRow(b).auto_renew, 1);
  assert.equal((await t.req('POST', '/api/premium/cancel')).status, 401);
});

test('подписка не продлилась: доступ закрывается в срок, служебная очистка снимает право, позднее продление всё возвращает', async () => {
  const u = newUser();
  await subscribe(u);
  const until = subRow(u).paid_until;
  t.clock.advance(P - DAY);
  assert.equal((await prem(u)).active, true);
  t.clock.advance(DAY + 1000);                            // срок вышел, продления нет
  assert.equal((await prem(u)).active, false);
  assert.equal(premEnts(u)[0].status, 'active', 'запись права закрывает служебная очистка (6 часов запаса на задержку продления)');
  t.clock.advance(7 * 3600e3);
  t.app.jobs.housekeeping();
  assert.equal(subRow(u).status, 'expired');
  assert.equal(subRow(u).ended_reason, 'not_renewed');
  assert.equal(subRow(u).ended_at, until);
  assert.equal(premEnts(u)[0].status, 'revoked');
  assert.equal((await t.rights(u)).premium.active, false);
  // Telegram всё-таки списал Stars позже (повторная попытка): подписка оживает
  const r = await t.renew(u);
  assert.equal(r.res.status, 200);
  assert.equal(subRow(u).status, 'active');
  assert.equal(subRow(u).renewals, 1);
  assert.equal(premEnts(u)[0].status, 'active');
  assert.equal((await prem(u)).active, true);
  assert.equal(premEnts(u).length, 1);
});

test('сверка находит пропущенное продление и продлевает подписку; повторная сверка ничего не меняет', async () => {
  const u = newUser();
  await subscribe(u);
  t.clock.advance(P);
  const r = await t.renew(u, { missedWebhook: true });
  assert.equal(r.missed, true);
  assert.equal(payRow(r.chargeId), null);
  assert.equal((await prem(u)).active, false, 'без вебхука сервер о продлении не знает');
  const rec = await t.admin.post('/api/admin/reconcile', {});
  assert.equal(rec.status, 200, rec.text);
  assert.equal(payRow(r.chargeId).source, 'reconcile');
  assert.equal(subRow(u).renewals, 1);
  assert.equal((await prem(u)).active, true);
  assert.ok(subRow(u).paid_until > t.clock.now(), 'срок продлён от прежней даты окончания');
  const again = await t.admin.post('/api/admin/reconcile', {});
  assert.equal(again.json.result.new_payments, 0);
  assert.equal(subRow(u).renewals, 1);
});

test('возврат последнего платежа закрывает доступ сразу и останавливает продление в Telegram', async () => {
  const u = newUser();
  const b = await subscribe(u);
  const r = await t.admin.post(`/api/admin/payments/${payRow(b.chargeId).id}/refund`, { reason: 'тест' });
  assert.equal(r.status, 200, r.text);
  assert.equal(subRow(u).status, 'refunded');
  assert.equal(subRow(u).auto_renew, 0);
  assert.ok(subRow(u).paid_until <= t.clock.now());
  assert.equal(premEnts(u)[0].status, 'revoked');
  const p = await prem(u);
  assert.equal(p.active, false);
  assert.equal(p.status, 'refunded');
  assert.equal(t.mock.subOf(u).canceledBy, 'bot', 'продление отключено, Stars больше не спишутся');
  assert.equal((await t.rights(u)).premium.active, false);
  assert.equal(await t.renew(u), null);
  assert.equal(t.mock.refunded(b.chargeId), true);
});

test('возврат более раннего платежа не закрывает доступ, а сбой отключения продления сообщается владельцу', async () => {
  const u = newUser(), v = newUser();
  const b = await subscribe(u);
  t.clock.advance(P);
  const r2 = await t.renew(u);
  assert.equal((await t.admin.post(`/api/admin/payments/${payRow(b.chargeId).id}/refund`, {})).status, 200);
  assert.equal(subRow(u).status, 'active', 'оплаченный период продления остаётся');
  assert.equal((await prem(u)).active, true);
  assert.equal(r2.res.status, 200);

  const b2 = await subscribe(v);
  const adminMsgs = () => t.mock.messagesTo(ADMIN_ID).length;
  const before = adminMsgs();
  t.mock.failNext('editUserStarSubscription', { code: 400, description: 'Bad Request: test', times: 1 });
  assert.equal((await t.admin.post(`/api/admin/payments/${payRow(b2.chargeId).id}/refund`, {})).status, 200);
  assert.equal(subRow(v).status, 'refunded');
  assert.equal(t.mock.subOf(v).canceledBy, null, 'Telegram отказал');
  assert.ok(adminMsgs() > before, 'владелец получил сообщение о ручной проверке');
  assert.equal(events('subscription_stop_failed', subRow(v).id).length, 1);
});

test('продление после возврата не возвращает доступ и попадает в разбор', async () => {
  const u = newUser();
  const b = await subscribe(u);
  await t.admin.post(`/api/admin/payments/${payRow(b.chargeId).id}/refund`, {});
  t.clock.advance(P);
  const late = t.successfulPaymentUpdate({ userId: u, payload: b.update.message.successful_payment.invoice_payload, amount: 150, chargeId: t.mock.charge(u, { amount: 150, payload: b.update.message.successful_payment.invoice_payload }), recurring: true });
  await t.webhook(late);
  const pay = payRow(late.message.successful_payment.telegram_payment_charge_id);
  assert.equal(pay.status, 'anomaly');
  assert.equal(pay.anomaly, 'subscription_refunded');
  assert.equal((await prem(u)).active, false);
  assert.ok(t.mock.messagesTo(ADMIN_ID).some(m => /subscription_refunded/.test(m.text)));
});

test('неверная сумма и чужой плательщик — разбор, доступ не выдаётся', async () => {
  const u = newUser(), v = newUser();
  const ord = await t.order(u, 'premium_30');
  const inv = t.mock.invoices.get(ord.invoice_link);
  const wrong = t.successfulPaymentUpdate({ userId: u, payload: inv.payload, amount: 1, chargeId: t.mock.charge(u, { amount: 1, payload: inv.payload }), recurring: true, first: true, expires: t.mock.clock() + 2592000 });
  await t.webhook(wrong);
  assert.equal(payRow(wrong.message.successful_payment.telegram_payment_charge_id).anomaly, 'amount_mismatch');
  const other = t.successfulPaymentUpdate({ userId: v, payload: inv.payload, amount: 150, chargeId: t.mock.charge(v, { amount: 150, payload: inv.payload }), recurring: true, first: true });
  await t.webhook(other);
  assert.equal(payRow(other.message.successful_payment.telegram_payment_charge_id).anomaly, 'user_mismatch');
  assert.equal(subRow(u), null);
  assert.equal(subRow(v), null);
  assert.equal((await prem(u)).active, false);
  assert.equal((await prem(v)).active, false);
});

test('Premium нельзя выдать или отозвать вручную через обычные права: только оплата и возврат', async () => {
  const u = newUser();
  const g = await t.admin.post('/api/admin/grant', { tg_id: u, product_id: 'premium_30', reason: 'тест' });
  assert.equal(g.status, 409, g.text);
  assert.equal(g.json.error.code, 'not_grantable');
  await subscribe(u);
  const rv = await t.admin.post(`/api/admin/entitlements/${premEnts(u)[0].id}/revoke`, { reason: 'тест' });
  assert.equal(rv.status, 409, rv.text);
  assert.equal(rv.json.error.code, 'use_refund');
  assert.equal((await prem(u)).active, true);
});

test('аналитика: по умолчанию открыта всем; в режиме premium сервер пускает только подписчиков и сам считает срок', async () => {
  const u = newUser();
  const free = await t.as(u).get('/api/analytics/access');
  assert.equal(free.json.access.allowed, true);
  assert.equal(free.json.access.mode, 'free');
  assert.equal(free.json.premium.analytics_gate, false);

  const g = await startServer({ timeoutMs: 400, env: { ANALYTICS_ACCESS: 'premium' } });
  try {
    const a = 12001, b = 12002;
    const no = await g.as(a).get('/api/analytics/access');
    assert.equal(no.json.access.allowed, false);
    assert.equal(no.json.access.reason, 'premium_required');
    assert.equal(no.json.premium.analytics_gate, true);
    assert.equal((await g.as(a).get('/api/catalog')).json.shop.analytics_access, 'premium');
    const bought = await g.buy(b, 'premium_30');
    assert.equal(bought.paid, true);
    const yes = await g.as(b).get('/api/analytics/access');
    assert.equal(yes.json.access.allowed, true);
    assert.equal(yes.json.access.reason, 'premium');
    assert.equal((await g.as(b).post('/api/premium/cancel')).status, 200);
    assert.equal((await g.as(b).get('/api/analytics/access')).json.access.allowed, true, 'после отключения автопродления доступ до конца оплаченного периода');
    g.clock.advance(P + 1000);
    assert.equal((await g.as(b).get('/api/analytics/access')).json.access.allowed, false, 'срок вышел — доступ закрыт без участия клиента');
    assert.equal((await g.req('GET', '/api/analytics/access')).status, 401);
  } finally { await g.close(); }
});

test('бот: /premium показывает статус, дату и способ управлять подпиской', async () => {
  const u = newUser();
  assert.match(await cmd(u, '/premium'), /150 Stars за 30 дней/);
  await subscribe(u);
  const active = await cmd(u, '/premium');
  assert.match(active, /активен до/);
  assert.match(active, /раз в 30 дней спишется 150 Stars/);
  assert.match(active, /Настройки → Звёзды → Подписки/);
  await t.as(u).post('/api/premium/cancel');
  assert.match(await cmd(u, '/premium'), /автопродление отключено/);
  assert.ok(BOT_COMMANDS.some(c => c.command === 'premium'), 'команда зарегистрирована в меню бота');
  assert.match(await cmd(u, '/help'), /\/premium/);
});

test('условия покупки описывают подписку: период, автопродление, отключение, возврат', async () => {
  const r = await t.req('GET', '/api/terms');
  assert.match(r.json.text, /Premium/);
  assert.match(r.json.text, /раз в 30 дней/);
  assert.match(r.json.text, /Настройки → Звёзды → Подписки/);
});

test('админка: сводка, список подписчиков, отключение и возобновление, карточка пользователя', async () => {
  const u = newUser();
  await subscribe(u);
  t.clock.advance(P); await t.renew(u);
  const sum = await t.admin.get('/api/admin/premium?days=30');
  assert.equal(sum.status, 200, sum.text);
  assert.equal(sum.json.currency, 'XTR');
  assert.ok(sum.json.counts.active >= 1);
  assert.ok(sum.json.window.gross_stars >= 150);
  assert.ok(sum.json.window.renewals >= 1);
  assert.equal(sum.json.window.net_stars, sum.json.window.gross_stars - sum.json.window.refunded_stars);
  assert.match(sum.json.estimate.note, /не прибыль/);
  assert.equal(sum.json.analytics_access, 'free');
  assert.equal((await t.admin.get('/api/admin/premium?days=abc')).json.days, 30);
  const subs = await t.admin.get('/api/admin/premium/subscribers?status=active');
  assert.ok(subs.json.items.some(s => s.tg_id === u && s.renewals === 1 && s.auto_renew === true));
  const id = subRow(u).id;
  const c = await t.admin.post(`/api/admin/premium/${id}/cancel`, {});
  assert.equal(c.status, 200, c.text);
  assert.equal(c.json.premium.status, 'canceled');
  assert.equal(subRow(u).canceled_by, 'tg:' + ADMIN_ID);
  assert.equal((await t.admin.post(`/api/admin/premium/${id}/resume`, {})).json.premium.status, 'active');
  assert.equal((await t.admin.post('/api/admin/premium/999999/cancel', {})).status, 404);
  const card = await t.admin.get('/api/admin/users/' + u);
  assert.equal(card.json.subscriptions.length, 1);
  assert.equal(card.json.subscriptions[0].state, 'active');
  const pays = await t.admin.get('/api/admin/payments');
  assert.ok(pays.json.payments.some(p => p.subscription_id === id && p.is_recurring === 1));
  assert.equal((await t.as(u).get('/api/admin/premium')).status, 403, 'обычному пользователю админка недоступна');
  assert.equal((await t.as(u).post(`/api/admin/premium/${id}/cancel`, {})).status, 403);
});

test('миграция базы до схемы 3 на существующих данных: платежи и заказы целы, подписки работают', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mandala-mig-'));
  try {
    const file = path.join(dir, 'old.sqlite');
    let db = openDb(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`INSERT INTO users(tg_id, first_name, created_at, last_seen_at) VALUES (42, 'Old', 1, 1)`);
    db.exec(`INSERT INTO orders(id, tg_id, product_id, product_snapshot, amount, status, created_at, updated_at, expires_at) VALUES ('ord_old', 42, 'slot_1', '{}', 50, 'paid', 1, 1, 9)`);
    db.exec(`INSERT INTO payments(charge_id, order_id, tg_id, amount, currency, payload, status, source, created_at) VALUES ('chg_old', 'ord_old', 42, 50, 'XTR', 'ord_old', 'succeeded', 'webhook', 1)`);
    // возвращаем базу в состояние «до подписок»
    db.exec('DROP INDEX idx_payments_sub; DROP TABLE subscriptions;');
    for (const c of ['is_recurring', 'is_first_recurring', 'sub_expires_at', 'subscription_id']) db.exec(`ALTER TABLE payments DROP COLUMN ${c}`);
    db.exec('PRAGMA user_version = 2');
    db.close();

    db = openDb(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
    const p = db.prepare("SELECT * FROM payments WHERE charge_id = 'chg_old'").get();
    assert.equal(p.amount, 50);
    assert.equal(p.is_recurring, 0);
    assert.equal(p.subscription_id, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM subscriptions').get().n, 0);
    assert.equal(db.prepare("SELECT status FROM orders WHERE id = 'ord_old'").get().status, 'paid');
    db.close();
    db = openDb(file);                                    // повторное открытие ничего не ломает
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('настройки: ANALYTICS_ACCESS принимает только free и premium', () => {
  const good = { BOT_TOKEN, WEBHOOK_SECRET, PUBLIC_URL: 'https://shop.test', ADMIN_IDS: '1001' };
  assert.equal(loadConfig(good).analyticsAccess, 'free');
  assert.equal(loadConfig({ ...good, ANALYTICS_ACCESS: ' Premium ' }).analyticsAccess, 'premium');
  assert.throws(() => loadConfig({ ...good, ANALYTICS_ACCESS: 'paid' }), /ANALYTICS_ACCESS/);
});
