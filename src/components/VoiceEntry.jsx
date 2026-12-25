'use client';

import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, X, Loader2, AlertTriangle, Check } from 'lucide-react';
import { getVoiceContext } from '@/actions/finance';
import { addPurchase, errorMessage } from '@/lib/financeClient';
import { parseSpokenEntry, splitInstallments, addMonthsISO } from '@/lib/voiceEntry';
import { formatCurrency } from '@/utils/currency';
import { todayISO, TRACKING_START_DATE } from '@/utils/month';
import { useLocale } from './LocaleProvider';
import { input, label, primaryBtn, ghostBtn } from './ui';

const QUICK_INSTALLMENTS = [1, 2, 3, 4, 5, 6, 10, 12];

// Floating microphone: say "bermuda, 139 reais, Nubank, 3 vezes", check what was understood, save.
// Speech is turned into text by the browser itself (free, nothing is sent to an AI); the sentence
// is read by simple rules (src/lib/voiceEntry.js). Nothing is saved without tapping "Salvar".
export default function VoiceEntry() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Lançar por voz"
        className="fixed z-40 right-4 bottom-24 md:bottom-8 w-14 h-14 rounded-full flex items-center justify-center text-white bg-gradient-to-br from-violet-600 to-indigo-600 shadow-lg shadow-violet-500/30 active:scale-95 transition-transform"
      >
        <Mic className="w-6 h-6" />
      </button>
      {open && <VoiceDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function VoiceDialog({ onClose }) {
  const { t, lang } = useLocale();
  const [ctx, setCtx] = useState(null);
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [draft, setDraft] = useState(null); // what was understood, editable
  const [touched, setTouched] = useState({}); // fields changed by hand are not overwritten by re-parsing
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const recRef = useRef(null);
  const textRef = useRef(null);

  const SpeechRecognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    getVoiceContext().then(setCtx).catch((e) => setError(errorMessage(t, e)));
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); recRef.current?.abort?.(); };
  }, [onClose, t]);

  // Re-read the sentence whenever it changes, keeping what was edited by hand.
  useEffect(() => {
    if (!ctx) return;
    const parsed = parseSpokenEntry(text, { accounts: ctx.accounts, history: ctx.history, today: todayISO() });
    setDraft((prev) => {
      // only the installments said ("5 vezes de 40"): the purchase amount is their sum
      const amt = parsed.amount ?? (parsed.installmentValue && parsed.installments ? parsed.installmentValue * parsed.installments : null);
      const next = { ...parsed, amountText: amt != null ? amt.toFixed(2).replace('.', ',') : '', eachText: parsed.installmentValue != null ? parsed.installmentValue.toFixed(2).replace('.', ',') : '' };
      if (!prev) return next;
      for (const k of Object.keys(touched)) if (touched[k]) next[k] = prev[k];
      return next;
    });
  }, [text, ctx]); // eslint-disable-line react-hooks/exhaustive-deps

  const startListening = () => {
    if (!SpeechRecognition) { textRef.current?.focus(); return; }
    setError('');
    const rec = new SpeechRecognition();
    rec.lang = lang === 'en' ? 'en-US' : 'pt-BR';
    rec.interimResults = true;
    rec.continuous = false;
    const before = text ? `${text.trim()}, ` : '';
    rec.onresult = (e) => {
      const said = Array.from(e.results).map((r) => r[0].transcript).join(' ');
      setText(before + said);
    };
    rec.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') setError(t('voiceMicError')); };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };
  const stopListening = () => recRef.current?.stop();

  const setField = (k, v) => { setDraft((d) => ({ ...d, [k]: v })); setTouched((x) => ({ ...x, [k]: true })); };
  const accounts = ctx?.accounts || [];
  const categories = (ctx?.categories || []).filter((c) => c.kind === (draft?.kind || 'expense'));
  const account = accounts.find((a) => a.id === draft?.account_id);
  const isCard = account?.type === 'credit_card';
  const amount = draft ? Number(String(draft.amountText).replace(/\./g, '').replace(',', '.')) : 0;
  const n = isCard ? draft?.installments : 1;
  const needsInstallments = isCard && !draft?.installments; // card purchase and the installments were not said
  const canSave = draft && draft.description?.trim() && amount > 0 && draft.date && !needsInstallments && !saving;

  const eachValue = draft?.eachText ? Number(String(draft.eachText).replace(/\./g, '').replace(',', '.')) : 0;
  // installments as the bank charges them (value said, with interest) or an even split of the amount
  const parts = useMemo(() => (n > 1 ? (eachValue > 0 ? Array.from({ length: n }, () => eachValue) : amount > 0 ? splitInstallments(amount, n) : null) : null), [n, amount, eachValue]);
  const monthFmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'pt-BR', { month: 'short', year: '2-digit' });
  const fmtMonth = (iso) => monthFmt.format(new Date(`${iso}T12:00:00`));

  const save = useCallback(async (e) => {
    e?.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      await addPurchase({
        kind: draft.kind,
        description: draft.description.trim(),
        amount,
        date: draft.date,
        category_id: draft.category_id || null,
        account_id: draft.account_id || null,
        payment_method: isCard ? 'credit' : account?.type === 'cash' ? 'cash' : 'pix',
        installments: isCard ? draft.installments : 1,
        installment_value: isCard && n > 1 && eachValue > 0 ? eachValue : null,
      });
      setSaved(`${draft.description.trim()} · ${formatCurrency(amount)}${n > 1 ? ` · ${n}x` : ''}`);
      setText(''); setDraft(null); setTouched({});
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setSaving(false);
    }
  }, [canSave, draft, amount, isCard, account, n, t]);

  const chip = (active) => `px-3 py-1.5 rounded-lg text-sm font-semibold border transition-all ${active
    ? 'bg-violet-600 border-violet-600 text-white'
    : 'bg-white dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200'}`;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-sm p-0 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={save} className="w-full sm:max-w-lg bg-white dark:bg-[#1a1424] rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200/60 dark:border-white/10 p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-800 dark:text-white">{t('voiceTitle')}</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10" aria-label={t('close')}><X className="w-5 h-5" /></button>
        </div>

        {saved && (
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 rounded-xl px-3 py-2">
            <Check className="w-4 h-4 shrink-0" />{t('voiceSaved', { what: saved })}
          </p>
        )}

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={listening ? stopListening : startListening}
            className={`w-20 h-20 rounded-full flex items-center justify-center text-white shadow-lg transition-all ${listening ? 'bg-red-500 animate-pulse shadow-red-500/30' : 'bg-gradient-to-br from-violet-600 to-indigo-600 shadow-violet-500/30'}`}
            aria-label={listening ? t('voiceStop') : t('voiceSpeak')}
          >
            {listening ? <MicOff className="w-8 h-8" /> : <Mic className="w-8 h-8" />}
          </button>
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
            {listening ? t('voiceListening') : SpeechRecognition ? t('voiceTapToSpeak') : t('voiceNoSpeech')}
          </p>
        </div>

        <div>
          <label className={label}>{t('voiceSentence')}</label>
          <textarea ref={textRef} className={input} rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('voiceExample')} />
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('voiceFormat')}</p>
        </div>

        {!ctx && !error && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />{t('loading')}</p>}

        {draft && text.trim() && (
          <div className="space-y-3 rounded-xl border border-slate-200/80 dark:border-white/10 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{t('voiceUnderstood')}</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className={label}>{t('description')}</label>
                <input className={input} value={draft.description} onChange={(e) => setField('description', e.target.value)} maxLength={200} />
              </div>
              <div>
                <label className={label}>{t('amountLabel')}</label>
                <input className={input} inputMode="decimal" value={draft.amountText} onChange={(e) => setField('amountText', e.target.value)} placeholder="0,00" />
              </div>
              <div>
                <label className={label}>{t('date')}</label>
                <input className={input} type="date" min={TRACKING_START_DATE} value={draft.date} onChange={(e) => setField('date', e.target.value)} />
              </div>
              <div className="col-span-2">
                <label className={label}>{t('account')}</label>
                <select className={input} value={draft.account_id || ''} onChange={(e) => setField('account_id', e.target.value || null)}>
                  <option value="">{t('noAccount')}</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {t(`type_${a.type}`)}</option>)}
                </select>
              </div>
              <div className="col-span-2">
                <label className={label}>{t('category')}</label>
                <select className={input} value={draft.category_id || ''} onChange={(e) => setField('category_id', e.target.value || null)}>
                  <option value="">{t('uncategorized')}</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </div>

            {isCard && (
              <div className={`rounded-xl p-3 space-y-2 ${needsInstallments ? 'bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40' : 'bg-slate-50 dark:bg-white/5'}`}>
                {needsInstallments ? (
                  <p className="flex items-start gap-2 text-sm font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{t('voiceAskInstallments')}
                  </p>
                ) : (
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{t('voiceInstallments')}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {QUICK_INSTALLMENTS.map((k) => (
                    <button key={k} type="button" className={chip(draft.installments === k)} onClick={() => setField('installments', k)}>
                      {k === 1 ? t('voiceUpfront') : `${k}x`}
                    </button>
                  ))}
                  <select className={`${chip(draft.installments && !QUICK_INSTALLMENTS.includes(draft.installments))} pr-6`} value={QUICK_INSTALLMENTS.includes(draft.installments) ? '' : draft.installments || ''} onChange={(e) => setField('installments', Number(e.target.value) || null)} aria-label={t('voiceOther')}>
                    <option value="">{t('voiceOther')}</option>
                    {Array.from({ length: 47 }, (_, i) => i + 2).filter((k) => !QUICK_INSTALLMENTS.includes(k)).map((k) => <option key={k} value={k}>{k}x</option>)}
                  </select>
                </div>
                {n > 1 && (
                  <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                    {t('voiceEachLabel')}
                    <input className={`${input} w-28 py-1.5`} inputMode="decimal" placeholder={parts ? parts[parts.length - 1].toFixed(2).replace('.', ',') : '0,00'} value={draft.eachText || ''} onChange={(e) => setField('eachText', e.target.value)} />
                  </label>
                )}
                {parts && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {t('voiceSplit', { n, value: formatCurrency(parts[parts.length - 1]), from: fmtMonth(draft.date), to: fmtMonth(addMonthsISO(draft.date, n - 1)) })}
                    {eachValue > 0 && amount > 0 && Math.abs(eachValue * n - amount) >= 0.01 ? ` · ${t('voiceInterest', { total: formatCurrency(eachValue * n), interest: formatCurrency(eachValue * n - amount) })}` : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex gap-2">
          <button type="button" className={`${ghostBtn} flex-1`} onClick={onClose}>{t('close')}</button>
          <button type="submit" disabled={!canSave} className={`${primaryBtn} flex-[2]`}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? t('saving') : needsInstallments ? t('voiceChooseFirst') : t('save')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
