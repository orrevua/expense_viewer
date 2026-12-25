'use server';

// PIX charge page. Two sides:
// - the person who owes you, on /pagar/<token>: no login, only the private link (and an optional PIN);
//   sees only that panel, chooses what to pay, gets a PIX to your key and taps "Paguei";
// - you (logged in): create/turn off links, approve or reject payments, undo an approval.
// Nothing in the Installments tab is changed, except that approving inserts pix_payments rows
// (like "Registrar pagamento" already does) with the note "cobranca:<id>".

import crypto from 'crypto';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { supabase } from '@/lib/supabase';
import { getSessionUser } from '@/actions/auth';
import { generatePixCode } from '@/utils/pixGenerator';
import { buildMonths, priceSelection, effectiveStatus, paymentsPerMonth, CHARGE_TTL_MS, NOTE_PREFIX, brl } from '@/lib/charges';
import { notifyOwner, pushConfigured } from '@/lib/push';

const SECRET = process.env.SESSION_SECRET || process.env.SHAREABLE_UUID_KEY || 'fallback-dev-secret';
const MAX_CHARGES_PER_HOUR = 10;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MINUTES = 15;
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(String(s)).digest('hex');
const pinHash = (linkId, pin) => hmac(`pin:${linkId}:${pin}`);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fail = (error) => ({ ok: false, error });

function check(error) {
  if (error) throw new Error(error.message || 'Erro no banco de dados.');
}

function pixConfig() {
  const { PIX_KEY, PIX_NAME, PIX_CITY } = process.env;
  return PIX_KEY && PIX_NAME && PIX_CITY ? { key: PIX_KEY, name: PIX_NAME, city: PIX_CITY } : null;
}

async function safe(fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    return fail(e.message || 'Algo deu errado. Tente de novo.');
  }
}

// ---------- data shared by both sides ----------

// Items of the given charges, fetched on their own (no embedded select, so it does not depend on
// Supabase knowing the relationship between the two tables).
async function attachItems(charges) {
  if (!charges.length) return charges;
  const { data, error } = await supabase.from('pix_charge_items').select('*').in('charge_id', charges.map((c) => c.id));
  check(error);
  const byCharge = new Map();
  for (const it of data || []) {
    if (!byCharge.has(it.charge_id)) byCharge.set(it.charge_id, []);
    byCharge.get(it.charge_id).push(it);
  }
  return charges.map((c) => ({ ...c, items: byCharge.get(c.id) || [] }));
}

async function loadPanel(dashboardId) {
  const [history, payments, charges] = await Promise.all([
    supabase.from('monthly_history').select('*').eq('dashboard_id', dashboardId).order('sort_date', { ascending: true }),
    supabase.from('pix_payments').select('month, amount, note, created_at').eq('dashboard_id', dashboardId),
    supabase.from('pix_charges').select('*').eq('dashboard_id', dashboardId).order('created_at', { ascending: false }).limit(200),
  ]);
  check(history.error); check(payments.error); check(charges.error);
  const now = Date.now();
  const list = (await attachItems(charges.data || [])).map((c) => ({ ...c, total: Number(c.total), status: effectiveStatus(c, now), items: (c.items || []).map((i) => ({ ...i, amount: Number(i.amount), item_amount: Number(i.item_amount) })) }));
  return { months: buildMonths({ history: history.data || [], payments: payments.data || [], charges: list, now }), charges: list };
}

// Lazily stores "expired" for generated charges past 24h (the reading side already treats them so).
async function persistExpired(charges) {
  const ids = charges.filter((c) => c.status === 'expired').map((c) => c.id);
  if (ids.length) await supabase.from('pix_charges').update({ status: 'expired' }).in('id', ids).eq('status', 'generated');
}

const publicCharge = (c) => ({
  id: c.id, total: c.total, status: c.status, isPartial: c.is_partial, pixCode: ['generated', 'expired'].includes(c.status) ? c.pix_code : null,
  expiresAt: c.expires_at, createdAt: c.created_at, paidMarkedAt: c.paid_marked_at, decidedAt: c.decided_at,
  rejectReason: c.reject_reason,
  items: c.items.map((i) => ({ month: i.month, key: i.item_key, name: i.item_name, amount: i.amount, itemAmount: i.item_amount })),
});

// ---------- the person's side (/pagar/<token>) ----------

async function linkFromToken(token) {
  if (!supabase) throw new Error('Banco de dados não configurado.');
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const { data, error } = await supabase.from('payer_links').select('*').eq('token_hash', sha256(token)).eq('active', true).maybeSingle();
  check(error);
  return data || null;
}

const pinCookieName = (linkId) => `pagar_${linkId.slice(0, 8)}`;
function pinOk(link) {
  if (!link.pin_hash) return true;
  const v = cookies().get(pinCookieName(link.id))?.value;
  return !!v && v === hmac(`pinok:${link.id}:${link.pin_hash}`);
}

async function payerContext(token) {
  const link = await linkFromToken(token);
  if (!link) return { error: 'notfound' };
  if (!pinOk(link)) return { error: 'pin', link };
  return { link };
}

export async function getPayerPage(token) {
  return safe(async () => {
    const ctx = await payerContext(token);
    if (ctx.error === 'notfound') return { ok: false, notFound: true };
    const { data: dash } = await supabase.from('dashboards').select('name').eq('id', ctx.link.dashboard_id).maybeSingle();
    if (ctx.error === 'pin') return { ok: true, needPin: true, payerName: ctx.link.payer_name };
    await supabase.from('payer_links').update({ last_access_at: new Date().toISOString() }).eq('id', ctx.link.id);
    const { months, charges } = await loadPanel(ctx.link.dashboard_id);
    await persistExpired(charges);
    const mine = charges.filter((c) => c.payer_link_id === ctx.link.id);
    return {
      ok: true,
      payerName: ctx.link.payer_name,
      panelName: dash?.name || '',
      pixReady: !!pixConfig(),
      months: months.map((m) => ({ ...m, items: m.items.map((i) => ({ ...i, lockedByMine: !!i.lockedBy && mine.some((c) => c.id === i.lockedBy) })) })),
      charges: mine.filter((c) => c.status !== 'cancelled').slice(0, 30).map(publicCharge),
    };
  });
}

export async function verifyPayerPin(token, pin) {
  return safe(async () => {
    const link = await linkFromToken(token);
    if (!link) return fail('Link inválido.');
    if (!link.pin_hash) return { ok: true };
    if (link.pin_locked_until && new Date(link.pin_locked_until) > new Date()) {
      return fail(`Muitas tentativas. Tente de novo em ${PIN_LOCK_MINUTES} minutos.`);
    }
    if (!/^\d{4}$/.test(String(pin)) || pinHash(link.id, pin) !== link.pin_hash) {
      const attempts = (link.failed_pin_attempts || 0) + 1;
      const lock = attempts >= MAX_PIN_ATTEMPTS ? new Date(Date.now() + PIN_LOCK_MINUTES * 60e3).toISOString() : null;
      await supabase.from('payer_links').update({ failed_pin_attempts: lock ? 0 : attempts, pin_locked_until: lock }).eq('id', link.id);
      return fail(lock ? `Muitas tentativas. Tente de novo em ${PIN_LOCK_MINUTES} minutos.` : 'PIN errado.');
    }
    await supabase.from('payer_links').update({ failed_pin_attempts: 0, pin_locked_until: null }).eq('id', link.id);
    cookies().set(pinCookieName(link.id), hmac(`pinok:${link.id}:${link.pin_hash}`), {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/pagar', maxAge: 60 * 60 * 24 * 180,
    });
    return { ok: true };
  });
}

// selection: { items: [{ month, key }], partial: { month, key, amount } | null }
export async function createCharge(token, selection) {
  return safe(async () => {
    const ctx = await payerContext(token);
    if (ctx.error) return fail(ctx.error === 'pin' ? 'Digite o PIN.' : 'Link inválido.');
    const pix = pixConfig();
    if (!pix) return fail('O PIX ainda não está configurado. Avise quem te mandou o link.');
    const since = new Date(Date.now() - 3600e3).toISOString();
    const { count } = await supabase.from('pix_charges').select('id', { count: 'exact', head: true }).eq('payer_link_id', ctx.link.id).gte('created_at', since);
    if ((count || 0) >= MAX_CHARGES_PER_HOUR) return fail('Muitas cobranças geradas na última hora. Espere um pouco.');

    const { months, charges } = await loadPanel(ctx.link.dashboard_id);
    await persistExpired(charges);
    const priced = priceSelection(months, selection);
    if (!priced.ok) return priced;

    const pixCode = generatePixCode({ pixKey: pix.key, name: pix.name, city: pix.city, amount: priced.total });
    const { data: charge, error } = await supabase.from('pix_charges').insert([{
      user_id: ctx.link.user_id,
      dashboard_id: ctx.link.dashboard_id,
      payer_link_id: ctx.link.id,
      total: priced.total,
      is_partial: priced.isPartial,
      status: 'generated',
      pix_code: pixCode,
      expires_at: new Date(Date.now() + CHARGE_TTL_MS).toISOString(),
    }]).select().single();
    check(error);
    const { error: itemsError } = await supabase.from('pix_charge_items').insert(priced.lines.map((l) => ({ ...l, charge_id: charge.id })));
    if (itemsError) {
      await supabase.from('pix_charges').delete().eq('id', charge.id);
      check(itemsError);
    }
    // two tabs at the same time: if another charge took one of these items first, undo this one
    const again = await loadPanel(ctx.link.dashboard_id);
    const clash = priced.lines.some((l) => {
      const it = again.months.find((m) => m.month === l.month)?.items.find((i) => i.key === l.item_key);
      return it && it.lockedBy && it.lockedBy !== charge.id;
    });
    if (clash) {
      await supabase.from('pix_charges').delete().eq('id', charge.id);
      return fail('Um dos itens acabou de entrar em outra cobrança. Atualize a página.');
    }
    revalidatePath('/installments');
    return { ok: true, chargeId: charge.id };
  });
}

export async function cancelCharge(token, chargeId) {
  return safe(async () => {
    const ctx = await payerContext(token);
    if (ctx.error) return fail('Link inválido.');
    const { error } = await supabase.from('pix_charges').update({ status: 'cancelled', decided_at: new Date().toISOString() })
      .eq('id', chargeId).eq('payer_link_id', ctx.link.id).in('status', ['generated', 'expired']);
    check(error);
    return { ok: true };
  });
}

// "Paguei", with an optional receipt (image or PDF) sent as FormData field "receipt".
export async function markChargePaid(token, chargeId, formData) {
  return safe(async () => {
    const ctx = await payerContext(token);
    if (ctx.error) return fail('Link inválido.');
    const { data: charge, error } = await supabase.from('pix_charges').select('*').eq('id', chargeId).eq('payer_link_id', ctx.link.id).maybeSingle();
    check(error);
    if (!charge) return fail('Cobrança não encontrada.');
    const status = effectiveStatus(charge);
    // an expired charge can still be marked as paid: the old QR may have been paid; you decide
    if (!['generated', 'expired'].includes(status)) return fail('Esta cobrança não pode mais ser marcada como paga.');

    const file = formData && typeof formData.get === 'function' ? formData.get('receipt') : null;
    if (file && typeof file === 'object' && file.size > 0) {
      if (file.size > MAX_RECEIPT_BYTES) return fail('O comprovante pode ter até 4 MB.');
      if (!RECEIPT_TYPES.includes(file.type)) return fail('O comprovante precisa ser uma imagem ou um PDF.');
      const data = Buffer.from(await file.arrayBuffer()).toString('base64');
      const { error: rErr } = await supabase.from('pix_charge_receipts').upsert([{ charge_id: charge.id, file_name: String(file.name || '').slice(0, 120), mime: file.type, data_base64: data }]);
      check(rErr);
    }
    const { error: uErr } = await supabase.from('pix_charges').update({ status: 'awaiting', paid_marked_at: new Date().toISOString() }).eq('id', charge.id).in('status', ['generated', 'expired']);
    check(uErr);
    await notifyOwner(ctx.link.user_id, {
      title: 'Pagamento para aprovar',
      body: `${ctx.link.payer_name} marcou "Paguei": ${brl(charge.total)}`,
      url: `/installments?dashboardId=${ctx.link.dashboard_id}&cobranca=${charge.id}`,
      tag: `cobranca-${charge.id}`,
    }).catch((e) => console.error(e));
    revalidatePath('/installments');
    return { ok: true };
  });
}

// ---------- your side (logged in) ----------

async function requireUser() {
  if (!supabase) throw new Error('Banco de dados não configurado.');
  const user = await getSessionUser();
  if (!user?.id) throw new Error('Não autenticado.');
  return user;
}

async function ownDashboard(userId, dashboardId) {
  const { data } = await supabase.from('dashboards').select('id, name').eq('id', dashboardId).eq('user_id', userId).maybeSingle();
  if (!data) throw new Error('Painel não encontrado.');
  return data;
}

async function ownCharge(userId, chargeId) {
  const { data, error } = await supabase.from('pix_charges').select('*').eq('id', chargeId).eq('user_id', userId).maybeSingle();
  check(error);
  if (!data) throw new Error('Cobrança não encontrada.');
  return (await attachItems([data]))[0];
}

// Everything the Installments tab shows about charges of a panel.
export async function getChargesAdmin(dashboardId) {
  return safe(async () => {
    const user = await requireUser();
    await ownDashboard(user.id, dashboardId);
    const [{ data: links }, panel, { data: receipts }] = await Promise.all([
      supabase.from('payer_links').select('id, payer_name, active, pin_hash, last_access_at, created_at').eq('dashboard_id', dashboardId).eq('user_id', user.id).order('created_at', { ascending: false }),
      loadPanel(dashboardId),
      supabase.from('pix_charge_receipts').select('charge_id'),
    ]);
    await persistExpired(panel.charges);
    const withReceipt = new Set((receipts || []).map((r) => r.charge_id));
    const names = new Map((links || []).map((l) => [l.id, l.payer_name]));
    const decorate = (c) => ({ ...publicCharge(c), payerName: names.get(c.payer_link_id) || '', hasReceipt: withReceipt.has(c.id) });
    return {
      ok: true,
      pixReady: !!pixConfig(),
      pushReady: pushConfigured(),
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
      link: (links || []).filter((l) => l.active).map((l) => ({ id: l.id, payerName: l.payer_name, hasPin: !!l.pin_hash, lastAccessAt: l.last_access_at, createdAt: l.created_at }))[0] || null,
      awaiting: panel.charges.filter((c) => c.status === 'awaiting').map(decorate),
      recent: panel.charges.filter((c) => ['approved', 'rejected'].includes(c.status)).slice(0, 20).map(decorate),
      open: panel.charges.filter((c) => c.status === 'generated').map(decorate),
    };
  });
}

// How many payments wait for your approval, across all panels (for the badge).
export async function countAwaitingCharges() {
  try {
    const user = await getSessionUser();
    if (!user?.id || !supabase) return 0;
    const { count } = await supabase.from('pix_charges').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'awaiting');
    return count || 0;
  } catch {
    return 0; // table not created yet: no badge
  }
}

// Creates (or replaces) the private link of a panel. The token is returned only now.
export async function createPayerLink(dashboardId, payerName, pin) {
  return safe(async () => {
    const user = await requireUser();
    await ownDashboard(user.id, dashboardId);
    // the payment page is only for panels of what someone owes you, never for what you owe
    const { data: role, error: roleError } = await supabase.from('dashboard_roles').select('direction').eq('dashboard_id', dashboardId).maybeSingle();
    if (roleError) return fail('Rode a migração 008_dashboard_direction.sql no Supabase.');
    if (role?.direction !== 'owed_to_me') return fail('A página de cobrança só pode ser criada num painel "Me devem".');
    const name = String(payerName || '').trim().slice(0, 80);
    if (!name) return fail('Digite o nome da pessoa.');
    if (pin && !/^\d{4}$/.test(String(pin))) return fail('O PIN precisa ter 4 números.');
    await supabase.from('payer_links').update({ active: false }).eq('dashboard_id', dashboardId).eq('user_id', user.id).eq('active', true);
    const token = crypto.randomBytes(24).toString('base64url');
    const { data, error } = await supabase.from('payer_links').insert([{ user_id: user.id, dashboard_id: dashboardId, payer_name: name, token_hash: sha256(token), active: true, failed_pin_attempts: 0 }]).select().single();
    check(error);
    if (pin) {
      const { error: pErr } = await supabase.from('payer_links').update({ pin_hash: pinHash(data.id, pin) }).eq('id', data.id);
      check(pErr);
    }
    revalidatePath('/installments');
    return { ok: true, path: `/pagar/${token}` };
  });
}

export async function deactivatePayerLink(linkId) {
  return safe(async () => {
    const user = await requireUser();
    const { error } = await supabase.from('payer_links').update({ active: false }).eq('id', linkId).eq('user_id', user.id);
    check(error);
    revalidatePath('/installments');
    return { ok: true };
  });
}

export async function setPayerPin(linkId, pin) {
  return safe(async () => {
    const user = await requireUser();
    if (pin && !/^\d{4}$/.test(String(pin))) return fail('O PIN precisa ter 4 números.');
    const { error } = await supabase.from('payer_links').update({ pin_hash: pin ? pinHash(linkId, pin) : null, failed_pin_attempts: 0, pin_locked_until: null }).eq('id', linkId).eq('user_id', user.id);
    check(error);
    revalidatePath('/installments');
    return { ok: true };
  });
}

export async function approveCharge(chargeId) {
  return safe(async () => {
    const user = await requireUser();
    const charge = await ownCharge(user.id, chargeId);
    if (charge.status !== 'awaiting') return fail('Só dá para aprovar um pagamento que está aguardando.');
    const { data: link } = await supabase.from('payer_links').select('payer_name').eq('id', charge.payer_link_id).maybeSingle();
    const rows = paymentsPerMonth(charge.items).map((p) => ({
      dashboard_id: charge.dashboard_id,
      month: p.month,
      amount: round2(p.amount),
      note: `${NOTE_PREFIX}${charge.id} · ${link?.payer_name || 'PIX'}`.slice(0, 200),
    }));
    const { error } = await supabase.from('pix_payments').insert(rows);
    check(error);
    const { error: uErr } = await supabase.from('pix_charges').update({ status: 'approved', decided_at: new Date().toISOString(), reject_reason: null }).eq('id', charge.id).eq('status', 'awaiting');
    if (uErr) {
      await supabase.from('pix_payments').delete().eq('dashboard_id', charge.dashboard_id).like('note', `${NOTE_PREFIX}${charge.id}%`);
      check(uErr);
    }
    revalidatePath('/', 'layout');
    return { ok: true };
  });
}

export async function rejectCharge(chargeId, reason) {
  return safe(async () => {
    const user = await requireUser();
    const charge = await ownCharge(user.id, chargeId);
    if (charge.status !== 'awaiting') return fail('Só dá para recusar um pagamento que está aguardando.');
    const { error } = await supabase.from('pix_charges').update({ status: 'rejected', decided_at: new Date().toISOString(), reject_reason: String(reason || '').trim().slice(0, 300) || null }).eq('id', charge.id);
    check(error);
    revalidatePath('/installments');
    return { ok: true };
  });
}

// Undo an approval made by mistake: removes its pix_payments rows; the payment waits again.
export async function undoApproval(chargeId) {
  return safe(async () => {
    const user = await requireUser();
    const charge = await ownCharge(user.id, chargeId);
    if (charge.status !== 'approved') return fail('Esta cobrança não está aprovada.');
    const { error } = await supabase.from('pix_payments').delete().eq('dashboard_id', charge.dashboard_id).like('note', `${NOTE_PREFIX}${charge.id}%`);
    check(error);
    const { error: uErr } = await supabase.from('pix_charges').update({ status: 'awaiting', decided_at: null }).eq('id', charge.id);
    check(uErr);
    revalidatePath('/', 'layout');
    return { ok: true };
  });
}

export async function getChargeReceipt(chargeId) {
  return safe(async () => {
    const user = await requireUser();
    await ownCharge(user.id, chargeId);
    const { data, error } = await supabase.from('pix_charge_receipts').select('*').eq('charge_id', chargeId).maybeSingle();
    check(error);
    if (!data) return fail('Sem comprovante.');
    return { ok: true, mime: data.mime, fileName: data.file_name, dataUrl: `data:${data.mime};base64,${data.data_base64}` };
  });
}

// ---------- notifications (Web Push) ----------

export async function savePushSubscription(sub, deviceName) {
  return safe(async () => {
    const user = await requireUser();
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return fail('Inscrição inválida.');
    const { error } = await supabase.from('push_subscriptions').upsert([{
      user_id: user.id, endpoint: String(sub.endpoint).slice(0, 1000), p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth),
      device_name: String(deviceName || '').slice(0, 80) || null,
    }], { onConflict: 'endpoint' });
    check(error);
    return { ok: true };
  });
}

export async function removePushSubscription(endpoint) {
  return safe(async () => {
    const user = await requireUser();
    const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', String(endpoint || '')).eq('user_id', user.id);
    check(error);
    return { ok: true };
  });
}

export async function sendTestPush() {
  return safe(async () => {
    const user = await requireUser();
    if (!pushConfigured()) return fail('As notificações ainda não estão configuradas no servidor.');
    const r = await notifyOwner(user.id, { title: 'Avisos ligados', body: 'Você vai ser avisado quando alguém marcar "Paguei".', url: '/installments', tag: 'teste' });
    return r.sent ? { ok: true, sent: r.sent } : fail('Nenhum aparelho recebeu. Ative os avisos neste aparelho primeiro.');
  });
}
