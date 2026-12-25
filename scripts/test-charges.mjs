// Scenarios for the PIX charge rules: node scripts/test-charges.mjs
import { buildMonths, priceSelection, effectiveStatus, paymentsPerMonth, CHARGE_TTL_MS } from '../src/lib/charges.js';

let fail = 0;
const check = (name, cond, got) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${cond ? '' : ' -> ' + JSON.stringify(got)}`); if (!cond) fail++; };
const det = (name, amount, extra = {}) => ({ name, amount, includeInTotal: true, ...extra });
const now = Date.parse('2026-12-25T12:00:00Z');
const history = [
  { month: 'Oct/2026', sort_date: '2026-10-01', total_amount: 870, status: 'paid', details: [det('Notebook (5/12)', 400, { kind: 'installment', expenseId: 'nb', detailKey: 'installment:Oct/2026:Notebook', installmentNumber: 5, installmentTotal: 12 }), det('Mercado', 470, { kind: 'one-time', expenseId: 'mk' })] },
  { month: 'Nov/2026', sort_date: '2026-11-01', total_amount: 900, status: 'pending', details: [det('Notebook (6/12)', 400, { kind: 'installment', expenseId: 'nb', detailKey: 'installment:Nov/2026:Notebook', installmentNumber: 6, installmentTotal: 12 }), det('Fone (3/3)', 150, { kind: 'installment', expenseId: 'fn', detailKey: 'installment:Nov/2026:Fone', installmentNumber: 3, installmentTotal: 3 }), det('Passagem', 350, { kind: 'one-time', expenseId: 'ps' })] },
  { month: 'Dec/2026', sort_date: '2026-12-01', total_amount: 500, status: 'pending', details: [] },
];

let months = buildMonths({ history, now });
check('mês marcado como pago na aba Parcelas fica pago', months[0].isPaid && months[0].items.every((i) => i.remaining === 0), months[0]);
check('itens do mês: nome sem "(6/12)" e rótulo "parcela 6/12"', months[1].items[0].name === 'Notebook' && months[1].items[0].label === 'parcela 6/12' && months[1].items[2].label === 'avulsa', months[1].items);
check('mês sem lista de itens vira um item "Total do mês"', months[2].items.length === 1 && months[2].items[0].amount === 500, months[2].items);

// a manual payment of R$ 450 in November (button "Registrar pagamento") covers items in order
months = buildMonths({ history, payments: [{ month: 'Nov/2026', amount: 450 }], now });
check('pagamento manual de R$ 450 cobre o Notebook e R$ 50 do Fone', months[1].items[0].remaining === 0 && months[1].items[1].remaining === 100 && months[1].remaining === 450, months[1]);

// approved partial charge: R$ 300 of the Passagem, plus its pix_payments row
const approved = { id: 'c1', status: 'approved', expires_at: '2026-12-01T00:00:00Z', items: [{ month: 'Nov/2026', item_key: 'one-time:ps', amount: 300 }] };
months = buildMonths({ history, payments: [{ month: 'Nov/2026', amount: 300, note: 'cobranca:c1' }], charges: [approved], now });
const ps = months[1].items[2];
check('parcial aprovado: Passagem pago R$ 300 de R$ 350, faltam R$ 50', ps.paid === 300 && ps.remaining === 50 && months[1].items[0].remaining === 400, months[1].items);

// items in a generated (valid) or awaiting charge are locked; an expired one is not
const gen = { id: 'g1', status: 'generated', expires_at: new Date(now + 3600e3).toISOString(), items: [{ month: 'Nov/2026', item_key: 'installment:Nov/2026:Notebook', amount: 400 }] };
const old = { id: 'g0', status: 'generated', expires_at: new Date(now - 1000).toISOString(), items: [{ month: 'Nov/2026', item_key: 'installment:Nov/2026:Fone', amount: 150 }] };
months = buildMonths({ history, charges: [gen, old], now });
check('item em cobrança gerada fica travado; o de cobrança expirada não', months[1].items[0].lockedBy === 'g1' && months[1].items[1].lockedBy === null, months[1].items);
check('cobrança gerada há mais de 24h está expirada', effectiveStatus(old, now) === 'expired' && effectiveStatus(gen, now) === 'generated');
let r = priceSelection(months, { items: [{ month: 'Nov/2026', key: 'installment:Nov/2026:Notebook' }] });
check('não dá para cobrar um item travado', !r.ok && /outra cobrança/.test(r.error), r);

months = buildMonths({ history, now });
r = priceSelection(months, { items: [{ month: 'Nov/2026', key: 'installment:Nov/2026:Notebook' }, { month: 'Nov/2026', key: 'installment:Nov/2026:Fone' }, { month: 'Dec/2026', key: 'month-total' }] });
check('itens soltos + mês inteiro: total R$ 1.050', r.ok && r.total === 1050 && r.lines.length === 3 && !r.isPartial, r);
r = priceSelection(months, { items: [{ month: 'Oct/2026', key: 'one-time:mk' }] });
check('não dá para cobrar item já pago', !r.ok && /já está pago/.test(r.error), r);
r = priceSelection(months, { items: [], partial: { month: 'Nov/2026', key: 'one-time:ps', amount: 0.01 } });
check('parcial sem mínimo: R$ 0,01 vale', r.ok && r.total === 0.01 && r.isPartial, r);
r = priceSelection(months, { items: [], partial: { month: 'Nov/2026', key: 'one-time:ps', amount: 350 } });
check('parcial não pode ser o valor inteiro (nem mais)', !r.ok, r);
r = priceSelection(months, { items: [{ month: 'Nov/2026', key: 'installment:Nov/2026:Fone' }], partial: { month: 'Nov/2026', key: 'one-time:ps', amount: 100 } });
check('parcial junto com outro item é recusado', !r.ok && /sozinho/.test(r.error), r);
r = priceSelection(months, { items: [{ month: 'Nov/2026', key: 'nao-existe' }] });
check('item que não existe é recusado', !r.ok, r);
check('um registro de PIX por mês na aprovação', JSON.stringify(paymentsPerMonth([{ month: 'Nov/2026', amount: 400 }, { month: 'Nov/2026', amount: 150 }, { month: 'Dec/2026', amount: 500 }])) === JSON.stringify([{ month: 'Nov/2026', amount: 550 }, { month: 'Dec/2026', amount: 500 }]));
check('validade da cobrança: 24 horas', CHARGE_TTL_MS === 86400000);

console.log(fail ? `\n${fail} falha(s)` : '\nTodos os cenários passaram');
process.exit(fail ? 1 : 0);
