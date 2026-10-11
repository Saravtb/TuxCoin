-- Cadastro (roadmap 4.1, parte basica). O e-mail e verificado ANTES de pedir
-- nome e senha, e a conta so nasce na verificacao: nao existe cliente "meio
-- criado" nem e-mail reservado por quem nao e o dono dele. Migracao aditiva.
CREATE TABLE IF NOT EXISTS cadastros_pendentes (
  id                BIGSERIAL PRIMARY KEY,
  email             VARCHAR(160) NOT NULL UNIQUE,
  -- HMAC do codigo de 6 digitos (chave derivada do JWT_SECRET): so o banco
  -- vazado nao basta para descobrir o codigo.
  codigo_hash       CHAR(64) NOT NULL,
  tentativas        SMALLINT NOT NULL DEFAULT 0,
  -- Limite de envios por e-mail: no maximo 3 por hora, e 30 s entre eles.
  envios            SMALLINT NOT NULL DEFAULT 1,
  janela_envios_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_envio_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_em         TIMESTAMPTZ NOT NULL,
  criado_em         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cadastros_pendentes_expira ON cadastros_pendentes(expira_em);

-- Quando a pessoa aceitou os termos (exercicio de LGPD).
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS aceite_termos_em TIMESTAMPTZ;
