-- Uma operacao so pode ser estornada uma vez: o banco garante, mesmo que
-- dois estornos cheguem ao mesmo tempo.
CREATE UNIQUE INDEX IF NOT EXISTS uq_estorno_por_operacao
  ON operacoes(operacao_original_id) WHERE tipo = 'estorno';
