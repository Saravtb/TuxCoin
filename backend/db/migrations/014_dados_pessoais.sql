-- Dados pessoais de abertura de conta (roadmap 4.1). Tudo opcional no banco
-- porque as contas antigas nao tem; o cadastro novo exige todos. O CPF nunca
-- fica em claro: cifrado (cpf_cifrado), hash com chave so para unicidade
-- (cpf_hash) e os 2 ultimos digitos para mascarar (cpf_final). Aditiva.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cpf_cifrado   TEXT;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cpf_hash      CHAR(64);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cpf_final     CHAR(2);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS data_nascimento DATE;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS telefone      VARCHAR(11);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cep           CHAR(8);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS logradouro    VARCHAR(120);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS numero_endereco VARCHAR(10);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS complemento   VARCHAR(60);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS bairro        VARCHAR(80);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cidade        VARCHAR(80);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS uf            CHAR(2);

-- Um CPF por conta (contas encerradas limpam o hash e liberam o CPF).
CREATE UNIQUE INDEX IF NOT EXISTS idx_clientes_cpf_hash ON clientes(cpf_hash) WHERE cpf_hash IS NOT NULL;
