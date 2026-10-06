// Gera o comprovante de transferencia em PDF.
// Identidade visual decidida pela equipe: pinguim Tux (mascote do Linux) +
// uma moeda, resto do layout padrao de recibo (sem exagero).
const PDFDocument = require('pdfkit');

function formatarReais(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Desenha um pinguim Tux bem simples em formas vetoriais (sem precisar de
// nenhum arquivo de imagem externo).
function desenharTux(doc, x, y) {
  // corpo (preto)
  doc.save();
  doc.ellipse(x, y, 22, 30).fill('#1a1a1a');
  // barriga (branca)
  doc.ellipse(x, y + 6, 13, 20).fill('#ffffff');
  // cabeca (preta)
  doc.circle(x, y - 26, 16).fill('#1a1a1a');
  // rosto (branco)
  doc.ellipse(x, y - 24, 10, 11).fill('#ffffff');
  // olhos
  doc.circle(x - 4, y - 27, 2.6).fill('#1a1a1a');
  doc.circle(x + 4, y - 27, 2.6).fill('#1a1a1a');
  // bico (laranja)
  doc
    .moveTo(x - 5, y - 18)
    .lineTo(x + 5, y - 18)
    .lineTo(x, y - 12)
    .closePath()
    .fill('#f4a300');
  // pes (laranja)
  doc.ellipse(x - 9, y + 28, 7, 4).fill('#f4a300');
  doc.ellipse(x + 9, y + 28, 7, 4).fill('#f4a300');
  doc.restore();
}

// Desenha uma moeda estilizada ao lado do Tux.
function desenharMoeda(doc, x, y) {
  doc.save();
  doc.circle(x, y, 18).fill('#f2c14e');
  doc.circle(x, y, 18).lineWidth(1.5).stroke('#b8860b');
  doc.circle(x, y, 13).lineWidth(1).stroke('#b8860b');
  doc
    .fontSize(16)
    .fillColor('#7a5c00')
    .text('T', x - 5, y - 8);
  doc.restore();
}

function gerarComprovantePDF({ transacao, origem, destino }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 40 });
    const partes = [];
    doc.on('data', (chunk) => partes.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    // Cabecalho com a marca (Tux + moeda)
    desenharTux(doc, 60, 60);
    desenharMoeda(doc, 105, 70);

    doc
      .fontSize(20)
      .fillColor('#0f5132')
      .text('Tux Coin', 140, 40);
    doc
      .fontSize(11)
      .fillColor('#444')
      .text('Comprovante de transferencia', 140, 66);

    doc.moveTo(40, 110).lineTo(doc.page.width - 40, 110).strokeColor('#ccc').stroke();

    // Corpo do comprovante - dados padrao de recibo
    const linhas = [
      ['Data', new Date(transacao.criado_em).toLocaleString('pt-BR')],
      ['De', `${origem.nome} (${origem.email})`],
      ['Para', `${destino.nome} (${destino.email})`],
      ['Valor', formatarReais(transacao.valor_centavos)],
      ['Saldo apos a transferencia', formatarReais(transacao.saldo_apos_centavos)],
      ['Identificador da transacao', `#${transacao.id}`],
    ];

    let cursorY = 135;
    const larguraValor = doc.page.width - 40 - 220;
    doc.fontSize(11);
    linhas.forEach(([rotulo, valor]) => {
      const alturaValor = doc.heightOfString(valor, { width: larguraValor });
      doc.fillColor('#666').text(rotulo, 40, cursorY, { width: 170 });
      doc.fillColor('#111').text(valor, 220, cursorY, { width: larguraValor });
      cursorY += Math.max(alturaValor, 14) + 14;
    });

    doc
      .fontSize(9)
      .fillColor('#999')
      .text(
        'Documento gerado automaticamente pelo Tux Coin. Guarde este comprovante como registro da sua transacao.',
        40,
        cursorY + 20,
        { width: doc.page.width - 80 }
      );

    doc.end();
  });
}

module.exports = { gerarComprovantePDF };
