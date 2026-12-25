import { notFound } from 'next/navigation';
import { getPayerPage } from '@/actions/charges';
import PayerView from '@/components/PayerView';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pagamento', robots: { index: false, follow: false } };

// Private page of the person who owes you: /pagar/<token>. No login; the token is the key.
export default async function PayPage({ params }) {
  const data = await getPayerPage(params.token);
  if (data?.notFound) notFound();
  return <PayerView token={params.token} initial={data} />;
}
