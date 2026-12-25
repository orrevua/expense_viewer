'use client';

import { useMemo, useState, useCallback } from 'react';
import { Plus, Download, Search, CreditCard, ChevronDown } from 'lucide-react';
import { categoryColor } from '@/lib/palette';
import { deleteTransaction, errorMessage } from '@/lib/financeClient';
import { formatCurrency } from '@/utils/currency';
import { currentMonthKey, todayISO } from '@/utils/month';
import { useLocale } from './LocaleProvider';
import TransactionForm from './TransactionForm';
import TransactionRow from './TransactionRow';
import SortBar, { sortTransactions } from './SortBar';
import { card, input, primaryBtn, ghostBtn } from './ui';

function csvCell(v) {
  const s = String(v ?? '');
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function TransactionsView({ month, categories, accounts = [], transactions, threshold }) {
  const { t, lang, dark } = useLocale();
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [kind, setKind] = useState('');
  const [accountId, setAccountId] = useState('');
  const [size, setSize] = useState('');
  const [editing, setEditing] = useState(null); // null | {} (new) | tx

  const catById = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c])), [categories]);
  const accById = useMemo(() => Object.fromEntries(accounts.map((a) => [a.id, a])), [accounts]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return transactions.filter((tx) =>
      (!kind || tx.kind === kind) &&
      (!accountId || (accountId === 'none' ? !tx.account_id : tx.account_id === accountId)) &&
      (!size || (tx.kind === 'expense' && (size === 'major' ? tx.amount >= threshold : tx.amount < threshold))) &&
      (!categoryId || (categoryId === 'none' ? !tx.category_id : tx.category_id === categoryId)) &&
      (!needle || tx.description.toLowerCase().includes(needle) || (tx.notes || '').toLowerCase().includes(needle))
    );
  }, [transactions, q, categoryId, kind, accountId, size, threshold]);

  // Credit-card purchases are folded into one line per card (tap to see them all),
  // so the main list shows only what moved in the bank accounts.
  const isCardTx = (tx) => accById[tx.account_id]?.type === 'credit_card';
  const cardGroups = useMemo(() => {
    const map = new Map();
    for (const tx of filtered) {
      if (!isCardTx(tx)) continue;
      if (!map.has(tx.account_id)) map.set(tx.account_id, []);
      map.get(tx.account_id).push(tx);
    }
    return [...map.entries()].map(([id, list]) => ({
      card: accById[id], list,
      total: list.reduce((a, tx) => a + (tx.kind === 'expense' ? tx.amount : -tx.amount), 0),
    }));
  }, [filtered, accById]);
  const [openCards, setOpenCards] = useState(() => new Set());
  const [cardSort, setCardSort] = useState({ key: 'date', dir: 'desc' }); // inside the card lists
  const toggleCard = (id) => setOpenCards((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const cardOpen = (id) => openCards.has(id) || accountId === id;

  const groups = useMemo(() => {
    const map = new Map();
    for (const tx of filtered) {
      if (isCardTx(tx)) continue;
      if (!map.has(tx.date)) map.set(tx.date, []);
      map.get(tx.date).push(tx);
    }
    return [...map.entries()];
  }, [filtered, accById]);

  const totals = useMemo(() => filtered.reduce((acc, tx) => {
    if (tx.payment_method === 'carryover') return acc;
    if (tx.movement) acc.movements += tx.kind === 'income' ? tx.amount : -tx.amount;
    else acc[tx.kind] += tx.amount;
    return acc;
  }, { expense: 0, income: 0, movements: 0 }), [filtered]);

  const onDelete = async (tx) => {
    if (!confirm(t('confirmDeleteTransaction'))) return;
    try { await deleteTransaction(tx.id); } catch (e) { alert(errorMessage(t, e)); }
  };

  const close = useCallback(() => setEditing(null), []);

  const exportCsv = () => {
    const header = ['date', 'type', 'description', 'category', 'account', 'payment_method', 'amount', 'size', 'notes'];
    const rows = filtered.map((tx) => [tx.date, tx.kind, tx.description, catById[tx.category_id]?.name || '', accById[tx.account_id]?.name || '', tx.payment_method, tx.amount.toFixed(2), tx.kind === 'expense' ? (tx.amount >= threshold ? 'major' : 'minor') : '', tx.notes || '']);
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `transactions-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const dayFmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const defaultDate = month === currentMonthKey() ? todayISO() : `${month}-01`;

  return (
    <div className="space-y-4">
      <div className={`${card} p-4 space-y-3`}>
       <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input className={`${input} pl-9`} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <button className={ghostBtn} onClick={exportCsv} title={t('exportCsv')} aria-label={t('exportCsv')} disabled={filtered.length === 0}><Download className="w-4 h-4" /><span className="hidden sm:inline">{t('exportCsv')}</span></button>
          <button className={`${primaryBtn} flex-1 sm:flex-none`} onClick={() => setEditing({})}><Plus className="w-4 h-4" />{t('addTransaction')}</button>
        </div>
       </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {accounts.length > 0 && (
            <select className={`${input}`} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">{t('allAccounts')}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="none">{t('noAccount')}</option>
            </select>
          )}
          <select className={`${input}`} value={size} onChange={(e) => setSize(e.target.value)}>
            <option value="">{t('allSizes')}</option>
            <option value="major">{t('major')} (≥ {formatCurrency(threshold)})</option>
            <option value="minor">{t('minor')}</option>
          </select>
          <select className={`${input}`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{t('allCategories')}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="none">{t('uncategorized')}</option>
          </select>
          <select className={`${input}`} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t('allTypes')}</option>
            <option value="expense">{t('expense')}</option>
            <option value="income">{t('income')}</option>
          </select>
        </div>
      </div>

      <p className="text-sm text-slate-500 dark:text-slate-400 px-1">
        {t('transactionsCount', { count: filtered.length })} · {t('filteredTotal', { expense: formatCurrency(totals.expense), income: formatCurrency(totals.income) })}
        {Math.abs(totals.movements) >= 0.005 ? ` · ${t('movementsTotal', { amount: `${totals.movements < 0 ? '−' : '+'}${formatCurrency(Math.abs(totals.movements))}` })}` : ''}
      </p>

      {cardGroups.length > 0 && (
        <div className="space-y-3">
          {cardGroups.map(({ card: c, list, total }) => {
            const open = cardOpen(c.id);
            return (
              <section key={c.id} className={`${card} px-4 py-1`}>
                <button type="button" onClick={() => toggleCard(c.id)} aria-expanded={open}
                  className="w-full flex items-center gap-3 py-3 text-left">
                  <span className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0" style={{ background: categoryColor(c.color, dark) }}>
                    <CreditCard className="w-4 h-4" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-slate-800 dark:text-slate-100 truncate">{t('cardPurchasesTitle', { name: c.name })}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{t('cardPurchasesCount', { count: list.length })}</span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100 whitespace-nowrap">− {formatCurrency(total)}</span>
                  <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
                {open && list.length > 1 && <SortBar sort={cardSort} onChange={setCardSort} className="border-t border-slate-100 dark:border-white/5 py-2" />}
                {open && (
                  <ul className="divide-y divide-slate-100 dark:divide-white/5 border-t border-slate-100 dark:border-white/5">
                    {sortTransactions(list, cardSort).map((tx) => (
                      <TransactionRow key={tx.id} tx={tx} category={catById[tx.category_id]} account={accById[tx.account_id]} threshold={threshold} onEdit={setEditing} onDelete={onDelete} compact />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {groups.length === 0 && cardGroups.length === 0 ? (
        <div className={`${card} p-10 text-center text-slate-500 dark:text-slate-400`}>{t('noTransactions')}</div>
      ) : groups.length === 0 ? null : (
        <div className="space-y-4">
          {groups.map(([date, list]) => {
            const dayNet = list.reduce((acc, tx) => acc + (tx.kind === 'income' ? tx.amount : -tx.amount), 0);
            return (
              <section key={date} className={`${card} px-4 py-2`}>
                <div className="flex justify-between items-center pt-2 pb-1 border-b border-slate-100 dark:border-white/5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{dayFmt.format(new Date(`${date}T12:00:00`))}</h3>
                  <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">{dayNet >= 0 ? '+' : '−'} {formatCurrency(Math.abs(dayNet))}</span>
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-white/5">
                  {list.map((tx) => (
                    <TransactionRow key={tx.id} tx={tx} category={catById[tx.category_id]} account={accById[tx.account_id]} threshold={threshold} onEdit={tx.payment_method === 'carryover' ? undefined : setEditing} onDelete={onDelete} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {editing && <TransactionForm categories={categories} accounts={accounts} transaction={editing.id ? editing : null} defaultDate={defaultDate} onClose={close} />}
    </div>
  );
}
