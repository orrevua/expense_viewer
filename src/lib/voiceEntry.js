// Turns a spoken (or typed) sentence into a transaction draft, with simple rules and no AI.
// Suggested format: "descrição, valor, cartão, parcelas", e.g. "bermuda, 139 reais, Nubank, 3 vezes".
// The order is not required: the amount, the account and the installments are found anywhere,
// and what is left is the description. `installments` is null when they were not said, so the
// screen can ask "à vista ou parcelado?" for card purchases instead of guessing.

const strip = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const NUMBER_WORDS = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18,
  dezenove: 19, vinte: 20, 'vinte e quatro': 24,
};

// Words that point to a bank account (money leaving the account now) rather than the credit card.
const ACCOUNT_HINTS = /\b(pix|debito|conta|saldo|transferencia|boleto|dinheiro|especie)\b/;
const CARD_HINTS = /\b(cartao|credito|fatura)\b/;

// Spoken aliases for the user's banks: "nu", "roxinho" -> Nubank; "mp" -> Mercado Pago.
const BANK_ALIASES = [
  { bank: 'nubank', re: /\b(nubank|nu bank|nu|roxinho)\b/ },
  { bank: 'mercado pago', re: /\b(mercado pago|mercadopago|mp)\b/ },
  { bank: 'bradesco', re: /\bbradesco\b/ },
  { bank: 'picpay', re: /\b(picpay|pic pay)\b/ },
  { bank: 'inter', re: /\binter\b/ },
  { bank: 'itau', re: /\bitau\b/ },
  { bank: 'caixa', re: /\bcaixa\b/ },
  { bank: 'santander', re: /\bsantander\b/ },
  { bank: 'c6', re: /\bc6\b/ },
  { bank: 'btg', re: /\bbtg\b/ },
];

function parseAmount(text) {
  // "139 reais e 90 centavos", "r$ 1.234,56", "139,90", "139.90", "139 reais"
  const t = strip(text);
  let m = t.match(/(\d[\d.]*)\s*(?:reais|real)\s*e\s*(\d{1,2})\s*centavos?/);
  if (m) return { value: Number(m[1].replace(/\./g, '')) + Number(m[2]) / 100, match: m[0] };
  m = t.match(/r\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/);
  if (!m) m = t.match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(?:reais|real|conto|contos|pila)\b/);
  if (m) return { value: Number(m[1].replace(/\./g, '')) + (m[2] ? Number(m[2].padEnd(2, '0')) / 100 : 0), match: m[0] };
  m = t.match(/\b(\d+)[.,](\d{1,2})\b/); // a bare decimal, e.g. "139,90"
  if (m) return { value: Number(m[1]) + Number(m[2].padEnd(2, '0')) / 100, match: m[0] };
  // a bare whole number ("camisa 240"): the amount, unless it is a count of installments or a day
  // (those parts are removed from the text before this is called)
  const re = /(^|[^\w.,])(\d{1,3}(?:\.\d{3})+|\d{1,6})(?![\w.,]*\d)(?!\s*(?:x\b|vezes|parcelas?))/g;
  let hit;
  while ((hit = re.exec(t))) {
    const before = t.slice(0, hit.index + hit[1].length);
    if (/\b(dia|em|de)\s*$/.test(before)) continue; // "dia 20", "em 3", "de 2026"
    const value = Number(hit[2].replace(/\./g, ''));
    if (value > 0) return { value, match: hit[2] };
  }
  return null;
}

function parseInstallments(text) {
  const t = strip(text);
  let m = t.match(/\b(a vista|avista|uma vez so|sem parcelar|nao parcelad[oa])\b/);
  if (m) return { value: 1, match: m[0] };
  const words = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|');
  // "3 vezes de 26,01" / "3x de R$ 26,01": the value of each installment (with interest, as the bank charges it)
  m = t.match(new RegExp(`\\b(?:em\\s+)?(\\d{1,2}|${words})\\s*(?:x|vezes|parcelas?)\\s+de\\s+(?:r\\$\\s*)?(\\d+(?:[.,]\\d{1,2})?)(?:\\s*(?:reais|real))?`));
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
    const each = Number(m[2].replace(',', '.'));
    if (n >= 1 && n <= 48 && each > 0) return { value: n, each: Math.round(each * 100) / 100, match: m[0] };
  }
  m = t.match(new RegExp(`\\b(?:em\\s+)?(\\d{1,2}|${words})\\s*(?:x|vezes|parcelas?)\\b`));
  if (!m) m = t.match(new RegExp(`\\b(?:parcelad[oa]|parcelei)\\s+em\\s+(\\d{1,2}|${words})\\b`));
  if (!m) m = t.match(/\b(\d{1,2})x\b/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
    if (n >= 1 && n <= 48) return { value: n, match: m[0] };
  }
  return null;
}

// Picks the account: the bank named, then card or bank account by the words used.
// With only the bank named ("Nubank"), a credit card of that bank wins: purchases said aloud
// are mostly card purchases, and the screen shows the choice so it can be changed.
function parseAccount(text, accounts, kind = 'expense') {
  const t = strip(text);
  const alias = BANK_ALIASES.find((a) => a.re.test(t));
  const wantsAccount = (ACCOUNT_HINTS.test(t) || kind === 'income') && !CARD_HINTS.test(t); // income never lands on a card
  const byName = (a) => {
    const n = strip(a.name);
    return alias ? n.includes(alias.bank) || (alias.bank === 'nubank' && /\bnu\b/.test(n)) : false;
  };
  // an account whose own full name is said (e.g. "Conta Nubank", or a custom name like "Carteira");
  // a name that is only the bank ("Nubank") does not count: card or account is decided below
  const exact = accounts
    .filter((a) => strip(a.name).length >= 4 && t.includes(strip(a.name)) && !(alias && strip(a.name) === alias.bank))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (exact && (!alias || byName(exact))) return { account: exact, match: alias ? t.match(alias.re)[0] : strip(exact.name) };
  if (!alias) {
    if (/\b(dinheiro|especie)\b/.test(t)) {
      const cash = accounts.find((a) => a.type === 'cash');
      if (cash) return { account: cash, match: t.match(/\b(dinheiro|especie)\b/)[0] };
    }
    return null;
  }
  const same = accounts.filter(byName);
  const card = same.find((a) => a.type === 'credit_card');
  const bank = same.find((a) => a.type !== 'credit_card');
  const account = wantsAccount ? bank || card : card || bank;
  return account ? { account, match: t.match(alias.re)[0] } : null;
}

function parseDate(text, today) {
  const t = strip(text);
  const base = new Date(`${today}T12:00:00`);
  const iso = (d) => d.toISOString().slice(0, 10);
  if (/\banteontem\b/.test(t)) { base.setDate(base.getDate() - 2); return { value: iso(base), match: 'anteontem' }; }
  if (/\bontem\b/.test(t)) { base.setDate(base.getDate() - 1); return { value: iso(base), match: 'ontem' }; }
  const m = t.match(/\bdia\s+(\d{1,2})\b/);
  if (m) {
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) {
      const d = new Date(base); d.setDate(day);
      if (d > base) d.setMonth(d.getMonth() - 1); // "dia 28" said on the 3rd = last month
      return { value: iso(d), match: m[0] };
    }
  }
  return { value: today, match: null };
}

// Most used category among past transactions that share a word with the description.
function guessCategory(description, kind, history) {
  const words = strip(description).split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  if (!words.length) return null;
  const counts = new Map();
  for (const h of history) {
    if (!h.category_id || h.kind !== kind) continue;
    const hw = new Set(strip(h.description).split(/[^a-z0-9]+/));
    if (words.some((w) => hw.has(w))) counts.set(h.category_id, (counts.get(h.category_id) || 0) + 1);
  }
  let best = null;
  for (const [id, n] of counts) if (!best || n > best[1]) best = [id, n];
  return best ? best[0] : null;
}

const FILLER = /\b(comprei|compra|gastei|paguei|pagamento|recebi|ganhei|entrada|de|do|da|no|na|em|um|uma|o|a|por|pelo|pela|com|cartao|credito|debito|pix|conta|reais|real|parcelad[oa]|parcelei|vezes|hoje|ontem|anteontem)\b/g;

function cleanDescription(text, removed) {
  let t = strip(text);
  for (const r of removed) if (r) t = t.replace(r, ' ');
  t = t.replace(/r\$/g, ' ').replace(/[,.;:!?]+/g, ' ');
  // drop filler words only at the edges, so "capa de celular" keeps its "de"
  const words = t.split(/\s+/).filter(Boolean);
  const isFiller = (w) => { FILLER.lastIndex = 0; return FILLER.test(w); };
  while (words.length && isFiller(words[0])) words.shift();
  while (words.length && isFiller(words[words.length - 1])) words.pop();
  const s = words.join(' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

// Uses the original words (with accents and case) for the description when possible:
// finds the run of words of the sentence that, without accents, is the cleaned description.
function originalWords(text, cleaned) {
  if (!cleaned) return '';
  const target = strip(cleaned).split(/\s+/);
  const words = String(text).split(/\s+/).map((w) => w.replace(/^[,.;:!?]+|[,.;:!?]+$/g, '')).filter(Boolean);
  const norm = words.map((w) => strip(w).replace(/[^a-z0-9]+/g, ' ').trim());
  for (let i = 0; i + target.length <= words.length; i++) {
    if (target.every((t, j) => norm[i + j] === t)) {
      const s = words.slice(i, i + target.length).join(' ');
      return s.charAt(0).toUpperCase() + s.slice(1);
    }
  }
  return cleaned;
}

export function parseSpokenEntry(text, { accounts = [], history = [], today } = {}) {
  const raw = String(text || '').trim();
  const t = strip(raw);
  const kind = /^\s*(recebi|ganhei|entrada|entrou)\b/.test(t) ? 'income' : 'expense';
  const installments = parseInstallments(raw);
  const date = parseDate(raw, today || new Date().toISOString().slice(0, 10));
  // the installments ("3 vezes de 26,01") and the day ("dia 20") are not the purchase amount
  let forAmount = strip(raw);
  if (installments) forAmount = forAmount.replace(installments.match, ' ');
  if (date.match) forAmount = forAmount.replace(date.match, ' ');
  const amount = parseAmount(forAmount);
  const account = parseAccount(raw, accounts, kind);
  const cleaned = cleanDescription(raw, [amount?.match, installments?.match, account?.match, date.match,
    /\bcartao\s+(de\s+)?credito\b/, /\bno\s+cartao\b/, /\b(no|na|pelo|pela)\s+(pix|debito|conta)\b/]);
  const description = originalWords(raw, cleaned);
  return {
    kind,
    description,
    amount: amount ? Math.round(amount.value * 100) / 100 : null,
    account_id: account?.account.id || null,
    isCard: account?.account.type === 'credit_card',
    installments: installments ? installments.value : null,
    installmentValue: installments?.each || null,
    date: date.value,
    category_id: description ? guessCategory(description, kind, history) : null,
  };
}

// Splits a total into n installments in cents; the first one takes the rounding difference.
export function splitInstallments(total, n) {
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  const first = cents - base * (n - 1);
  return Array.from({ length: n }, (_, i) => (i === 0 ? first : base) / 100);
}

// Same day k months later, clamped to the month's last day (31/01 + 1 month = 28/02).
export function addMonthsISO(iso, k) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = m - 1 + k;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
