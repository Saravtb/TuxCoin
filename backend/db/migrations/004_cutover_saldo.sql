-- Cutover do saldo para o livro-razao (roadmap 4.4).
--
-- A partir daqui o saldo de verdade esta em contas/lancamentos e as rotas
-- passam por moverSaldo. clientes.saldo_centavos vira um ESPELHO somente
-- para leitura (mantido por gatilho) ate a coluna poder ser removida.
--
-- ORDEM NA PRODUCAO: rodar esta migracao e publicar o codigo novo no mesmo
-- intervalo, sem transferencias no meio. Transferencias feitas pelo codigo
-- ANTIGO depois desta migracao nao chegam ao livro-razao (ver
-- docs/planejamento/cutover-saldo.md).

-- Liga cada linha do extrato a operacao do livro-razao que a originou.
ALTER TABLE transacoes ADD COLUMN IF NOT EXISTS operacao_id UUID REFERENCES operacoes(id);
CREATE INDEX IF NOT EXISTS idx_transacoes_operacao ON transacoes(operacao_id);

-- 1) uma conta corrente para cada cliente que ainda nao tem
INSERT INTO contas (cliente_id, tipo, nome)
SELECT c.id, 'corrente', 'Conta corrente'
  FROM clientes c
 WHERE NOT EXISTS (SELECT 1 FROM contas k WHERE k.cliente_id = c.id AND k.tipo = 'corrente');

-- 2) saldo atual vira operacao 'saldo_inicial' (tesouraria -> conta), para
--    o livro-razao fechar com o saldo desde o primeiro dia. Cada cliente so
--    recebe uma vez (a conta nova esta com saldo 0 e sem lancamentos).
DO $$
DECLARE
  tes BIGINT;
  r RECORD;
  op UUID;
BEGIN
  SELECT id INTO tes FROM contas WHERE tipo = 'sistema' AND nome = 'Tesouraria';
  IF tes IS NULL THEN RAISE EXCEPTION 'conta Tesouraria nao existe (migracao 002)'; END IF;
  FOR r IN
    SELECT k.id AS conta_id, c.saldo_centavos AS saldo
      FROM clientes c JOIN contas k ON k.cliente_id = c.id AND k.tipo = 'corrente'
     WHERE c.saldo_centavos > 0
       AND NOT EXISTS (SELECT 1 FROM lancamentos l WHERE l.conta_id = k.id)
  LOOP
    INSERT INTO operacoes (tipo, estado, resposta)
      VALUES ('saldo_inicial', 'concluida', jsonb_build_object('origem', 'cutover'))
      RETURNING id INTO op;
    UPDATE contas SET saldo_centavos = saldo_centavos - r.saldo WHERE id = tes;
    UPDATE contas SET saldo_centavos = r.saldo WHERE id = r.conta_id;
    INSERT INTO lancamentos (operacao_id, conta_id, sentido, valor_centavos, saldo_apos_centavos)
      VALUES (op, tes, 'D', r.saldo, (SELECT saldo_centavos FROM contas WHERE id = tes)),
             (op, r.conta_id, 'C', r.saldo, r.saldo);
  END LOOP;
END $$;

-- 3) espelho: toda mudanca de saldo da conta corrente reflete em
--    clientes.saldo_centavos. Somente leitura para a aplicacao.
CREATE OR REPLACE FUNCTION espelhar_saldo_cliente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.tipo = 'corrente' AND NEW.saldo_centavos IS DISTINCT FROM OLD.saldo_centavos THEN
    UPDATE clientes SET saldo_centavos = NEW.saldo_centavos WHERE id = NEW.cliente_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_espelhar_saldo ON contas;
CREATE TRIGGER trg_espelhar_saldo AFTER UPDATE OF saldo_centavos ON contas
  FOR EACH ROW EXECUTE FUNCTION espelhar_saldo_cliente();

-- Conta nova de cliente com saldo inicial nunca fica sem espelho: o saldo
-- da conta nasce em 0 e muda so por moverSaldo.
