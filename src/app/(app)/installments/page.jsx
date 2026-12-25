import Header from '@/components/Header';
import InstallmentCard from '@/components/InstallmentCard';
import OneTimeExpense from '@/components/OneTimeExpense';
import HistoryAccordion from '@/components/HistoryAccordion';
import AddExpense from '@/components/AddExpense';
import ShareButton from '@/components/ShareButton';
import BackupButton from '@/components/BackupButton';
import DashboardSelector from '@/components/DashboardSelector';
import LocalizedHeading from '@/components/LocalizedHeading';
import LocalizedParagraph from '@/components/LocalizedParagraph';
import SpendingTrendChart from '@/components/SpendingTrendChart';
import ChargesPanel from '@/components/ChargesPanel';
import { getDashboardData, getDashboards } from '@/actions/dashboard';
import { initialData } from '@/data/initialData';

export default async function InstallmentsPage({ searchParams }) {
  let dashboards = [];
  try {
    dashboards = await getDashboards();
  } catch(e) {
    console.error("Database connection failed or not seeded.");
  }

  // Find default dashboard
  const defaultDashboard = dashboards.find(d => d.is_default) || (dashboards.length > 0 ? dashboards[0] : null);
  
  let activeDashboardId = searchParams.dashboardId || (defaultDashboard ? defaultDashboard.id : null);

  let dashboardData;
  if (activeDashboardId) {
    try {
      dashboardData = await getDashboardData(activeDashboardId);
    } catch (error) {
      console.error("Database error fetching dashboard ID.", error);
    }
  }

  const owedToMe = dashboards.find((d) => d.id === activeDashboardId)?.direction === 'owed_to_me';
  const data = dashboardData || (dashboards.length === 0 ? initialData : { installmentExpenses: [], oneTimeExpenses: [], timeline: [], summary: { totalCurrentMonth: 0 } });

  return (
    <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <LocalizedHeading k="navInstallments" as="h1" className="text-2xl font-bold text-slate-800 dark:text-white">Installments</LocalizedHeading>
          <div className="flex flex-wrap gap-2">
            <BackupButton />
            <ShareButton activeDashboardId={activeDashboardId} />
          </div>
        </div>

        <DashboardSelector dashboards={dashboards} activeId={activeDashboardId || ''} />

        {/* the payment page exists only on panels of what someone owes you */}
        {activeDashboardId && owedToMe ? <ChargesPanel key={activeDashboardId} dashboardId={activeDashboardId} /> : null}

        <Header total={data.summary?.totalCurrentMonth || 0} titleKey={owedToMe ? 'headerOwedToMe' : 'headerIOwe'} />

        <SpendingTrendChart timeline={data.timeline} />

        {activeDashboardId ? <AddExpense dashboardId={activeDashboardId} /> : null}

        <div className="lg:grid lg:grid-cols-2 lg:gap-8 space-y-6 lg:space-y-0">
          <div className="space-y-6">
            <section>
              <LocalizedHeading k="installmentExpenses" className="text-xl font-bold text-slate-800 dark:text-white mb-4">Installment Expenses</LocalizedHeading>
              <div>
                {data.installmentExpenses?.map((expense, idx) => (
                  <InstallmentCard key={expense.id || idx} expense={expense} timeline={data.timeline} />
                ))}
                {(!data.installmentExpenses || data.installmentExpenses.length === 0) && <LocalizedParagraph k="noInstallmentExpensesYet" className="text-slate-500 dark:text-slate-400">No installment expenses yet.</LocalizedParagraph>}
              </div>
            </section>

            <section>
              <LocalizedHeading k="oneTimeExpenses" className="text-xl font-bold text-slate-800 dark:text-white mb-4">One-Time Expenses</LocalizedHeading>
              <div>
                {data.oneTimeExpenses?.map((expense, idx) => (
                  <OneTimeExpense key={expense.id || idx} expense={expense} />
                ))}
                {(!data.oneTimeExpenses || data.oneTimeExpenses.length === 0) && <LocalizedParagraph k="noOneTimeExpensesYet" className="text-slate-500 dark:text-slate-400">No one-time expenses yet.</LocalizedParagraph>}
              </div>
            </section>
          </div>

          <section>
            <LocalizedHeading k="monthlyHistory" className="text-xl font-bold text-slate-800 dark:text-white mb-4">Monthly History</LocalizedHeading>
            <div>
              {data.timeline?.map((item, idx) => (
                <HistoryAccordion key={item.id || idx} historyItem={item} dashboardId={activeDashboardId} />
              ))}
              {(!data.timeline || data.timeline.length === 0) && <LocalizedParagraph k="noHistoryYet" className="text-slate-500 dark:text-slate-400">No history available yet.</LocalizedParagraph>}
            </div>
          </section>
        </div>
    </div>
  );
}