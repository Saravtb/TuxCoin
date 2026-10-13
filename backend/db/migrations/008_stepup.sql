-- Step-up (roadmap 4.3, segunda parte). Migracao aditiva.
-- Token de uso unico, preso a sessao e a acao, que vale por 5 minutos e so e
-- emitido depois de um segundo fator correto. O banco guarda so o hash.
CREATE TABLE IF NOT EXISTS mfa_stepup (
  id          BIGSERIAL PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id),
  sessao_id   UUID NOT NULL REFERENCES sessoes(id),
  acao        TEXT NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expira_em   TIMESTAMPTZ NOT NULL,
  usado_em    TIMESTAMPTZ,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mfa_stepup_expira ON mfa_stepup(expira_em);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tuxcoin_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_stepup TO tuxcoin_app;
    GRANT USAGE, SELECT ON SEQUENCE mfa_stepup_id_seq TO tuxcoin_app;
  END IF;
END $$;
