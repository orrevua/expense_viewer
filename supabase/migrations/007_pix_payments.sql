-- Cria a tabela pix_payments, que o app já usa mas que nunca tinha sido criada no banco.
--
-- Sem ela, o botão "Registrar pagamento" da aba Parcelas não conseguia salvar, e a página de
-- cobrança não carrega (ela grava aqui os pagamentos que você aprovar).
--
-- ADITIVA: só cria esta tabela, se ainda não existir. Nada da aba Parcelas (dashboards,
-- installment_expenses, one_time_expenses, monthly_history) é alterado. Como a tabela começa
-- vazia, nenhum total muda. Pode rodar de novo sem problema.

CREATE TABLE IF NOT EXISTS pix_payments (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  dashboard_id UUID REFERENCES dashboards(id) ON DELETE CASCADE,
  month TEXT NOT NULL,          -- como na aba Parcelas, ex.: "Nov/2026"
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  note TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pix_payments_dashboard_month_idx ON pix_payments(dashboard_id, month);

-- Mesma regra das outras tabelas: o app confere no servidor que cada linha é sua.
ALTER TABLE pix_payments DISABLE ROW LEVEL SECURITY;

-- faz o Supabase enxergar a tabela nova na hora
NOTIFY pgrst, 'reload schema';

-- Conferência: deve aparecer pix_payments com 0 linhas
SELECT 'pix_payments' AS tabela, count(*) AS linhas FROM pix_payments;
