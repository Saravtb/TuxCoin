-- Fase 0 / Dinheiro (roadmap 4.4): contas, operacoes e lancamentos para a
-- funcao unica moverSaldo. Migracao aditiva: clientes.saldo_centavos e
-- transacoes continuam sendo a fonte ate a troca (cutover) para moverSaldo.
-- A copia dos saldos atuais para as contas fica para a migracao do cutover,
-- feita junto com a troca das rotas, para os saldos nao divergirem.

CREATE TABLE IF NOT EXISTS contas (
  id              BIGSERIAL PRIMARY KEY,
  cliente_id      INTEGER REFERENCES clientes(id), -- NULL nas contas do sistema
  tipo            VARCHAR(20) NOT NULL
                  CHECK (tipo IN ('corrente','investimento','cofrinho','sistema')),
  nome            VARCHAR(80) NOT NULL,
  saldo_centavos  BIGINT NOT NULL DEFAULT 0,
  criada_em       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Contas de clientes nunca ficam negativas. A tesouraria (tipo sistema)
  -- pode ficar, e isso gera alerta.
  CONSTRAINT saldo_nao_negativo CHECK (tipo = 'sistema' OR saldo_centavos >= 0),
  CONSTRAINT dono_coerente CHECK ((tipo = 'sistema') = (cliente_id IS NULL))
);

-- Cada cliente tem uma unica conta corrente.
CREATE UNIQUE INDEX IF NOT EXISTS uq_conta_corrente
  ON contas(cliente_id) WHERE tipo = 'corrente';
CREATE INDEX IF NOT EXISTS idx_contas_cliente ON contas(cliente_id);

CREATE TABLE IF NOT EXISTS operacoes (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id           INTEGER REFERENCES clientes(id),
  tipo                 VARCHAR(30) NOT NULL, -- transferencia, pagamento_qr, aplicacao, resgate, estorno ...
  estado               VARCHAR(20) NOT NULL DEFAULT 'pendente'
                       CHECK (estado IN ('pendente','concluida','falhou','estornada','expirada')),
  -- Idempotencia: a mesma chave do mesmo cliente devolve o mesmo resultado.
  -- hash_requisicao detecta a mesma chave usada com dados diferentes.
  chave_idempotencia   VARCHAR(80),
  hash_requisicao      CHAR(64),
  resposta             JSONB,
  operacao_original_id UUID REFERENCES operacoes(id), -- preenchido nos estornos
  criada_em            TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizada_em        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_operacao_idempotencia
  ON operacoes(cliente_id, chave_idempotencia) WHERE chave_idempotencia IS NOT NULL;

-- Livro-razao: so insercao. Correcao e feita com lancamento contrario.
CREATE TABLE IF NOT EXISTS lancamentos (
  id                  BIGSERIAL PRIMARY KEY,
  operacao_id         UUID NOT NULL REFERENCES operacoes(id),
  conta_id            BIGINT NOT NULL REFERENCES contas(id),
  sentido             CHAR(1) NOT NULL CHECK (sentido IN ('D','C')),
  valor_centavos      BIGINT NOT NULL CHECK (valor_centavos > 0),
  saldo_apos_centavos BIGINT NOT NULL,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lancamentos_conta ON lancamentos(conta_id, id);
CREATE INDEX IF NOT EXISTS idx_lancamentos_operacao ON lancamentos(operacao_id);

-- Segunda barreira alem dos privilegios: mesmo quem tem UPDATE/DELETE na
-- tabela nao altera um lancamento sem antes desligar o gatilho (o que exige
-- ser dono da tabela e deixa rastro no log do banco).
CREATE OR REPLACE FUNCTION lancamentos_somente_insercao() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'lancamentos e somente insercao (use um lancamento contrario)';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lancamentos_imutaveis ON lancamentos;
CREATE TRIGGER trg_lancamentos_imutaveis
  BEFORE UPDATE OR DELETE ON lancamentos
  FOR EACH ROW EXECUTE FUNCTION lancamentos_somente_insercao();

-- Conta da tesouraria do sistema (paga rendimentos e recebe o saldo inicial).
INSERT INTO contas (cliente_id, tipo, nome)
SELECT NULL, 'sistema', 'Tesouraria'
WHERE NOT EXISTS (SELECT 1 FROM contas WHERE tipo = 'sistema' AND nome = 'Tesouraria');
