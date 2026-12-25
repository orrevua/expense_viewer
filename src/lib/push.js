// Web Push (free): sends a notification to the owner's devices when someone taps "Paguei".
// Needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the environment (generated once).
// Without them nothing is sent, and the badge in the Installments tab still shows the payment.
import { supabase } from '@/lib/supabase';

export function pushConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export async function notifyOwner(userId, payload) {
  if (!pushConfigured() || !supabase) return { sent: 0 };
  const webpush = (await import('web-push')).default;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:avisos@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const { data: subs } = await supabase.from('push_subscriptions').select('*').eq('user_id', userId);
  let sent = 0;
  await Promise.all((subs || []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 24 * 3600 });
      sent++;
    } catch (e) {
      // the device unsubscribed or the subscription expired: forget it
      if (e?.statusCode === 404 || e?.statusCode === 410) await supabase.from('push_subscriptions').delete().eq('id', s.id);
      else console.error('push failed', e?.statusCode || e);
    }
  }));
  return { sent };
}
