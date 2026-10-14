// Encerra uma conta criada pelo cadastro (uso: contas de teste):
//   npm run conta:remover -- <email>              (so mostra o que seria apagado)
//   npm run conta:remover -- <email> --confirmar  (apaga)
// Recusa contas do seed (sem aceite de termos) e contas com movimentacao no
// livro-razao, que e imutavel. A tabela logs_auditoria e append-only no banco
// (UPDATE e DELETE bloqueados), entao o cliente nao pode ser apagado: a linha
// fica ANONIMIZADA (nome e e-mail trocados, senha inutilizada) e o resto dos
// dados dele e apagado. Um registro "conta_removida" fica gravado. Rodar com o
// administrador.
require('dotenv').config();
const { Client } = require('pg');
const { configCliente } = require('./migrar');
const { normalizarEmail } = require('../src/email');

async function remover(c, email, confirmar) {
  const { rows: [cli] } = await c.query(
    'SELECT id, email, aceite_termos_em FROM clientes WHERE email = $1', [email]);
  if (!cli) throw new Error('Cliente nao encontrado.');
  if (!cli.aceite_termos_em) {
    throw new Error('Recusado: conta sem aceite de termos (conta do seed ou antiga). Esta ferramenta so remove contas criadas pelo cadastro.');
  }
  const { rows: contas } = await c.query('SELECT id FROM contas WHERE cliente_id = $1', [cli.id]);
  const ids = contas.map((x) => x.id);
  const { rows: [mov] } = await c.query(
    'SELECT count(*)::int AS n FROM lancamentos WHERE conta_id = ANY($1::bigint[])', [ids]);
  const { rows: [ops] } = await c.query('SELECT count(*)::int AS n FROM operacoes WHERE cliente_id = $1', [cli.id]);
  if (mov.n > 0 || ops.n > 0) {
    throw new Error(`Recusado: a conta tem movimentacao (${mov.n} lancamentos, ${ops.n} operacoes). O livro-razao e imutavel.`);
  }
  const contagem = {};
  const tabelas = [
    ['refresh_tokens', 'sessao_id IN (SELECT id FROM sessoes WHERE cliente_id = $1)'],
    ['troca_dispositivo', 'cliente_id = $1'],
    ['redefinicoes_senha', 'cliente_id = $1'],
    ['trocas_email', 'cliente_id = $1'],
    ['chaves_pix', 'cliente_id = $1'],
    ['mfa_stepup', 'cliente_id = $1'],
    ['sessoes', 'cliente_id = $1'],
    ['dispositivos', 'cliente_id = $1'],
    ['notificacoes', 'cliente_id = $1'],
    ['mfa_codigos_recuperacao', 'cliente_id = $1'],
    ['mfa_desafios', 'cliente_id = $1'],
    ['mfa_totp', 'cliente_id = $1'],
    ['eventos_risco', 'cliente_id = $1'],
    ['contas', 'cliente_id = $1'],
  ];
  await c.query('BEGIN');
  try {
    for (const [t, onde] of tabelas) {
      const r = await c.query(`DELETE FROM ${t} WHERE ${onde}`, [cli.id]);
      contagem[t] = r.rowCount;
    }
    // Anonimiza em vez de apagar: a auditoria continua apontando para a linha.
    // Hash que nenhuma senha gera, para a conta nao ser mais acessivel.
    await c.query(
      `UPDATE clientes SET nome = 'Conta removida', email = $2, senha_hash = '!removida', avatar_url = NULL,
              mfa_obrigatorio = false, dados_obrigatorios = false,
              cpf_cifrado = NULL, cpf_hash = NULL, cpf_final = NULL, data_nascimento = NULL, telefone = NULL,
              cep = NULL, logradouro = NULL, numero_endereco = NULL, complemento = NULL, bairro = NULL,
              cidade = NULL, uf = NULL
        WHERE id = $1`,
      [cli.id, `removida-${cli.id}@removida.invalid`]);
    contagem.clientes_anonimizados = 1;
    const [local, dominio] = email.split('@');
    await c.query(
      `INSERT INTO logs_auditoria (cliente_id, acao, detalhes) VALUES ($1, 'conta_removida', $2)`,
      [cli.id, JSON.stringify({ email: `${local.slice(0, 1)}***@${dominio}` })]);
    if (!confirmar) { await c.query('ROLLBACK'); return { aplicado: false, contagem }; }
    await c.query('COMMIT');
    return { aplicado: true, contagem };
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

module.exports = { remover };

if (require.main === module) {
  const args = process.argv.slice(2);
  const email = normalizarEmail(args.find((a) => !a.startsWith('--')));
  if (!email) { console.error('Uso: npm run conta:remover -- <email> [--confirmar]'); process.exit(1); }
  (async () => {
    const c = new Client(configCliente());
    await c.connect();
    try {
      const r = await remover(c, email, args.includes('--confirmar'));
      console.log(r.aplicado ? 'Conta encerrada (cliente anonimizado).' : 'Simulacao (nada foi apagado). Use --confirmar para apagar.');
      console.log(r.contagem);
    } finally {
      await c.end();
    }
  })().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
