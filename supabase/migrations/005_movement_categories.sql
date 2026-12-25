-- "Movimentação" categories: loans you make, money paid back to you and pass-throughs
-- (e.g. a relative's pension that goes through your account). That money really moved,
-- so it still counts in the month's leftover, but it is NOT spending or income: it is left
-- out of the Entradas/Saídas cards, "Gastos por categoria", major/minor, budgets and the chart.
-- ADDITIVE ONLY: the Installments tab tables are not touched. Safe to re-run.

ALTER TABLE categories ADD COLUMN IF NOT EXISTS counts_in_totals BOOLEAN NOT NULL DEFAULT TRUE;

-- Categories named "Empréstimo" or "Repasses" start as movements (change it in Orçamentos > Categorias).
UPDATE categories SET counts_in_totals = FALSE WHERE lower(name) IN ('empréstimo', 'emprestimo', 'empréstimos', 'repasses', 'transferências', 'transferencias');
