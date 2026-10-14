-- Esqueci minha senha (roadmap item 15). Um pedido ativo por cliente; o banco
-- guarda so o HMAC do codigo de 6 digitos (enviado por e-mail), nunca o codigo.
CREATE TABLE IF NOT EXISTS redefinicoes_senha (
  cliente_id        INTEGER PRIMARY KEY REFERENCES clientes(id),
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON redefinicoes_senha TO tuxcoin_app;
  END IF;
END $$;
