-- Contas antigas (sem CPF) podem ser obrigadas a preencher os dados pessoais no
-- proximo acesso: com dados_obrigatorios = true e sem CPF gravado, a sessao so
-- alcanca a tela de dados, o MFA e o logout (mesmo desenho do mfa_obrigatorio).
-- Quem liga e o administrador (npm run dados:exigir). Aditiva.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS dados_obrigatorios BOOLEAN NOT NULL DEFAULT false;
