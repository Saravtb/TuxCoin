-- MFA obrigatorio para contas novas (roadmap 4.3). Contas criadas pelo
-- cadastro nascem com mfa_obrigatorio = true: a sessao so alcanca as rotas do
-- proprio MFA ate o segundo fator ficar ativo. Contas antigas ficam como estao
-- (false). Migracao aditiva; a permissao da tabela clientes ja cobre a coluna.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS mfa_obrigatorio BOOLEAN NOT NULL DEFAULT false;
