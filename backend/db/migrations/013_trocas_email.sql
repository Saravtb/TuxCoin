-- Troca de e-mail dentro do app (Configuracoes). Um pedido ativo por cliente: o
-- novo endereco so vale depois que o dono prova que le a caixa dele. O banco
-- guarda so o HMAC do codigo de 6 digitos, nunca o codigo.
CREATE TABLE IF NOT EXISTS trocas_email (
  cliente_id        INTEGER PRIMARY KEY REFERENCES clientes(id),
  novo_email        VARCHAR(160) NOT NULL,
  codigo_hash       CHAR(64) NOT NULL,
  expira_em         TIMESTAMPTZ NOT NULL,
  tentativas        INTEGER NOT NULL DEFAULT 0,
  envios            INTEGER NOT NULL DEFAULT 1,
  janela_envios_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_envio_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  criado_em         TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tuxcoin_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON trocas_email TO tuxcoin_app;
  END IF;
END $$;
