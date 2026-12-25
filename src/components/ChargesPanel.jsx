'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bell, BellOff, Check, Copy, FileText, Link2, Loader2, RotateCcw, ShieldCheck, X, Clock, ChevronDown } from 'lucide-react';
import {
  getChargesAdmin, createPayerLink, deactivatePayerLink, setPayerPin, approveCharge, rejectCharge, undoApproval,
  getChargeReceipt, savePushSubscription, removePushSubscription, sendTestPush,
} from '@/actions/charges';
import { useLocale } from './LocaleProvider';
import { card, input, primaryBtn, ghostBtn } from './ui';

const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const when = (iso, lang) => (iso ? new Date(iso).toLocaleString(lang === 'en' ? 'en-US' : 'pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

// Installments tab: the private payment link of this panel and the payments waiting for approval.
export default function ChargesPanel({ dashboardId }) {
  const { lang } = useLocale();
  const tr = (pt, en) => (lang === 'en' ? en : pt);
  const router = useRouter();
  const highlight = useSearchParams().get('cobranca');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [newLink, setNewLink] = useState('');
  const [receipt, setReceipt] = useState(null);

  const load = useCallback(async () => {
    const r = await getChargesAdmin(dashboardId).catch(() => ({ ok: false, error: 'offline' }));
    if (r?.ok) { setData(r); setError(''); } else setError(r?.error || 'erro');
  }, [dashboardId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!highlight || !data) return;
    document.getElementById(`cobranca-${highlight}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlight, data]);

  const run = async (key, fn, { refresh = true } = {}) => {
    setBusy(key); setError('');
    try {
      const r = await fn();
      if (r?.ok === false) { setError(r.error); return r; }
      await load();
      if (refresh) router.refresh(); // totals of the Installments tab change after an approval
      return r;
    } finally { setBusy(''); }
  };

  if (!data) {
    if (/relation|does not exist|schema cache/i.test(error)) {
      return (
        <div className={`${card} p-4 text-sm text-amber-700 dark:text-amber-300 space-y-1`}>
          <p>{tr('Para usar a página de cobrança, rode a migração supabase/migrations/006_pix_charges.sql no Supabase.', 'To use the payment page, run supabase/migrations/006_pix_charges.sql in Supabase.')}</p>
          <p className="text-xs text-slate-500 break-all">{tr('Detalhe', 'Detail')}: {error}</p>
        </div>
      );
    }
    return error ? <div className={`${card} p-4 text-sm text-red-600`}>{error}</div> : null;
  }

  return (
    <section className="space-y-3">
      {data.awaiting.length > 0 && (
        <div className={`${card} p-4 space-y-3 border-amber-300 dark:border-amber-500/40`}>
          <h2 className="flex items-center gap-2 font-bold text-slate-800 dark:text-white">
            <span className="inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-full bg-amber-500 text-white text-xs">{data.awaiting.length}</span>
            {data.awaiting.length > 1 ? tr('pagamentos para aprovar', 'payments to approve') : tr('pagamento para aprovar', 'payment to approve')}
          </h2>
          {data.awaiting.map((c) => (
            <article key={c.id} id={`cobranca-${c.id}`} className={`rounded-xl border p-3 space-y-2 ${highlight === c.id ? 'border-violet-500 ring-2 ring-violet-500/30' : 'border-slate-200 dark:border-white/10'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-semibold">{c.payerName} · {brl(c.total)}{c.isPartial ? ` · ${tr('parcial', 'partial')}` : ''}</p>
                <span className="text-xs text-slate-500">{tr('Paguei em', 'Marked paid')} {when(c.paidMarkedAt, lang)}</span>
              </div>
              <Items items={c.items} tr={tr} />
              <p className="text-xs text-slate-500">{tr('Confira no extrato do seu banco antes de aprovar.', 'Check your bank statement before approving.')}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={primaryBtn} disabled={!!busy} onClick={() => run(`ap-${c.id}`, () => approveCharge(c.id))}>
                  {busy === `ap-${c.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}{tr('Aprovar', 'Approve')}
                </button>
                <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => {
                  const reason = window.prompt(tr('Motivo da recusa (opcional, a pessoa vê):', 'Reason (optional, the person sees it):'), '');
                  if (reason === null) return;
                  run(`rj-${c.id}`, () => rejectCharge(c.id, reason), { refresh: false });
                }}><X className="w-4 h-4" />{tr('Recusar', 'Reject')}</button>
                {c.hasReceipt && (
                  <button type="button" className={ghostBtn} disabled={!!busy} onClick={async () => {
                    setBusy(`rc-${c.id}`);
                    const r = await getChargeReceipt(c.id).finally(() => setBusy(''));
                    if (r?.ok) setReceipt(r); else setError(r?.error || 'erro');
                  }}><FileText className="w-4 h-4" />{tr('Comprovante', 'Receipt')}</button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {newLink && (
            <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 p-3 space-y-2">
              <p className="font-semibold text-emerald-800 dark:text-emerald-200">{tr('Link criado. Copie agora: ele só aparece esta vez.', 'Link created. Copy it now: it is shown only this once.')}</p>
              <code className="block break-all text-xs bg-white dark:bg-black/20 rounded-lg p-2 select-all">{newLink}</code>
              <CopyButton text={newLink} tr={tr} />
            </div>
          )}
      <details className={`${card} p-4 group`} open={!data.link || undefined}>
        <summary className="flex items-center justify-between gap-2 cursor-pointer list-none">
          <span className="flex items-center gap-2 font-bold text-slate-800 dark:text-white"><Link2 className="w-5 h-5 text-violet-600" />{tr('Página de pagamento', 'Payment page')}</span>
          <span className="flex items-center gap-2 text-sm text-slate-500">
            {data.link ? tr(`ativa para ${data.link.payerName}`, `active for ${data.link.payerName}`) : tr('desligada', 'off')}
            <ChevronDown className="w-4 h-4 group-open:rotate-180 transition-transform" />
          </span>
        </summary>
        <div className="mt-3 space-y-3 text-sm">
          <p className="text-slate-600 dark:text-slate-300">{tr(
            'Quem te deve abre o link, escolhe meses ou itens, paga por PIX na sua chave e toca em "Paguei". Os itens só ficam pagos depois que você aprovar aqui.',
            'The person who owes you opens the link, picks months or items, pays by PIX to your key and taps "Paguei". Items are paid only after you approve here.')}</p>
          {!data.pixReady && <p className="text-amber-700 dark:text-amber-300">{tr('Configure PIX_KEY, PIX_NAME e PIX_CITY na Vercel para a página gerar o PIX.', 'Set PIX_KEY, PIX_NAME and PIX_CITY on Vercel so the page can create the PIX.')}</p>}


          {data.link ? (
            <div className="space-y-2">
              <p className="text-slate-600 dark:text-slate-300">
                {tr('Para', 'For')} <strong>{data.link.payerName}</strong> · {tr('criado em', 'created')} {when(data.link.createdAt, lang)} · {tr('último acesso', 'last access')} {when(data.link.lastAccessAt, lang)} · PIN {data.link.hasPin ? tr('ligado', 'on') : tr('desligado', 'off')}
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ghostBtn} disabled={!!busy} onClick={async () => {
                  if (!window.confirm(tr('Gerar um link novo? O link atual para de funcionar.', 'Create a new link? The current one stops working.'))) return;
                  const pin = window.prompt(tr('PIN de 4 números (opcional, deixe vazio para não usar):', '4-digit PIN (optional, leave empty for none):'), '');
                  if (pin === null) return;
                  const r = await run('new', () => createPayerLink(dashboardId, data.link.payerName, pin.trim()), { refresh: false });
                  if (r?.ok) setNewLink(`${window.location.origin}${r.path}`);
                }}><RotateCcw className="w-4 h-4" />{tr('Gerar link novo', 'New link')}</button>
                <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => {
                  const pin = window.prompt(tr('Novo PIN de 4 números (vazio desliga o PIN):', 'New 4-digit PIN (empty turns it off):'), '');
                  if (pin === null) return;
                  run('pin', () => setPayerPin(data.link.id, pin.trim()), { refresh: false });
                }}><ShieldCheck className="w-4 h-4" />{tr('Mudar PIN', 'Change PIN')}</button>
                <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => {
                  if (!window.confirm(tr('Desligar o link? A pessoa não consegue mais abrir a página.', 'Turn the link off? The person can no longer open the page.'))) return;
                  run('off', () => deactivatePayerLink(data.link.id), { refresh: false }).then(() => setNewLink(''));
                }}><X className="w-4 h-4" />{tr('Desligar', 'Turn off')}</button>
              </div>
            </div>
          ) : (
            <NewLinkForm busy={busy} tr={tr} onCreate={async (name, pin) => {
              const r = await run('new', () => createPayerLink(dashboardId, name, pin), { refresh: false });
              if (r?.ok) setNewLink(`${window.location.origin}${r.path}`);
            }} />
          )}

          <PushToggle ready={data.pushReady} vapidKey={data.vapidPublicKey} tr={tr} />

          {(data.recent.length > 0 || data.open.length > 0) && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-white/10">
              <p className="font-semibold text-slate-700 dark:text-slate-200">{tr('Últimas cobranças', 'Recent charges')}</p>
              {data.open.map((c) => (
                <p key={c.id} className="flex items-center gap-2 text-slate-600 dark:text-slate-300"><Clock className="w-4 h-4 text-slate-400" />{c.payerName} · {brl(c.total)} · {tr('PIX gerado, ainda sem "Paguei"', 'PIX created, not marked paid yet')}</p>
              ))}
              {data.recent.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className={c.status === 'approved' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                    {c.payerName} · {brl(c.total)} · {c.status === 'approved' ? tr('aprovado', 'approved') : tr('recusado', 'rejected')} {when(c.decidedAt, lang)}
                  </span>
                  {c.status === 'approved' && (
                    <button type="button" className="text-xs underline text-slate-500" disabled={!!busy} onClick={() => {
                      if (!window.confirm(tr('Desfazer esta aprovação? O valor volta a ficar em aberto e o pagamento volta para "aguardando".', 'Undo this approval? The amount opens again and the payment waits again.'))) return;
                      run(`un-${c.id}`, () => undoApproval(c.id));
                    }}>{tr('Desfazer', 'Undo')}</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </details>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {receipt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={() => setReceipt(null)}>
          <div className="bg-white dark:bg-[#1a1424] rounded-2xl p-3 max-w-lg w-full max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm font-semibold truncate">{receipt.fileName || tr('Comprovante', 'Receipt')}</span>
              <button type="button" onClick={() => setReceipt(null)} aria-label="Fechar"><X className="w-5 h-5" /></button>
            </div>
            {receipt.mime === 'application/pdf'
              ? <iframe title="Comprovante" src={receipt.dataUrl} className="w-full h-[70vh] rounded-lg" />
              : <img src={receipt.dataUrl} alt="Comprovante" className="w-full rounded-lg" />}
          </div>
        </div>
      )}
    </section>
  );
}

function Items({ items, tr }) {
  return (
    <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-0.5">
      {items.map((i) => (
        <li key={`${i.month}-${i.key}`} className="flex justify-between gap-3">
          <span className="truncate">{i.name} · {i.month}{i.amount < i.itemAmount - 0.005 ? ` · ${tr('parcial', 'partial')} (${brl(i.amount)} ${tr('de', 'of')} ${brl(i.itemAmount)})` : ''}</span>
          <span className="tabular-nums shrink-0">{brl(i.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

function CopyButton({ text, tr }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className={ghostBtn} onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { /* select-all fallback */ } setOk(true); setTimeout(() => setOk(false), 2000); }}>
      {ok ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}{ok ? tr('Copiado', 'Copied') : tr('Copiar link', 'Copy link')}
    </button>
  );
}

function NewLinkForm({ busy, tr, onCreate }) {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  return (
    <form className="grid sm:grid-cols-[1fr_8rem_auto] gap-2 items-end" onSubmit={(e) => { e.preventDefault(); onCreate(name, pin); }}>
      <label className="text-sm">{tr('Nome da pessoa', 'Person name')}<input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></label>
      <label className="text-sm">{tr('PIN (opcional)', 'PIN (optional)')}<input className={`${input} mt-1`} inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="1234" /></label>
      <button className={primaryBtn} disabled={!!busy || !name.trim() || (pin && pin.length !== 4)}>{busy === 'new' && <Loader2 className="w-4 h-4 animate-spin" />}{tr('Criar link', 'Create link')}</button>
    </form>
  );
}

// Web Push on this device: asks permission, subscribes and stores the subscription.
function PushToggle({ ready, vapidKey, tr }) {
  const [state, setState] = useState('checking'); // unsupported | off | on | denied | checking
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setState('unsupported'); return; }
    if (Notification.permission === 'denied') { setState('denied'); return; }
    navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then((s) => setState(s ? 'on' : 'off')).catch(() => setState('off'));
  }, []);
  if (!ready) {
    return <p className="text-xs text-slate-500">{tr('Avisos no celular: configure VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY na Vercel. Enquanto isso, o selo na aba Parcelas avisa.', 'Phone alerts: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on Vercel. Meanwhile the badge on the Installments tab shows new payments.')}</p>;
  }
  const enable = async () => {
    setMsg('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidKey) });
      const r = await savePushSubscription(sub.toJSON(), navigator.userAgent.includes('Mobile') ? 'Celular' : 'Computador');
      if (r?.ok === false) throw new Error(r.error);
      setState('on');
      const t = await sendTestPush();
      setMsg(t?.ok ? tr('Avisos ligados. Mandei uma notificação de teste.', 'Alerts on. A test notification was sent.') : t?.error || '');
    } catch (e) {
      setMsg(e.message || tr('Não foi possível ligar os avisos.', 'Could not turn alerts on.'));
    }
  };
  const disable = async () => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await removePushSubscription(sub.endpoint); await sub.unsubscribe(); }
    setState('off');
  };
  return (
    <div className="space-y-1">
      {state === 'on' && <button type="button" className={ghostBtn} onClick={disable}><BellOff className="w-4 h-4" />{tr('Desligar avisos neste aparelho', 'Turn alerts off on this device')}</button>}
      {state === 'off' && <button type="button" className={ghostBtn} onClick={enable}><Bell className="w-4 h-4" />{tr('Ativar avisos de pagamento neste aparelho', 'Turn on payment alerts on this device')}</button>}
      {state === 'denied' && <p className="text-xs text-slate-500">{tr('As notificações estão bloqueadas neste aparelho. Libere nas configurações do navegador.', 'Notifications are blocked on this device. Allow them in the browser settings.')}</p>}
      {state === 'unsupported' && <p className="text-xs text-slate-500">{tr('Este navegador não recebe avisos. No iPhone, instale o app na Tela de Início (iOS 16.4+) e ative por lá.', 'This browser cannot receive alerts. On iPhone, add the app to the Home Screen (iOS 16.4+) and turn them on there.')}</p>}
      {msg && <p className="text-xs text-slate-600 dark:text-slate-300">{msg}</p>}
    </div>
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const raw = atob((base64String + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
