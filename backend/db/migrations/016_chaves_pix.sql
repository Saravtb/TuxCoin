-- Chaves Pix (roadmap: Pix com chave propria). A pessoa escolhe quais chaves
-- cadastrar: cpf, email, telefone ou aleatoria (uma de cada tipo, no maximo).
-- A transferencia acha o destinatario SO por chave, nunca por e-mail solto.
-- O banco guarda o HMAC da chave (valor_hash, com chave secreta), entao um
-- banco vazado nao entrega CPF nem celular para testar palpites. Para a chave
-- aleatoria o valor tambem fica em claro (valor_aleatoria), para o dono copiar.
CREATE TABLE IF NOT EXISTS chaves_pix (
  id               BIGSERIAL PRIMARY KEY,
  cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
  tipo             VARCHAR(10) NOT NULL CHECK (tipo IN ('cpf', 'email', 'telefone', 'aleatoria')),
  valor_hash       CHAR(64) NOT NULL,
  valor_aleatoria  VARCHAR(36),
  criada_em        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chaves_pix_valor_unico UNIQUE (valor_hash),
  CONSTRAINT chaves_pix_um_por_tipo UNIQUE (cliente_id, tipo)
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tuxcoin_app') THEN
    GRANT SELECT, INSERT, DELETE ON chaves_pix TO tuxcoin_app;
    GRANT USAGE, SELECT ON SEQUENCE chaves_pix_id_seq TO tuxcoin_app;
  END IF;
END $$;
