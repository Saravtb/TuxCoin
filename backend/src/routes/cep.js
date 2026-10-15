const express = require('express');
const { limitarCep } = require('../rateLimit');
const { normalizarCep } = require('../dadosPessoais');
const { consultarCep } = require('../cep');

const router = express.Router();

// Publica (o cadastro usa antes de existir conta), com rate limit por IP.
// A resposta traz so logradouro, bairro, cidade e UF.
router.get('/:cep', limitarCep, async (req, res) => {
  const cep = normalizarCep(req.params.cep);
  if (!cep) return res.status(400).json({ erro: 'CEP inválido.', codigo: 'CEP_INVALIDO' });
  try {
    const endereco = await consultarCep(cep);
    if (!endereco) return res.status(404).json({ erro: 'CEP não encontrado.', codigo: 'CEP_NAO_ENCONTRADO' });
    res.set('Cache-Control', 'private, max-age=86400');
    return res.json(endereco);
  } catch {
    return res.status(503).json({
      erro: 'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.',
      codigo: 'CEP_INDISPONIVEL',
    });
  }
});

module.exports = router;
