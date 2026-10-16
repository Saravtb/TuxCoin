// Gera o comprovante de transferencia em PDF.
// Visual: fundo off-white, detalhes dourados, selo de pagamento concluido,
// card com o valor e linhas com icones. A logo (pinguim + TUX COIN) vem de img/logo.
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const LARGURA = 420;
const ALTURA = 630;
const MARGEM = 30;

const COR_FUNDO = '#FAFAF8';
const COR_OURO = '#C8961A';
const COR_TEXTO = '#111111';
const COR_RUIM = '#6B7080'; // rotulos cinza
const COR_VERDE = '#0B7A43';
const COR_VERDE_CLARO = '#DDF0E6';
const COR_CARD = '#F1F0EE';
const COR_LINHA = '#E3E1DC';

function formatarReais(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Data e hora no horario de Brasilia. Sem o fuso fixo, sai no fuso do
// servidor: o App Service roda em UTC, e uma transferencia feita as 21:57
// aparecia no comprovante como 00:57 do dia seguinte.
function dataHoraBrasilia(data) {
  return new Date(data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

// Procura img/logo.(png|jpg|jpeg) na raiz do projeto (a extensao pode variar).
function acharLogo() {
  const pasta = path.join(__dirname, '..', 'img');
  for (const ext of ['png', 'jpg', 'jpeg']) {
    const caminho = path.join(pasta, `logo.${ext}`);
    if (fs.existsSync(caminho)) return caminho;
  }
  return null;
}

// ---------- icones vetoriais (dourados) ----------
function iconeCalendario(doc, cx, cy) {
  doc.save().lineWidth(1.3).strokeColor(COR_OURO);
  doc.roundedRect(cx - 10, cy - 8, 20, 18, 2.5).stroke();
  doc.moveTo(cx - 10, cy - 2).lineTo(cx + 10, cy - 2).stroke();
  doc.moveTo(cx - 5, cy - 11).lineTo(cx - 5, cy - 6).stroke();
  doc.moveTo(cx + 5, cy - 11).lineTo(cx + 5, cy - 6).stroke();
  doc.restore();
}

function iconePessoa(doc, cx, cy) {
  doc.save().lineWidth(1.3).strokeColor(COR_OURO);
  doc.circle(cx, cy - 5, 5).stroke();
  doc
    .moveTo(cx - 10, cy + 10)
    .bezierCurveTo(cx - 10, cy, cx + 10, cy, cx + 10, cy + 10)
    .closePath()
    .stroke();
  doc.restore();
}

function iconeMoedas(doc, cx, cy) {
  doc.save().lineWidth(1.3).strokeColor(COR_OURO);
  doc.ellipse(cx, cy - 8, 9, 3.5).stroke();
  doc.moveTo(cx - 9, cy - 8).lineTo(cx - 9, cy + 8).stroke();
  doc.moveTo(cx + 9, cy - 8).lineTo(cx + 9, cy + 8).stroke();
  doc
    .moveTo(cx - 9, cy - 1)
    .bezierCurveTo(cx - 9, cy + 3.7, cx + 9, cy + 3.7, cx + 9, cy - 1)
    .stroke();
  doc
    .moveTo(cx - 9, cy + 8)
    .bezierCurveTo(cx - 9, cy + 12.7, cx + 9, cy + 12.7, cx + 9, cy + 8)
    .stroke();
  doc.restore();
}

function iconeHashtag(doc, cx, cy) {
  doc.save().lineWidth(1.3).strokeColor(COR_OURO).lineCap('round');
  doc
    .moveTo(cx - 3, cy - 10).lineTo(cx - 6, cy + 10)
    .moveTo(cx + 6, cy - 10).lineTo(cx + 3, cy + 10)
    .moveTo(cx - 10, cy - 3).lineTo(cx + 10, cy - 3)
    .moveTo(cx - 11, cy + 4).lineTo(cx + 9, cy + 4)
    .stroke();
  doc.restore();
}

function iconeEscudo(doc, cx, y0) {
  doc.save().lineWidth(1.4).strokeColor(COR_OURO).lineJoin('round').lineCap('round');
  doc
    .moveTo(cx, y0)
    .bezierCurveTo(cx + 4, y0 + 3, cx + 8, y0 + 4, cx + 11, y0 + 4)
    .lineTo(cx + 11, y0 + 13)
    .bezierCurveTo(cx + 11, y0 + 20, cx + 5, y0 + 23, cx, y0 + 25)
    .bezierCurveTo(cx - 5, y0 + 23, cx - 11, y0 + 20, cx - 11, y0 + 13)
    .lineTo(cx - 11, y0 + 4)
    .bezierCurveTo(cx - 8, y0 + 4, cx - 4, y0 + 3, cx, y0)
    .closePath()
    .stroke();
  doc
    .moveTo(cx - 5, y0 + 13)
    .lineTo(cx - 1.5, y0 + 16.5)
    .lineTo(cx + 5, y0 + 9)
    .stroke();
  doc.restore();
}

// ---------- blocos do layout ----------
function desenharCabecalho(doc) {
  const logo = acharLogo();
  if (logo) {
    doc.image(logo, MARGEM, 26, { fit: [205, 75] });
  } else {
    // fallback caso a logo nao seja encontrada
    doc.font('Helvetica-Bold').fontSize(30).fillColor(COR_TEXTO).text('TUX ', MARGEM, 50, { continued: true });
    doc.fillColor(COR_OURO).text('COIN');
  }

  doc
    .font('Helvetica-Bold')
    .fontSize(20)
    .fillColor(COR_TEXTO)
    .text('Comprovante de transferência', MARGEM, 116, { width: LARGURA - MARGEM * 2, lineBreak: false });
}

function desenharSelo(doc) {
  const x = MARGEM;
  const y = 146;
  doc.roundedRect(x, y, 146, 23, 11.5).fill(COR_VERDE_CLARO);
  doc.circle(x + 15, y + 11.5, 8).fill(COR_VERDE);
  doc
    .save()
    .lineWidth(1.6)
    .lineCap('round')
    .lineJoin('round')
    .strokeColor('#FFFFFF')
    .moveTo(x + 11.5, y + 11.5)
    .lineTo(x + 14, y + 14)
    .lineTo(x + 19, y + 8.5)
    .stroke()
    .restore();
  doc
    .font('Helvetica')
    .fontSize(10.5)
    .fillColor(COR_VERDE)
    .text('Pagamento concluído', x + 28, y + 6, { lineBreak: false });
}

function desenharCardValor(doc, valor) {
  const y = 183;
  const largura = LARGURA - MARGEM * 2;
  doc.roundedRect(MARGEM, y, largura, 75, 8).fill(COR_CARD);

  // moeda dourada com cifrao
  doc.save().lineWidth(1.6).strokeColor(COR_OURO).circle(61, y + 37, 16).stroke().restore();
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor(COR_OURO)
    .text('$', 45, y + 29, { width: 32, align: 'center', lineBreak: false });

  doc
    .font('Helvetica')
    .fontSize(9.5)
    .fillColor(COR_RUIM)
    .text('Valor da transferência', 93, y + 17, { lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(26)
    .fillColor(COR_TEXTO)
    .text(valor, 93, y + 32, { lineBreak: false });
}

function linhaOuro(doc, y, xFim) {
  doc.save().lineWidth(0.9).strokeColor(COR_OURO).moveTo(MARGEM, y).lineTo(xFim, y).stroke().restore();
}

function desenharLinhas(doc, linhas, yInicio) {
  const alturaLinha = 52;
  const larguraTexto = LARGURA - MARGEM - 72;
  linhas.forEach(({ icone, rotulo, valor }, i) => {
    const topo = yInicio + i * alturaLinha;
    icone(doc, 44, topo + 26);

    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(COR_RUIM)
      .text(rotulo, 72, topo + 11, { lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(13)
      .fillColor(COR_TEXTO)
      .text(valor, 72, topo + 26, { width: larguraTexto, height: 16, ellipsis: true });

    if (i < linhas.length - 1) {
      doc
        .save()
        .lineWidth(0.8)
        .strokeColor(COR_LINHA)
        .moveTo(MARGEM, topo + alturaLinha)
        .lineTo(LARGURA - MARGEM, topo + alturaLinha)
        .stroke()
        .restore();
    }
  });
}

function desenharRodape(doc) {
  linhaOuro(doc, 548, 310);
  iconeEscudo(doc, 44, 561);
  doc.save().lineWidth(1).strokeColor(COR_OURO).moveTo(73, 553).lineTo(73, 584).stroke().restore();
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor(COR_RUIM)
    .text(
      'Documento gerado automaticamente pelo Tux Coin.\nGuarde este comprovante como registro da sua transação.',
      92,
      560,
      { lineGap: 3 }
    );

  // detalhe diagonal no canto inferior direito
  doc
    .save()
    .lineWidth(0.8)
    .strokeColor(COR_OURO)
    .moveTo(338, ALTURA)
    .lineTo(LARGURA, 551)
    .stroke()
    .moveTo(356, ALTURA)
    .lineTo(LARGURA, 566)
    .stroke()
    .restore();
}

function gerarComprovantePDF({ transacao, origem, destino }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [LARGURA, ALTURA], margin: 0 });
    const partes = [];
    doc.on('data', (chunk) => partes.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    // fundo da pagina
    doc.rect(0, 0, LARGURA, ALTURA).fill(COR_FUNDO);

    desenharCabecalho(doc);
    desenharSelo(doc);
    desenharCardValor(doc, formatarReais(transacao.valor_centavos));
    linhaOuro(doc, 273, LARGURA - MARGEM);

    desenharLinhas(
      doc,
      [
        { icone: iconeCalendario, rotulo: 'Data e hora', valor: dataHoraBrasilia(transacao.criado_em) },
        { icone: iconePessoa, rotulo: 'De', valor: `${origem.nome} (${origem.email})` },
        { icone: iconePessoa, rotulo: 'Para', valor: `${destino.nome} (${destino.email})` },
        { icone: iconeHashtag, rotulo: 'Identificador da transação', valor: `#${transacao.id}` },
      ],
      276
    );

    desenharRodape(doc);

    doc.end();
  });
}

module.exports = { gerarComprovantePDF, dataHoraBrasilia };