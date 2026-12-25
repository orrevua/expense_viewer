'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, ArrowLeftRight, CreditCard, LogOut, Moon, Sun, Loader2, Wallet, Repeat, Users, PiggyBank as Piggy, Target, MoreHorizontal, ChevronDown, Languages, X } from 'lucide-react';
import { logout } from '@/actions/auth';
import { useLocale } from './LocaleProvider';
import InstallButton from './InstallButton';
import VoiceEntry from './VoiceEntry';

// Only the four most used tabs are always visible; the rest is under "Mais".
const MAIN = [
  { href: '/', key: 'navOverview', short: 'navShortOverview', icon: LayoutDashboard },
  { href: '/transactions', key: 'navTransactions', short: 'navShortTransactions', icon: ArrowLeftRight },
  { href: '/accounts', key: 'navAccounts', short: 'navShortAccounts', icon: CreditCard },
  { href: '/installments', key: 'navInstallments', short: 'navShortInstallments', icon: Users },
];
const MORE = [
  { href: '/recurring', key: 'navRecurring', short: 'navShortRecurring', icon: Repeat },
  { href: '/savings', key: 'navSavings', short: 'navShortSavings', icon: Piggy },
  { href: '/budgets', key: 'navBudgets', short: 'navShortBudgets', icon: Target },
];

function useClickOutside(ref, onOutside, active) {
  useEffect(() => {
    if (!active) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onOutside(); };
    const onKey = (e) => e.key === 'Escape' && onOutside();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [ref, onOutside, active]);
}

export default function AppShell({ userName, awaitingCount = 0, children }) {
  const { t, lang, toggle, dark, toggleDark } = useLocale();
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false); // desktop "Mais" menu
  const [accountOpen, setAccountOpen] = useState(false); // desktop account menu
  const [sheetOpen, setSheetOpen] = useState(false); // mobile "Mais" sheet
  const moreRef = useRef(null);
  const accountRef = useRef(null);
  useClickOutside(moreRef, () => setMoreOpen(false), moreOpen);
  useClickOutside(accountRef, () => setAccountOpen(false), accountOpen);
  useEffect(() => { setMoreOpen(false); setAccountOpen(false); setSheetOpen(false); }, [pathname]);

  const isActive = (href) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  const moreActive = MORE.some((m) => isActive(m.href));
  const initial = (userName || '?').trim().charAt(0).toUpperCase();
  const signOut = async () => { setLoggingOut(true); await logout(); };
  const badge = (cls) => awaitingCount > 0 && (
    <span className={`rounded-full bg-amber-500 text-white font-bold flex items-center justify-center ${cls}`} title={t('awaitingBadge', { count: awaitingCount })}>{awaitingCount}</span>
  );

  const menuItem = 'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 text-left';
  const settings = (
    <>
      <InstallButton className={menuItem} showLabel />
      <button type="button" onClick={toggle} className={menuItem}>
        <Languages className="w-4 h-4 text-slate-400" />{lang === 'en' ? 'Mudar para Português' : 'Switch to English'}
      </button>
      <button type="button" onClick={toggleDark} className={menuItem}>
        {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-400" />}{dark ? t('lightMode') : t('darkMode')}
      </button>
      <button type="button" onClick={signOut} disabled={loggingOut} className={`${menuItem} text-red-600 dark:text-red-400`}>
        {loggingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}{t('signOut')}
      </button>
    </>
  );

  return (
    <div className="min-h-screen font-sans pb-24 md:pb-8">
      <header className="sticky top-0 z-30 bg-white/70 dark:bg-[#120d1a]/80 backdrop-blur-md border-b border-slate-200/60 dark:border-white/10 pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-4 md:px-8 h-14 md:h-16 flex items-center gap-4">
          <Link href="/" className="flex items-center gap-2 shrink-0">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center shadow-md shadow-violet-500/20">
              <Wallet className="w-5 h-5 text-white" />
            </span>
            <span className="text-lg font-bold text-slate-800 dark:text-white md:hidden lg:block">{t('appName')}</span>
          </Link>

          <nav className="hidden md:flex items-center gap-1 ml-2 lg:ml-6">
            {MAIN.map(({ href, key, short, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                  isActive(href) ? 'bg-violet-600 text-white shadow-sm shadow-violet-500/30' : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10'
                }`}
              >
                <Icon className="w-4 h-4" />
                {/* tablet width: short names, so the header never spills over */}
                <span className="xl:hidden">{t(short)}</span>
                <span className="hidden xl:inline">{t(key)}</span>
                {href === '/installments' && badge('min-w-5 h-5 px-1 text-[11px]')}
              </Link>
            ))}
            <div className="relative" ref={moreRef}>
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                aria-expanded={moreOpen}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                  moreActive ? 'bg-violet-600 text-white shadow-sm shadow-violet-500/30' : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10'
                }`}
              >
                {moreActive ? (
                  <>
                    <span className="xl:hidden">{t(MORE.find((m) => isActive(m.href)).short)}</span>
                    <span className="hidden xl:inline">{t(MORE.find((m) => isActive(m.href)).key)}</span>
                  </>
                ) : t('navMore')}
                <ChevronDown className={`w-4 h-4 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
              </button>
              {moreOpen && (
                <div className="absolute left-0 top-full mt-2 w-56 p-1.5 rounded-2xl bg-white dark:bg-[#1a1424] border border-slate-200/70 dark:border-white/10 shadow-xl">
                  {MORE.map(({ href, key, icon: Icon }) => (
                    <Link key={href} href={href} className={`${menuItem} ${isActive(href) ? 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300' : ''}`}>
                      <Icon className="w-4 h-4 text-slate-400" />{t(key)}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </nav>

          <div className="ml-auto hidden md:block relative" ref={accountRef}>
            <button
              type="button"
              onClick={() => setAccountOpen((v) => !v)}
              aria-expanded={accountOpen}
              aria-label={t('accountMenu')}
              className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full border border-slate-200/70 dark:border-white/10 bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20"
            >
              <span className="w-8 h-8 rounded-full bg-gradient-to-br from-violet-500 to-indigo-500 text-white text-sm font-bold flex items-center justify-center">{initial}</span>
              <ChevronDown className="w-4 h-4 text-slate-400" />
            </button>
            {accountOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 p-1.5 rounded-2xl bg-white dark:bg-[#1a1424] border border-slate-200/70 dark:border-white/10 shadow-xl">
                {userName && <p className="px-3 py-2 text-sm font-semibold text-slate-800 dark:text-white truncate">{userName}</p>}
                {settings}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Mobile: 4 tabs + "Mais" */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/90 dark:bg-[#120d1a]/95 backdrop-blur-md border-t border-slate-200/60 dark:border-white/10 grid grid-cols-5 pb-[env(safe-area-inset-bottom)]">
        {MAIN.map(({ href, short, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={`flex flex-col items-center gap-1 py-2.5 text-[11px] leading-tight font-medium ${isActive(href) ? 'text-violet-600 dark:text-violet-400' : 'text-slate-500 dark:text-slate-400'}`}
          >
            <span className="relative">
              <Icon className="w-6 h-6" />
              {href === '/installments' && badge('absolute -top-1.5 -right-2.5 min-w-4 h-4 px-1 text-[10px]')}
            </span>
            {t(short)}
          </Link>
        ))}
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className={`flex flex-col items-center gap-1 py-2.5 text-[11px] leading-tight font-medium ${moreActive ? 'text-violet-600 dark:text-violet-400' : 'text-slate-500 dark:text-slate-400'}`}
        >
          <MoreHorizontal className="w-6 h-6" />
          {t('navMore')}
        </button>
      </nav>

      {sheetOpen && (
        <div className="md:hidden fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm" onClick={() => setSheetOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white dark:bg-[#1a1424] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-500 dark:text-slate-400 truncate">{userName}</span>
              <button type="button" onClick={() => setSheetOpen(false)} className="p-2 -mr-2 text-slate-400" aria-label={t('close')}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {MORE.map(({ href, key, icon: Icon }) => (
                <Link key={href} href={href} className={`flex flex-col items-center gap-2 py-4 rounded-2xl text-sm font-medium ${isActive(href) ? 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'bg-slate-50 dark:bg-white/5 text-slate-700 dark:text-slate-200'}`}>
                  <Icon className="w-6 h-6" />{t(key)}
                </Link>
              ))}
            </div>
            <div className="border-t border-slate-200/70 dark:border-white/10 pt-2">{settings}</div>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto p-4 md:p-8">{children}</main>

      <VoiceEntry />
    </div>
  );
}
