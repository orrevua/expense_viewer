-- Tipo de cada painel da aba Parcelas: "Eu devo" (i_owe) ou "Me devem" (owed_to_me).
--
-- ADITIVA: cria só a tabela dashboard_roles. A tabela dashboards e o resto da aba Parcelas não
-- mudam. Painel sem linha aqui é "Eu devo", que é como o app sempre tratou todos os painéis,
-- então nada muda até você marcar um painel como "Me devem". Pode rodar de novo sem problema.

CREATE TABLE IF NOT EXISTS dashboard_roles (
  dashboard_id UUID PRIMARY KEY REFERENCES dashboards(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  direction TEXT NOT NULL DEFAULT 'i_owe' CHECK (direction IN ('i_owe', 'owed_to_me')),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE dashboard_roles DISABLE ROW LEVEL SECURITY;

-- faz o Supabase enxergar a tabela nova na hora
NOTIFY pgrst, 'reload schema';

-- Conferência: seus painéis e o tipo de cada um (sem linha = "Eu devo")
SELECT d.name AS painel, COALESCE(r.direction, 'i_owe') AS tipo
FROM dashboards d LEFT JOIN dashboard_roles r ON r.dashboard_id = d.id
ORDER BY d.created_at;
