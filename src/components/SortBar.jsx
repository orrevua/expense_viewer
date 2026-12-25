'use client';

import { ArrowDown, ArrowUp } from 'lucide-react';
import { useLocale } from './LocaleProvider';

// Sorting of a list of purchases: by amount, date or name; tapping the active option reverses it.
// Defaults: amount and date from the biggest/newest, name from A to Z.
export const DEFAULT_DIR = { amount: 'desc', date: 'desc', name: 'asc' };

export function sortTransactions(list, sort) {
  const { key = 'amount', dir = DEFAULT_DIR[key] } = sort || {};
  const sign = dir === 'asc' ? 1 : -1;
  const cmp = {
    amount: (a, b) => (Number(a.amount) - Number(b.amount)) || String(a.date).localeCompare(String(b.date)),
    date: (a, b) => String(a.date).localeCompare(String(b.date)) || (Number(a.amount) - Number(b.amount)),
    name: (a, b) => String(a.description || '').localeCompare(String(b.description || ''), 'pt-BR', { sensitivity: 'base', numeric: true }) || String(a.date).localeCompare(String(b.date)),
  }[key];
  return [...list].sort((a, b) => sign * cmp(a, b));
}

export default function SortBar({ sort, onChange, className = '' }) {
  const { t } = useLocale();
  const current = sort?.key || 'amount';
  const dir = sort?.dir || DEFAULT_DIR[current];
  const pick = (key) => onChange(key === current ? { key, dir: dir === 'asc' ? 'desc' : 'asc' } : { key, dir: DEFAULT_DIR[key] });
  return (
    <div className={`flex items-center gap-1 ${className}`} role="group" aria-label={t('sortBy')}>
      <span className="text-[11px] text-slate-400 dark:text-slate-500 mr-0.5">{t('sortBy')}</span>
      {['amount', 'date', 'name'].map((key) => {
        const active = key === current;
        const Arrow = dir === 'asc' ? ArrowUp : ArrowDown;
        return (
          <button
            key={key}
            type="button"
            onClick={() => pick(key)}
            aria-pressed={active}
            className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-xs font-semibold transition-all ${active ? 'bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10'}`}
          >
            {t(`sort_${key}`)}
            {active && <Arrow className="w-3 h-3" />}
          </button>
        );
      })}
    </div>
  );
}
