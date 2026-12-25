import { redirect } from 'next/navigation';
import { getSessionUser } from '@/actions/auth';
import AppShell from '@/components/AppShell';
import { countAwaitingCharges } from '@/actions/charges';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }) {
  const user = await getSessionUser();
  if (!user?.id) redirect('/login');
  const awaitingCount = await countAwaitingCharges(); // payments waiting for your approval (badge)
  return <AppShell userName={user.name} awaitingCount={awaitingCount}>{children}</AppShell>;
}
