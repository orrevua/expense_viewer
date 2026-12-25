-- Página de cobrança por PIX: quem te deve escolhe o que pagar, paga na sua chave e você aprova.
--
-- ADITIVA: só cria tabelas novas. As tabelas da aba Parcelas (dashboards, installment_expenses,
-- one_time_expenses, monthly_history, pix_payments) NÃO são alteradas. O único efeito nelas é que,
-- quando você aprova um pagamento, entra uma linha nova em pix_payments (como o botão
-- "Registrar pagamento" já faz), com a nota "cobranca:<id>". Pode rodar de novo sem problema.

-- Link privado da pessoa de cada painel (/pagar/<token>). O banco guarda só o hash do token.
CREATE TABLE IF NOT EXISTS payer_links (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dashboard_id UUID NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  payer_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  pin_hash TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
  pin_locked_until TIMESTAMPTZ,
  last_access_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS payer_links_dashboard_idx ON payer_links(dashboard_id);

-- Cada cobrança e o seu andamento: generated (gerada) -> awaiting (paguei, aguardando) ->
-- approved (aprovada) | rejected (recusada); generated -> expired (24h) | cancelled.
CREATE TABLE IF NOT EXISTS pix_charges (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dashboard_id UUID NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  payer_link_id UUID REFERENCES payer_links(id) ON DELETE SET NULL,
  total NUMERIC(12,2) NOT NULL CHECK (total > 0),
  is_partial BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'generated'
    CHECK (status IN ('generated', 'awaiting', 'approved', 'rejected', 'expired', 'cancelled')),
  pix_code TEXT NOT NULL,
  reject_reason TEXT,
  txid TEXT, -- para o futuro: cobrança por um provedor com API PIX
  expires_at TIMESTAMPTZ NOT NULL,
  paid_marked_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pix_charges_dashboard_idx ON pix_charges(dashboard_id, status);
CREATE INDEX IF NOT EXISTS pix_charges_link_idx ON pix_charges(payer_link_id, created_at);

-- O que entrou em cada cobrança, item por item (inclusive a parte paga de um item).
CREATE TABLE IF NOT EXISTS pix_charge_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  charge_id UUID NOT NULL REFERENCES pix_charges(id) ON DELETE CASCADE,
  month TEXT NOT NULL,          -- como na aba Parcelas, ex.: "Nov/2026"
  item_key TEXT NOT NULL,       -- identifica o item dentro do mês
  item_name TEXT NOT NULL,
  item_amount NUMERIC(12,2) NOT NULL, -- valor do item no mês
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0) -- quanto desta cobrança vai para o item
);
CREATE INDEX IF NOT EXISTS pix_charge_items_charge_idx ON pix_charge_items(charge_id);

-- Comprovante opcional do "Paguei" (imagem ou PDF), lido só pelo dono.
CREATE TABLE IF NOT EXISTS pix_charge_receipts (
  charge_id UUID PRIMARY KEY REFERENCES pix_charges(id) ON DELETE CASCADE,
  file_name TEXT,
  mime TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Aparelhos que recebem a notificação de "Paguei" (Web Push).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

-- Mesma regra das outras tabelas novas: o app confere no servidor que cada linha é sua.
ALTER TABLE payer_links         DISABLE ROW LEVEL SECURITY;
ALTER TABLE pix_charges         DISABLE ROW LEVEL SECURITY;
ALTER TABLE pix_charge_items    DISABLE ROW LEVEL SECURITY;
ALTER TABLE pix_charge_receipts DISABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions  DISABLE ROW LEVEL SECURITY;

-- Conferência: as cinco tabelas novas existem
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('payer_links', 'pix_charges', 'pix_charge_items', 'pix_charge_receipts', 'push_subscriptions')
ORDER BY 1;
