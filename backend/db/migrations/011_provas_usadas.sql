-- Prova de trabalho anti-robo no login (fase 2 da autenticacao adaptativa).
-- O desafio e sem estado (assinado por HMAC); o banco guarda so o sal das
-- provas ja usadas, para que cada solucao valha uma unica tentativa de login.
CREATE TABLE IF NOT EXISTS provas_usadas (
  sal        CHAR(32) PRIMARY KEY,
  expira_em  TIMESTAMPTZ NOT NULL,
  usada_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_provas_usadas_expira ON provas_usadas(expira_em);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tuxcoin_app') THEN
    GRANT SELECT, INSERT, DELETE ON provas_usadas TO tuxcoin_app;
  END IF;
END $$;
