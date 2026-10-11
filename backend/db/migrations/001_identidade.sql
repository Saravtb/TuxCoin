-- Fase 0 / Identidade (roadmap 4.2): dispositivos, sessoes, refresh tokens
-- rotativos e central de notificacoes. Migracao aditiva: nenhuma tabela
-- existente e alterada e nenhuma rota usa estas tabelas ainda.

CREATE TABLE IF NOT EXISTS dispositivos (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
  -- Hash SHA-256 do cookie HttpOnly do dispositivo (o valor em claro nunca
  -- e gravado). O cookie e a identidade; IP e navegador sao so sinais.
  cookie_hash      CHAR(64) NOT NULL UNIQUE,
  -- Hash dos atributos do navegador. Serve para checar consistencia, nunca
  -- como identidade (roadmap 4.3).
  fingerprint_hash CHAR(64),
  nome_exibicao    VARCHAR(80),
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
  revogado_em      TIMESTAMPTZ
);

-- Limite de 3 dispositivos ativos por conta: a contagem e feita na
-- transacao de login, com pg_advisory_xact_lock(cliente_id) para fechar a
-- corrida de dois logins simultaneos.
CREATE INDEX IF NOT EXISTS idx_dispositivos_ativos
  ON dispositivos(cliente_id) WHERE revogado_em IS NULL;

CREATE TABLE IF NOT EXISTS sessoes (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(), -- vira o jti
  cliente_id         INTEGER NOT NULL REFERENCES clientes(id),
  dispositivo_id     UUID NOT NULL REFERENCES dispositivos(id),
  criada_em          TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso_em      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Maximo absoluto da sessao (8 horas). O ocioso (30 min) e checado pelo
  -- ultimo_uso_em. Os dois usam a hora do banco.
  expira_absoluta_em TIMESTAMPTZ NOT NULL,
  ip_faixa           VARCHAR(64),   -- faixa /24, nunca o IP inteiro (LGPD)
  agente_hash        CHAR(64),
  encerrada_em       TIMESTAMPTZ,
  motivo_encerramento VARCHAR(40)   -- logout, troca_senha, reuso_refresh, ...
);

CREATE INDEX IF NOT EXISTS idx_sessoes_ativas
  ON sessoes(cliente_id) WHERE encerrada_em IS NULL;

-- Refresh tokens rotativos de uso unico. Cada renovacao marca o token
-- atual como usado e cria outro. Se um token ja usado aparecer de novo
-- (reuso), a sessao inteira e encerrada. So o hash fica no banco.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id            BIGSERIAL PRIMARY KEY,
  sessao_id     UUID NOT NULL REFERENCES sessoes(id),
  token_hash    CHAR(64) NOT NULL UNIQUE,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_em     TIMESTAMPTZ NOT NULL,
  usado_em      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_refresh_sessao ON refresh_tokens(sessao_id);

-- Central de notificacoes (roadmap 4.7). Mostra o motivo do evento, nunca
-- pontuacao de risco nem limites internos.
CREATE TABLE IF NOT EXISTS notificacoes (
  id          BIGSERIAL PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id),
  tipo        VARCHAR(40) NOT NULL,
  titulo      VARCHAR(120) NOT NULL,
  corpo       VARCHAR(400),
  criada_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  lida_em     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_notificacoes_cliente
  ON notificacoes(cliente_id, criada_em DESC);
