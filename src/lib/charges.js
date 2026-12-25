// Rules of the PIX charge page (pure functions, tested in scripts/test-charges.mjs).
//
// A month of the Installments tab (monthly_history) has items (`details`: installments and
// one-off bills). What is paid comes from pix_payments: payments approved on this page carry
// the note "cobranca:<id>" and are split item by item (pix_charge_items); any other payment
// (the existing "Registrar pagamento" button) counts for the month as a whole and is spread
// over its items in order. A month marked "paid" in the Installments tab is fully paid.

export const CHARGE_TTL_MS = 24 * 60 * 60 * 1000;
export const NOTE_PREFIX = 'cobranca:';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const EPS = 0.005;

function parseDetails(details) {
  if (Array.isArray(details)) return details;
  if (typeof details === 'string') {
    try { const d = JSON.parse(details); return Array.isArray(d) ? d : []; } catch { return []; }
  }
  return [];
}

// Stable key of an item inside its month.
export function itemKeyOf(detail, index) {
  if (detail.detailKey) return String(detail.detailKey);
  if (detail.kind && detail.expenseId) return `${detail.kind}:${detail.expenseId}`;
  return `name:${detail.name ?? index}`;
}

// A generated charge that nobody marked as paid within 24h is expired.
export function effectiveStatus(charge, now = Date.now()) {
  if (charge.status === 'generated' && new Date(charge.expires_at).getTime() <= now) return 'expired';
  return charge.status;
}

// Items of a month as the payer sees them. A month with no item list is one item, "Total do mês".
function monthItems(row) {
  const details = parseDetails(row.details).filter((d) => d && d.includeInTotal !== false && Number(d.amount) > 0);
  const total = round2(row.total_amount);
  if (!details.length) return [{ key: 'month-total', name: 'Total do mês', label: null, amount: total }];
  const items = details.map((d, i) => ({
    key: itemKeyOf(d, i),
    name: d.kind === 'installment' ? String(d.name || '').replace(/\s*\(\d+\/\d+\)\s*$/, '') || d.name : d.name,
    label: d.kind === 'installment' && d.installmentNumber && d.installmentTotal
      ? `parcela ${d.installmentNumber}/${d.installmentTotal}` : d.kind === 'one-time' ? 'avulsa' : null,
    amount: round2(d.amount),
  }));
  // if the stored total differs from the items (old data), the difference is one more item
  const diff = round2(total - items.reduce((a, i) => a + i.amount, 0));
  if (diff > EPS) items.push({ key: 'month-rest', name: 'Outros valores do mês', label: null, amount: diff });
  return items;
}

/**
 * Months with what is paid and what is left, item by item.
 * history: monthly_history rows; payments: pix_payments rows; charges: pix_charges rows, each with `items`.
 * Returns [{ month, sortDate, total, paid, remaining, isPaid, items: [{ key, name, label, amount, paid, remaining, lockedBy }] }]
 */
export function buildMonths({ history = [], payments = [], charges = [], now = Date.now() }) {
  const approved = charges.filter((c) => effectiveStatus(c, now) === 'approved');
  const locking = charges.filter((c) => ['generated', 'awaiting'].includes(effectiveStatus(c, now)));
  const paidByItem = new Map(); // `${month}|${key}` -> amount paid on this page
  const paidOnPageByMonth = new Map();
  for (const c of approved) for (const it of c.items || []) {
    const k = `${it.month}|${it.item_key}`;
    paidByItem.set(k, round2((paidByItem.get(k) || 0) + Number(it.amount)));
    paidOnPageByMonth.set(it.month, round2((paidOnPageByMonth.get(it.month) || 0) + Number(it.amount)));
  }
  const lockedBy = new Map();
  for (const c of locking) for (const it of c.items || []) lockedBy.set(`${it.month}|${it.item_key}`, c.id);
  const paidByMonth = new Map();
  for (const p of payments) paidByMonth.set(p.month, round2((paidByMonth.get(p.month) || 0) + Number(p.amount)));

  return [...history]
    .sort((a, b) => String(a.sort_date || '').localeCompare(String(b.sort_date || '')))
    .map((row) => {
      const total = round2(row.total_amount);
      const monthPaid = paidByMonth.get(row.month) || 0;
      const markedPaid = row.status === 'paid';
      // payments made outside this page count for the month as a whole, spread over items in order
      let loose = Math.max(0, round2(monthPaid - (paidOnPageByMonth.get(row.month) || 0)));
      const items = monthItems(row).map((it) => {
        let paid = Math.min(it.amount, paidByItem.get(`${row.month}|${it.key}`) || 0);
        const use = Math.min(loose, round2(it.amount - paid));
        paid = round2(paid + use);
        loose = round2(loose - use);
        if (markedPaid) paid = it.amount;
        return { ...it, paid, remaining: round2(Math.max(0, it.amount - paid)), lockedBy: lockedBy.get(`${row.month}|${it.key}`) || null };
      });
      const remaining = markedPaid ? 0 : round2(Math.max(0, total - monthPaid));
      return {
        month: row.month,
        sortDate: row.sort_date,
        total,
        paid: round2(total - remaining),
        remaining,
        isPaid: remaining <= EPS,
        items,
      };
    });
}

/**
 * Checks a selection against fresh data and returns the charge lines. Values always come from
 * the server data, never from the page.
 * selection: { items: [{ month, key }], partial: { month, key, amount } | null }
 */
export function priceSelection(months, selection) {
  const byKey = new Map();
  for (const m of months) for (const it of m.items) byKey.set(`${m.month}|${it.key}`, { m, it });
  const partial = selection?.partial || null;
  const picks = partial ? [{ month: partial.month, key: partial.key }] : (selection?.items || []);
  if (!picks.length) return { ok: false, error: 'Nada selecionado.' };
  if (partial && (selection.items || []).some((p) => p.month !== partial.month || p.key !== partial.key)) {
    return { ok: false, error: 'Pagamento parcial só vale para um item sozinho na cobrança.' };
  }
  const seen = new Set();
  const lines = [];
  for (const p of picks) {
    const k = `${p.month}|${p.key}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const hit = byKey.get(k);
    if (!hit) return { ok: false, error: 'Um dos itens não existe mais. Atualize a página.' };
    const { m, it } = hit;
    if (m.isPaid || it.remaining <= EPS) return { ok: false, error: `"${it.name}" de ${m.month} já está pago.` };
    if (it.lockedBy) return { ok: false, error: `"${it.name}" de ${m.month} já está em outra cobrança.` };
    let amount = it.remaining;
    if (partial) {
      const v = round2(partial.amount);
      if (!(v >= 0.01) || v > round2(it.remaining - 0.01)) {
        return { ok: false, error: `Digite um valor entre R$ 0,01 e ${brl(round2(it.remaining - 0.01))}.` };
      }
      amount = v;
    }
    lines.push({ month: m.month, item_key: it.key, item_name: it.name, item_amount: it.amount, amount });
  }
  const total = round2(lines.reduce((a, l) => a + l.amount, 0));
  if (!(total > 0)) return { ok: false, error: 'Nada a pagar.' };
  return { ok: true, lines, total, isPartial: !!partial };
}

// How much of each month an approved charge pays (one pix_payments row per month).
export function paymentsPerMonth(items) {
  const map = new Map();
  for (const it of items) map.set(it.month, round2((map.get(it.month) || 0) + Number(it.amount)));
  return [...map.entries()].map(([month, amount]) => ({ month, amount }));
}

export function brl(n) {
  return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
