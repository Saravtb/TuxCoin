const API = '/api';
let token = localStorage.getItem('tuxcoin_token') || null;

const $ = (sel) => document.querySelector(sel);

const AVATAR_PADRAO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="40" fill="%23cfd8d4"/><text x="40" y="48" font-size="30" text-anchor="middle" fill="%23555">?</text></svg>'.replace(/%23/g, '#')
  );

function formatarReais(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

async function chamarApi(caminho, opcoes = {}) {
  const resposta = await fetch(`${API}${caminho}`, {
    ...opcoes,
    headers: {
      ...(opcoes.corpoEhArquivo ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opcoes.headers || {}),
    },
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(dados.erro || 'Erro na requisicao.');
  return dados;
}

async function fazerLogin() {
  const email = $('#login-email').value.trim();
  const senha = $('#login-senha').value;
  $('#login-erro').textContent = '';
  try {
    const dados = await chamarApi('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    });
    token = dados.token;
    localStorage.setItem('tuxcoin_token', token);
    await iniciarApp();
  } catch (err) {
    $('#login-erro').textContent = err.message;
  }
}

function sair() {
  token = null;
  localStorage.removeItem('tuxcoin_token');
  $('#app').classList.add('hidden');
  $('#tela-login').classList.remove('hidden');
}

async function carregarCliente() {
  const cliente = await chamarApi('/clientes/me');
  $('#nome-cliente').textContent = cliente.nome;
  const sidebar = $('#nome-cliente-sidebar');
  if (sidebar) sidebar.textContent = cliente.nome;
  $('#saldo-atual').textContent = formatarReais(cliente.saldo_centavos);

  const urlAvatar = cliente.avatar_url_temporaria || AVATAR_PADRAO;
  $('#avatar-preview').src = urlAvatar;
  $('#avatar-atual').src = urlAvatar;
  $('#avatar-atual').classList.remove('hidden');
}

async function enviarAvatar(arquivo) {
  const msg = $('#avatar-msg');
  msg.textContent = '';
  msg.className = 'msg';

  const formData = new FormData();
  formData.append('avatar', arquivo);

  try {
    await chamarApi('/clientes/me/avatar', {
      method: 'POST',
      body: formData,
      corpoEhArquivo: true,
    });
    msg.textContent = 'Foto atualizada.';
    msg.classList.add('ok');
    await carregarCliente();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('erro');
  }
}

async function transferir() {
  const emailDestino = $('#transf-email').value.trim();
  const valorReais = parseFloat($('#transf-valor').value);
  const msg = $('#transf-msg');
  msg.textContent = '';
  msg.className = 'msg';

  if (!emailDestino || !valorReais || valorReais <= 0) {
    msg.textContent = 'Preencha email e valor validos.';
    msg.classList.add('erro');
    return;
  }

  try {
    const resultado = await chamarApi('/transacoes/transferir', {
      method: 'POST',
      body: JSON.stringify({ emailDestino, valorCentavos: Math.round(valorReais * 100) }),
    });
    msg.innerHTML = 'Transferencia realizada com sucesso.';
    if (resultado.comprovante_url_temporaria) {
      const link = document.createElement('a');
      link.href = resultado.comprovante_url_temporaria;
      link.textContent = ' Baixar comprovante (PDF)';
      link.target = '_blank';
      msg.appendChild(link);
    }
    msg.classList.add('ok');
    $('#transf-email').value = '';
    $('#transf-valor').value = '';
    await carregarCliente();
    await carregarExtrato();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('erro');
  }
}

async function carregarExtrato() {
  const transacoes = await chamarApi('/transacoes');
  const corpo = $('#corpo-extrato');
  corpo.innerHTML = '';

  const hoje = new Date().toDateString();
  const transacoesHoje = transacoes.filter(t => new Date(t.criado_em).toDateString() === hoje).length;
  const totalTransferido = transacoes
    .filter(t => t.tipo === 'transferencia_enviada')
    .reduce((acc, t) => acc + t.valor_centavos, 0);
  const elHoje = $('#transacoes-hoje');
  const elTotal = $('#total-transferido');
  if (elHoje) elHoje.textContent = transacoesHoje;
  if (elTotal) elTotal.textContent = formatarReais(totalTransferido);
  transacoes.forEach((t) => {
    const linha = document.createElement('tr');
    const data = new Date(t.criado_em).toLocaleString('pt-BR');
    linha.innerHTML = `
      <td>${data}</td>
      <td>${t.tipo}</td>
      <td>${t.descricao || ''}</td>
      <td>${formatarReais(t.valor_centavos)}</td>
      <td>${formatarReais(t.saldo_apos_centavos)}</td>
      <td>${t.comprovante_url ? `<a href="#" data-id="${t.id}" class="link-comprovante">baixar</a>` : '-'}</td>
    `;
    corpo.appendChild(linha);
  });

  corpo.querySelectorAll('.link-comprovante').forEach((link) => {
    link.addEventListener('click', async (ev) => {
      ev.preventDefault();
      try {
        const { url } = await chamarApi(`/transacoes/${link.dataset.id}/comprovante`);
        window.open(url, '_blank');
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

async function iniciarApp() {
  $('#tela-login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  await Promise.all([carregarCliente(), carregarExtrato()]);
}

$('#btn-login').addEventListener('click', fazerLogin);
$('#btn-sair').addEventListener('click', sair);
$('#btn-transferir').addEventListener('click', transferir);
$('#input-avatar').addEventListener('change', (ev) => {
  const arquivo = ev.target.files[0];
  if (arquivo) enviarAvatar(arquivo);
});

if (token) {
  iniciarApp().catch(sair);
}
