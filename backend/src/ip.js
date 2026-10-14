// No App Service o X-Forwarded-For chega como "ip:porta" (e IPv6 como
// "[ip]:porta"), entao req.ip vem com a porta, que muda a cada conexao. Com
// ela, a consulta de geolocalizacao falha e a comparacao de IP nas falhas de
// login nunca casa. Normalizamos uma vez, no inicio da cadeia.
const net = require('net');

function limparIp(bruto) {
  if (typeof bruto !== 'string') return bruto;
  let v = bruto.trim();
  const colchetes = v.match(/^\[([0-9a-fA-F:.]+)\](?::\d+)?$/);
  if (colchetes) v = colchetes[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(v)) v = v.slice(0, v.lastIndexOf(':'));
  v = v.replace(/^::ffff:/i, '');
  return net.isIP(v) ? v : bruto;
}

// Middleware: troca req.ip pelo valor limpo. req.ip e um getter do Express,
// por isso a definicao explicita na propria requisicao.
function normalizarIp(req, res, next) {
  Object.defineProperty(req, 'ip', { value: limparIp(req.ip), configurable: true, enumerable: true, writable: true });
  next();
}

module.exports = { limparIp, normalizarIp };
