-- Troca do aplicativo autenticador sem desligar o segundo fator.
-- O segredo novo fica AO LADO do atual (cifrado do mesmo jeito) ate a pessoa
-- provar que o aplicativo novo gera codigos certos. So entao ele substitui o
-- atual, na mesma transacao. Enquanto isso, o login continua valendo so com o
-- segredo atual. Migracao aditiva; as permissoes da tabela ja cobrem as colunas.
ALTER TABLE mfa_totp ADD COLUMN IF NOT EXISTS segredo_novo_cifrado TEXT;
ALTER TABLE mfa_totp ADD COLUMN IF NOT EXISTS novo_criado_em TIMESTAMPTZ;
