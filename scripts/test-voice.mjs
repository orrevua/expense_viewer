// Scenarios for the spoken-entry parser: node scripts/test-voice.mjs
import { parseSpokenEntry, splitInstallments, addMonthsISO } from '../src/lib/voiceEntry.js';

const accounts = [
  { id: 'nu-card', name: 'Nubank', type: 'credit_card' },
  { id: 'br-card', name: 'Bradesco', type: 'credit_card' },
  { id: 'mp-card', name: 'Mercado Pago', type: 'credit_card' },
  { id: 'nu-acc', name: 'Conta Nubank', type: 'checking' },
  { id: 'mp-acc', name: 'Conta Mercado Pago', type: 'checking' },
  { id: 'cash', name: 'Carteira', type: 'cash' },
];
const history = [
  { description: 'Bermuda Renner', category_id: 'compras', kind: 'expense' },
  { description: 'Uber viagem', category_id: 'transporte', kind: 'expense' },
  { description: 'Uber', category_id: 'transporte', kind: 'expense' },
  { description: 'Freela (Lilian)', category_id: 'freela', kind: 'income' },
];
const today = '2026-12-25';
const p = (s) => parseSpokenEntry(s, { accounts, history, today });

let fail = 0;
const check = (name, cond, got) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${cond ? '' : ' -> ' + JSON.stringify(got)}`); if (!cond) fail++; };

let r = p('bermuda, 139 reais, Nubank, 3 vezes');
check('formato sugerido: bermuda, 139 reais, Nubank, 3 vezes', r.description === 'Bermuda' && r.amount === 139 && r.account_id === 'nu-card' && r.isCard && r.installments === 3 && r.category_id === 'compras', r);
r = p('bermuda, 139 reais, Nubank');
check('sem parcelas: installments fica null (o app pergunta)', r.installments === null && r.isCard, r);
r = p('Bermuda R$ 139,90 no cartão Nubank em 3x');
check('ditado do teclado: R$ 139,90 ... em 3x', r.description === 'Bermuda' && r.amount === 139.9 && r.installments === 3 && r.account_id === 'nu-card', r);
r = p('tênis, 459 reais e 90 centavos, bradesco, dez vezes');
check('número por extenso e centavos', r.description === 'Tênis' && r.amount === 459.9 && r.installments === 10 && r.account_id === 'br-card', r);
r = p('uber, 23,50, pix nubank');
check('pix vai para a conta, não para o cartão', r.account_id === 'nu-acc' && !r.isCard && r.amount === 23.5 && r.category_id === 'transporte', r);
r = p('mercado, 87 reais, mercado pago, à vista');
check('"mercado" na descrição e "mercado pago" como cartão; à vista = 1', r.description === 'Mercado' && r.account_id === 'mp-card' && r.installments === 1, r);
r = p('capa de celular, 40 reais, nu, 2 vezes');
check('"de" no meio da descrição fica; "nu" = Nubank', r.description === 'Capa de celular' && r.account_id === 'nu-card' && r.installments === 2, r);
r = p('almoço ontem 32 reais dinheiro');
check('ontem e dinheiro (carteira)', r.date === '2026-12-24' && r.account_id === 'cash' && r.amount === 32, r);
r = p('recebi freela, 800 reais, conta nubank');
check('recebi = entrada', r.kind === 'income' && r.account_id === 'nu-acc' && r.amount === 800 && r.category_id === 'freela', r);
r = p('farmácia dia 20, 58 reais, bradesco');
check('"dia 20" vira a data', r.date === '2026-12-20' && r.account_id === 'br-card', r);
r = p('notebook, 1.250 reais, nubank, 12 parcelas');
check('milhar com ponto e "12 parcelas"', r.amount === 1250 && r.installments === 12, r);
r = p('petz, 70,19, bradesco, 3 vezes de 26,01');
check('parcela com juros: "3 vezes de 26,01" é o valor da parcela, não o total', r.amount === 70.19 && r.installments === 3 && r.installmentValue === 26.01 && r.description === 'Petz', r);
r = p('netflix 71,90 bradesco 4x de R$ 20,58');
check('"4x de R$ 20,58"', r.amount === 71.9 && r.installments === 4 && r.installmentValue === 20.58 && r.account_id === 'br-card', r);
r = p('tênis nubank 5 vezes de 40 reais');
check('só as parcelas ditas: valor da compra fica vazio (a tela soma 5 x 40)', r.amount === null && r.installments === 5 && r.installmentValue === 40 && r.description === 'Tênis', r);
r = p('camisa 240 nubank 3 vezes');
check('número solto é o valor: "camisa 240 nubank 3 vezes"', r.amount === 240 && r.description === 'Camisa' && r.installments === 3 && r.account_id === 'nu-card', r);
r = p('camisa 240 nubank');
check('"camisa 240 nubank": valor 240, sem parcelas ditas', r.amount === 240 && r.description === 'Camisa' && r.installments === null, r);
r = p('farmácia dia 20 58 bradesco');
check('"dia 20" é a data e 58 é o valor', r.amount === 58 && r.date === '2026-12-20' && r.description === 'Farmácia', r);
r = p('mercado 1.250 mercado pago em 10 vezes');
check('"1.250" solto e "em 10 vezes"', r.amount === 1250 && r.installments === 10 && r.account_id === 'mp-card', r);
check('139 em 3 parcelas: 46,34 + 46,33 + 46,33', JSON.stringify(splitInstallments(139, 3)) === '[46.34,46.33,46.33]', splitInstallments(139, 3));
check('31/01 + 1 mês = 28/02', addMonthsISO('2027-01-31', 1) === '2027-02-28', addMonthsISO('2027-01-31', 1));
check('25/12 + 2 meses = 25/02 do ano seguinte', addMonthsISO('2026-12-25', 2) === '2027-02-25', addMonthsISO('2026-12-25', 2));

console.log(fail ? `\n${fail} falha(s)` : '\nTodos os cenários passaram');
process.exit(fail ? 1 : 0);
