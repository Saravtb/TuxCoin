-- Troca de dispositivo com segundo fator (roadmap 4.3, sessoes-dispositivos).
-- Com o limite de dispositivos cheio, quem acabou de provar senha E segundo
-- fator recebe um token de uso unico (5 minutos) para escolher qual dispositivo
-- encerrar e entrar neste. O banco guarda so o hash.
CREATE TABLE IF NOT EXISTS troca_dispositivo (
  id          BIGSERIAL PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id),
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expira_em   TIMESTAMPTZ NOT NULL,
  usado_em    TIMESTAMPTZ,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_troca_dispositivo_expira ON troca_dispositivo(expira_em);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tuxcoin_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON troca_dispositivo TO tuxcoin_app;
    GRANT USAGE, SELECT ON SEQUENCE troca_dispositivo_id_seq TO tuxcoin_app;
  END IF;
END $$;
