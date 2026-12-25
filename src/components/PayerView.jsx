'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, ChevronDown, Clock, Copy, Loader2, Lock, Paperclip, RotateCcw, X, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { getPayerPage, verifyPayerPin, createCharge, cancelCharge, markChargePaid } from '@/actions/charges';

// Page of the person who owes you (pt-BR only: it is for Brazilian PIX payers).
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const parseMoney = (s) => Number(String(s || '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
const MONTHS = { Jan: 'janeiro', Feb: 'fevereiro', Mar: 'março', Apr: 'abril', May: 'maio', Jun: 'junho', Jul: 'julho', Aug: 'agosto', Sep: 'setembro', Oct: 'outubro', Nov: 'novembro', Dec: 'dezembro' };
const monthLabel = (m) => { const [a, y] = String(m).split('/'); return MONTHS[a] ? `${MONTHS[a][0].toUpperCase()}${MONTHS[a].slice(1)} de ${y}` : m; };
const dateTime = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const card = 'bg-white/80 dark:bg-white/5 rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-sm';
const btn = 'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed min-h-[48px] px-4';
const primary = `${btn} bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-md shadow-violet-500/20`;
const ghost = `${btn} border border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200 bg-white dark:bg-white/5`;

export default function PayerView({ token, initial }) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(initial?.ok === false ? initial.error : '');
  const reload = useCallback(async () => {
    const d = await getPayerPage(token);
    if (d?.ok === false) setError(d.error || 'Não foi possível carregar.'); else setData(d);
    return d;
  }, [token]);

  if (data?.needPin) return <PinScreen token={token} name={data.payerName} onDone={reload} />;
  if (!data?.ok) return <Shell><p className="text-red-600">{error || 'Não foi possível carregar a página.'}</p></Shell>;

  const run = async (key, fn) => {
    setBusy(key); setError('');
    try {
      const r = await fn();
      if (r?.ok === false) { setError(r.error); return r; }
      await reload();
      return r;
    } catch {
      setError('Sem conexão. Tente de novo.');
      return null;
    } finally { setBusy(''); }
  };

  const open = data.months.filter((m) => !m.isPaid);
  const paidMonths = data.months.filter((m) => m.isPaid && m.total > 0);
  const totalLeft = open.reduce((a, m) => a + m.remaining, 0);
  const active = data.charges.filter((c) => c.status === 'generated');
  const waiting = data.charges.filter((c) => c.status === 'awaiting');
  const expired = data.charges.filter((c) => c.status === 'expired' && Date.now() - new Date(c.expiresAt).getTime() < 3 * 864e5); // after 3 days it just disappears
  const recentRejected = data.charges.filter((c) => c.status === 'rejected' && Date.now() - new Date(c.decidedAt).getTime() < 14 * 864e5);
  const approved = data.charges.filter((c) => c.status === 'approved');

  return (
    <Shell>
      <header className="space-y-1">
        <p className="text-sm text-slate-500 dark:text-slate-400">Olá, {data.payerName}</p>
        <h1 className="text-2xl font-bold">Falta pagar {brl(totalLeft)}</h1>
        {data.panelName ? <p className="text-sm text-slate-500 dark:text-slate-400">{data.panelName}</p> : null}
      </header>

      {!data.pixReady && <Notice tone="warn">O PIX ainda não está configurado por quem te mandou o link. Avise a pessoa.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {active.map((c) => (
        <ActiveCharge key={c.id} charge={c} busy={busy} onPaid={(fd) => run(`paid-${c.id}`, () => markChargePaid(token, c.id, fd))} onCancel={() => run(`cancel-${c.id}`, () => cancelCharge(token, c.id))} />
      ))}

      {waiting.map((c) => (
        <section key={c.id} className={`${card} p-4 space-y-2 border-amber-300 dark:border-amber-500/40`}>
          <p className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300"><Clock className="w-5 h-5" />Aguardando aprovação · {brl(c.total)}</p>
          <p className="text-sm text-slate-600 dark:text-slate-300">Você marcou "Paguei" em {dateTime(c.paidMarkedAt)}. Os itens ficam pagos quando a pessoa confirmar no extrato dela.</p>
          <ItemList items={c.items} />
        </section>
      ))}

      {expired.map((c) => (
        <section key={c.id} className={`${card} p-4 space-y-3`}>
          <p className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200"><AlertTriangle className="w-5 h-5 text-amber-500" />Esta cobrança expirou · {brl(c.total)}</p>
          <p className="text-sm text-slate-600 dark:text-slate-300">Ela ficou 24 horas sem "Paguei". Gere outra com os mesmos itens. O valor é recalculado agora.</p>
          <ItemList items={c.items} />
          <div className="grid sm:grid-cols-2 gap-2">
            <button type="button" className={primary} disabled={!!busy || !data.pixReady} onClick={() => run(`regen-${c.id}`, async () => {
              const r = await createCharge(token, c.isPartial
                ? { items: [], partial: { month: c.items[0].month, key: c.items[0].key, amount: c.total } }
                : { items: c.items.map((i) => ({ month: i.month, key: i.key })), partial: null });
              if (r?.ok) await cancelCharge(token, c.id).catch(() => {});
              return r;
            })}>
              {busy === `regen-${c.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}Gerar outra
            </button>
            <PaidButton label="Já paguei o código antigo" busy={busy === `paid-${c.id}`} disabled={!!busy} onPaid={(fd) => run(`paid-${c.id}`, () => markChargePaid(token, c.id, fd))} />
          </div>
        </section>
      ))}

      {recentRejected.map((c) => (
        <Notice key={c.id} tone="error">
          <strong>Pagamento não confirmado</strong> · {brl(c.total)} de {dateTime(c.paidMarkedAt)}.{c.rejectReason ? ` Motivo: ${c.rejectReason}` : ''} Os itens voltaram a ficar em aberto.
        </Notice>
      ))}

      <Picker months={open} busy={busy} pixReady={data.pixReady} onGenerate={(sel) => run('gen', () => createCharge(token, sel))} />

      {(paidMonths.length > 0 || approved.length > 0) && (
        <details className={`${card} p-4 group`}>
          <summary className="flex items-center justify-between cursor-pointer list-none font-semibold">
            Já pago<ChevronDown className="w-5 h-5 text-slate-400 group-open:rotate-180 transition-transform" />
          </summary>
          <div className="mt-3 space-y-3">
            {approved.map((c) => (
              <div key={c.id} className="text-sm">
                <p className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="w-4 h-4" />{brl(c.total)} aprovado em {dateTime(c.decidedAt)}</p>
                <ItemList items={c.items} />
              </div>
            ))}
            {paidMonths.map((m) => (
              <p key={m.month} className="flex justify-between text-sm text-slate-500 dark:text-slate-400"><span>{monthLabel(m.month)}</span><span>Pago · {brl(m.total)}</span></p>
            ))}
          </div>
        </details>
      )}
      <p className="text-center text-xs text-slate-400 pt-2">Página privada. Não compartilhe este link.</p>
    </Shell>
  );
}

function Shell({ children }) {
  return <main className="min-h-screen px-4 py-6 sm:py-10"><div className="max-w-md mx-auto space-y-4">{children}</div></main>;
}

function Notice({ tone, children }) {
  const cls = tone === 'error' ? 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30'
    : 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-500/30';
  return <div role="status" className={`rounded-xl border px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

function ItemList({ items }) {
  return (
    <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-0.5">
      {items.map((i) => (
        <li key={`${i.month}-${i.key}`} className="flex justify-between gap-3">
          <span className="truncate">{i.name} · {monthLabel(i.month).replace(' de ', '/')}{i.amount < i.itemAmount - 0.005 ? ' · parcial' : ''}</span>
          <span className="tabular-nums shrink-0">{brl(i.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

function PinScreen({ token, name, onDone }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    const r = await verifyPayerPin(token, pin).catch(() => ({ ok: false, error: 'Sem conexão.' }));
    if (r?.ok) await onDone(); else { setError(r?.error || 'PIN errado.'); setBusy(false); }
  };
  return (
    <Shell>
      <form onSubmit={submit} className={`${card} p-6 space-y-4 text-center`}>
        <Lock className="w-8 h-8 mx-auto text-violet-600" />
        <h1 className="text-xl font-bold">Olá, {name}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">Digite o PIN de 4 números que você recebeu junto com o link.</p>
        <input className="w-40 mx-auto block text-center text-2xl tracking-[0.5em] rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 py-3" inputMode="numeric" autoComplete="one-time-code" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} autoFocus aria-label="PIN" />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className={`${primary} w-full`} disabled={pin.length !== 4 || busy}>{busy && <Loader2 className="w-4 h-4 animate-spin" />}Entrar</button>
      </form>
    </Shell>
  );
}

function Picker({ months, busy, pixReady, onGenerate }) {
  const [sel, setSel] = useState(() => new Set()); // `${month}|${key}`
  const [partialKey, setPartialKey] = useState(null);
  const [partialValue, setPartialValue] = useState('');
  const [note, setNote] = useState('');
  const k = (m, i) => `${m.month}|${i.key}`;
  const selectable = (i) => i.remaining > 0.005 && !i.lockedBy;

  // keep the selection valid when the data changes (an item got paid or locked)
  useEffect(() => {
    setSel((prev) => {
      const ok = new Set();
      for (const m of months) for (const i of m.items) if (prev.has(k(m, i)) && selectable(i)) ok.add(k(m, i));
      return ok;
    });
  }, [months]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = useMemo(() => months.flatMap((m) => m.items.filter((i) => sel.has(k(m, i))).map((i) => ({ m, i }))), [months, sel]);
  const partialItem = partialKey && chosen.length === 1 && k(chosen[0].m, chosen[0].i) === partialKey ? chosen[0] : null;
  useEffect(() => { if (partialKey && !partialItem) { setPartialKey(null); setPartialValue(''); } }, [partialKey, partialItem]);

  const pv = parseMoney(partialValue);
  const partialMax = partialItem ? Math.round((partialItem.i.remaining - 0.01) * 100) / 100 : 0;
  const partialOk = !partialItem || (pv >= 0.01 && pv <= partialMax);
  const total = partialItem ? (partialOk ? pv : 0) : chosen.reduce((a, c) => a + c.i.remaining, 0);

  const toggle = (key, on) => setSel((prev) => { const n = new Set(prev); on ? n.add(key) : n.delete(key); return n; });
  const toggleMonth = (m, on) => setSel((prev) => { const n = new Set(prev); for (const i of m.items) if (selectable(i)) on ? n.add(k(m, i)) : n.delete(k(m, i)); return n; });
  const startPartial = () => {
    if (chosen.length !== 1) return;
    setPartialKey(k(chosen[0].m, chosen[0].i));
    setPartialValue('');
  };
  const pickOnlyForPartial = (m, i) => {
    // choosing "pay part" on an item unmarks the others, with a notice
    if (chosen.length > 1) setNote('Pagamento parcial vale para um item sozinho. Os outros itens foram desmarcados.');
    setSel(new Set([k(m, i)]));
    setPartialKey(k(m, i));
    setPartialValue('');
  };

  const generate = async () => {
    setNote('');
    const selection = partialItem
      ? { items: [], partial: { month: partialItem.m.month, key: partialItem.i.key, amount: pv } }
      : { items: chosen.map(({ m, i }) => ({ month: m.month, key: i.key })), partial: null };
    const r = await onGenerate(selection);
    if (r?.ok) { setSel(new Set()); setPartialKey(null); setPartialValue(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };

  if (!months.length) return <section className={`${card} p-6 text-center text-emerald-700 dark:text-emerald-400 font-semibold`}>Está tudo pago. Obrigado!</section>;

  return (
    <section className={`${card} p-4`}>
      <h2 className="font-bold text-lg mb-1">O que você quer pagar?</h2>
      <p className="text-sm text-slate-500 dark:text-slate-400 mb-2">Marque meses inteiros ou abra um mês e escolha os itens.</p>
      <div className="divide-y divide-slate-200 dark:divide-white/10">
        {months.map((m) => {
          const avail = m.items.filter(selectable);
          const all = avail.length > 0 && avail.every((i) => sel.has(k(m, i)));
          const some = avail.some((i) => sel.has(k(m, i)));
          return (
            <details key={m.month} className="py-1 group" open={some || undefined}>
              <summary className="flex items-center gap-3 min-h-[48px] cursor-pointer list-none">
                <input type="checkbox" className="w-6 h-6 accent-violet-600 shrink-0" checked={all} ref={(el) => { if (el) el.indeterminate = !all && some; }}
                  disabled={!avail.length} onClick={(e) => e.stopPropagation()} onChange={(e) => toggleMonth(m, e.target.checked)} aria-label={`Pagar ${monthLabel(m.month)} inteiro`} />
                <span className="flex-1 font-semibold">{monthLabel(m.month)}</span>
                <span className="tabular-nums font-bold">{brl(m.remaining)}</span>
                <ChevronDown className="w-5 h-5 text-slate-400 group-open:rotate-180 transition-transform shrink-0" />
              </summary>
              <ul className="pb-2">
                {m.items.filter((i) => i.amount > 0).map((i) => {
                  const key = k(m, i);
                  const can = selectable(i);
                  const isPartial = partialKey === key && partialItem;
                  return (
                    <li key={key}>
                      <label className={`flex items-center gap-3 min-h-[48px] pl-9 ${can ? 'cursor-pointer' : 'opacity-60'}`}>
                        <input type="checkbox" className="w-6 h-6 accent-violet-600 shrink-0" disabled={!can} checked={sel.has(key)} onChange={(e) => toggle(key, e.target.checked)} />
                        <span className="flex-1 min-w-0">
                          <span className="block truncate">{i.name}</span>
                          <span className="block text-xs text-slate-500 dark:text-slate-400">
                            {[i.label,
                              i.remaining <= 0.005 ? 'pago' : i.paid > 0.005 ? `pago ${brl(i.paid)} de ${brl(i.amount)}` : null,
                              i.lockedBy ? (i.lockedByMine ? 'numa cobrança sua acima' : 'em outra cobrança') : null].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span className={`tabular-nums shrink-0 ${i.remaining <= 0.005 ? 'line-through text-slate-400' : ''}`}>{brl(i.remaining > 0.005 ? i.remaining : i.amount)}</span>
                      </label>
                      {can && !isPartial && sel.has(key) && (
                        <button type="button" className="ml-9 mb-1 text-sm text-violet-700 dark:text-violet-300 underline underline-offset-2 min-h-[36px]" onClick={() => pickOnlyForPartial(m, i)}>
                          Pagar só uma parte deste item
                        </button>
                      )}
                      {isPartial && (
                        <div className="ml-9 mb-2 flex flex-wrap items-center gap-2">
                          <label className="text-sm text-slate-600 dark:text-slate-300" htmlFor={`pv-${key}`}>Valor a pagar</label>
                          <input id={`pv-${key}`} className="w-36 min-h-[44px] rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-3 text-base" inputMode="decimal" placeholder="0,00" autoFocus value={partialValue} onChange={(e) => setPartialValue(e.target.value)} />
                          <button type="button" className="text-sm text-slate-500 underline min-h-[36px]" onClick={() => { setPartialKey(null); setPartialValue(''); }}>Pagar inteiro</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </div>
      {chosen.length === 1 && !partialItem && (
        <button type="button" className="mt-1 text-sm text-violet-700 dark:text-violet-300 underline underline-offset-2 min-h-[36px]" onClick={startPartial}>Pagar só uma parte do item marcado</button>
      )}
      <div className="flex items-baseline justify-between mt-3">
        <span className="text-sm text-slate-500 dark:text-slate-400">{!chosen.length ? 'Nada selecionado' : partialItem ? 'Parte de 1 item' : `${chosen.length} ${chosen.length > 1 ? 'itens' : 'item'}`}</span>
        <strong className="text-3xl tabular-nums">{brl(total)}</strong>
      </div>
      {note && <p className="text-sm text-amber-700 dark:text-amber-300 mt-1">{note}</p>}
      {partialItem && !partialOk && <p className="text-sm text-red-600 mt-1" aria-live="polite">Digite um valor entre R$ 0,01 e {brl(partialMax)}.</p>}
      <button type="button" className={`${primary} w-full mt-3`} disabled={!chosen.length || !partialOk || !(total > 0) || !!busy || !pixReady} onClick={generate}>
        {busy === 'gen' && <Loader2 className="w-4 h-4 animate-spin" />}Gerar PIX de {brl(total)}
      </button>
    </section>
  );
}

function ActiveCharge({ charge, busy, onPaid, onCancel }) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const [left, setLeft] = useState('');
  useEffect(() => { QRCode.toDataURL(charge.pixCode, { width: 320, margin: 1 }).then(setQr).catch(() => {}); }, [charge.pixCode]);
  useEffect(() => {
    const tick = () => {
      const ms = new Date(charge.expiresAt).getTime() - Date.now();
      if (ms <= 0) { setLeft('expirada'); return; }
      const h = Math.floor(ms / 3600e3); const m = Math.floor((ms % 3600e3) / 60e3);
      setLeft(h > 0 ? `${h}h ${m}min` : `${m}min`);
    };
    tick();
    const id = setInterval(tick, 30e3);
    return () => clearInterval(id);
  }, [charge.expiresAt]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(charge.pixCode); } catch { /* old browsers: the code is visible to copy by hand */ }
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };
  return (
    <section className={`${card} p-4 space-y-3 border-violet-300 dark:border-violet-500/40`}>
      <div className="flex items-baseline justify-between">
        <h2 className="font-bold">PIX gerado</h2>
        <span className="text-xs text-slate-500 dark:text-slate-400">vale por mais {left}</span>
      </div>
      <p className="text-3xl font-bold tabular-nums text-center">{brl(charge.total)}</p>
      {qr && <img src={qr} alt="QR code do PIX" className="mx-auto rounded-xl bg-white p-2 w-56 h-56" />}
      <code className="block text-[11px] break-all bg-slate-50 dark:bg-white/5 rounded-lg p-2 text-slate-500 dark:text-slate-400 select-all">{charge.pixCode}</code>
      <button type="button" className={`${ghost} w-full`} onClick={copy}>{copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}{copied ? 'Copiado' : 'Copiar código PIX'}</button>
      <ItemList items={charge.items} />
      <p className="text-sm text-slate-600 dark:text-slate-300">Pague no app do seu banco e depois toque em "Paguei".</p>
      <PaidButton label="Paguei" busy={busy === `paid-${charge.id}`} disabled={!!busy} onPaid={onPaid} primaryStyle />
      <button type="button" className="w-full text-sm text-slate-500 underline min-h-[40px]" disabled={!!busy} onClick={onCancel}>
        {busy === `cancel-${charge.id}` ? 'Cancelando…' : 'Cancelar esta cobrança'}
      </button>
    </section>
  );
}

// "Paguei" with an optional receipt (image or PDF).
function PaidButton({ label, busy, disabled, onPaid, primaryStyle }) {
  const [file, setFile] = useState(null);
  const [err, setErr] = useState('');
  const send = async () => {
    const fd = new FormData();
    if (file) fd.append('receipt', file);
    await onPaid(fd);
  };
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300 cursor-pointer min-h-[40px]">
        <Paperclip className="w-4 h-4" />
        <span className="flex-1 truncate">{file ? file.name : 'Anexar comprovante (opcional)'}</span>
        {file && <button type="button" onClick={(e) => { e.preventDefault(); setFile(null); }} aria-label="Remover comprovante"><X className="w-4 h-4" /></button>}
        <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => {
          const f = e.target.files?.[0] || null;
          if (f && f.size > 4 * 1024 * 1024) { setErr('O comprovante pode ter até 4 MB.'); return; }
          setErr(''); setFile(f);
        }} />
      </label>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <button type="button" className={`${primaryStyle ? primary : ghost} w-full`} disabled={disabled} onClick={send}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}{label}
      </button>
    </div>
  );
}
