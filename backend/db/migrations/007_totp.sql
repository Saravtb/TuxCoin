-- Segundo fator TOTP (roadmap 4.3, primeira parte). Migracao aditiva.
-- O segredo fica CIFRADO (AES-256-GCM, chave no Key Vault); o banco sozinho
-- nao basta para gerar codigos.
CREATE TABLE IF NOT EXISTS mfa_totp (
  cliente_id        INTEGER PRIMARY KEY REFERENCES clientes(id),
  segredo_cifrado   TEXT NOT NULL,
  -- So vale como segundo fator depois do primeiro codigo correto.
  ativo             BOOLEAN NOT NULL DEFAULT FALSE,
  -- Ultimo passo de 30 s aceito: o mesmo codigo nao vale duas vezes.
  ultimo_passo      BIGINT,
  -- Atraso progressivo depois de 5 erros seguidos (nao e bloqueio definitivo).
  tentativas_falhas SMALLINT NOT NULL DEFAULT 0,
  bloqueado_ate     TIMESTAMPTZ,
  criado_em         TIMESTAMPTZ NOT NULL DEFAULT now(),
  ativado_em        TIMESTAMPTZ
);

-- 10 codigos de uso unico. Guarda so o HMAC (com chave do cofre).
CREATE TABLE IF NOT EXISTS mfa_codigos_recuperacao (
  id          BIGSERIAL PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id),
  codigo_hash CHAR(64) NOT NULL,
  usado_em    TIMESTAMPTZ,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cliente_id, codigo_hash)
);

-- Passo entre a senha certa e o codigo: 5 minutos, 5 tentativas, uso unico.
CREATE TABLE IF NOT EXISTS mfa_desafios (
  id          BIGSERIAL PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id),
  token_hash  CHAR(64) NOT NULL UNIQUE,
  tentativas  SMALLINT NOT NULL DEFAULT 0,
  expira_em   TIMESTAMPTZ NOT NULL,
  usado_em    TIMESTAMPTZ,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mfa_desafios_expira ON mfa_desafios(expira_em);

-- Se o usuario restrito da aplicacao ja existe, ele recebe as permissoes junto
-- com as tabelas: assim nao ha janela entre "migrar" e "papeis" em que o login
-- falharia por falta de permissao. O npm run papeis repete o mesmo conjunto.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tuxcoin_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_totp, mfa_codigos_recuperacao, mfa_desafios TO tuxcoin_app;
    GRANT USAGE, SELECT ON SEQUENCE mfa_codigos_recuperacao_id_seq, mfa_desafios_id_seq TO tuxcoin_app;
  END IF;
END $$;
