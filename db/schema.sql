-- TuxCoin - esquema de dados (v2: banco simples, sem catalogo de produtos)
--
-- Blob Storage guarda so o caminho/URL do arquivo (avatar, comprovante,
-- log), nunca o binario em si dentro do Postgres.

CREATE TABLE IF NOT EXISTS clientes (
  id            SERIAL PRIMARY KEY,
  nome          VARCHAR(120) NOT NULL,
  email         VARCHAR(160) UNIQUE NOT NULL,
  senha_hash    VARCHAR(200) NOT NULL,
  saldo_centavos BIGINT NOT NULL DEFAULT 0,
  avatar_url    VARCHAR(400), -- caminho no container "avatars" (privado, via SAS)
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transacoes (
  id             SERIAL PRIMARY KEY,
  cliente_id     INTEGER NOT NULL REFERENCES clientes(id),
  cliente_destino_id INTEGER REFERENCES clientes(id), -- usado so em transferencias
  tipo           VARCHAR(30) NOT NULL, -- deposito, transferencia_enviada, transferencia_recebida
  valor_centavos BIGINT NOT NULL,
  saldo_apos_centavos BIGINT NOT NULL,
  descricao      VARCHAR(200),
  comprovante_url VARCHAR(400), -- caminho no container "comprovantes" (so para transferencias)
  criado_em      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transacoes_cliente ON transacoes(cliente_id);

-- Auditoria: toda acao relevante do cliente gera uma linha aqui (login,
-- transferencia, troca de avatar, etc.). Espelhado tambem como arquivo de
-- texto no container "logs-auditoria" do Blob Storage (ver src/auditoria.js).
CREATE TABLE IF NOT EXISTS logs_auditoria (
  id          SERIAL PRIMARY KEY,
  cliente_id  INTEGER REFERENCES clientes(id),
  acao        VARCHAR(60) NOT NULL, -- login, login_falhou, transferencia, avatar_atualizado, ...
  detalhes    JSONB,
  ip          VARCHAR(64),
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_logs_cliente ON logs_auditoria(cliente_id);
CREATE INDEX IF NOT EXISTS idx_logs_acao ON logs_auditoria(acao);
