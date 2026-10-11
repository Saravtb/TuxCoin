-- Motor de risco (roadmap 4.3): uma linha por avaliacao, com a decisao e os
-- motivos. Serve para auditar, para calibrar os pesos no modo observacao e
-- para a regra de viagem impossivel (compara com a ultima localizacao).
-- LGPD: so a faixa do IP e uma localizacao arredondada (cerca de 11 km).
-- Retencao de 90 dias (npm run risco:purgar). Migracao aditiva.
CREATE TABLE IF NOT EXISTS eventos_risco (
  id              BIGSERIAL PRIMARY KEY,
  cliente_id      INTEGER REFERENCES clientes(id),
  sessao_id       UUID,
  momento         VARCHAR(10) NOT NULL CHECK (momento IN ('login','acao')),
  acao            VARCHAR(40),
  pontos          INTEGER NOT NULL,
  decisao         VARCHAR(10) NOT NULL CHECK (decisao IN ('permitir','stepup','negar')),
  decisao_sombra  VARCHAR(10) NOT NULL CHECK (decisao_sombra IN ('permitir','stepup','negar')),
  modo            VARCHAR(12) NOT NULL CHECK (modo IN ('observacao','imposicao')),
  motivos         JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{sinal, peso}]
  valor_centavos  BIGINT,
  ip_faixa        VARCHAR(64),
  geo_pais        CHAR(2),
  geo_lat         REAL,
  geo_lon         REAL,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_eventos_risco_cliente ON eventos_risco(cliente_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_eventos_risco_data ON eventos_risco(criado_em);
