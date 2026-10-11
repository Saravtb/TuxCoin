// Simula um navegador nos testes HTTP: guarda cookies respeitando o caminho
// (Path) e manda so os que valem para a URL, como o navegador de verdade.
// `base` e definido pelo teste com Navegador.base = 'http://127.0.0.1:porta'.
class Navegador {
  static base = '';
  constructor(ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537') {
    this.jar = new Map(); this.csrf = null; this.ua = ua; this.origem = null;
  }
  cookiesPara(caminho) {
    return [...this.jar.entries()]
      .filter(([, c]) => caminho.startsWith(c.path))
      .map(([nome, c]) => `${nome}=${c.valor}`).join('; ');
  }
  guardar(res) {
    for (const linha of res.headers.getSetCookie()) {
      const [par, ...attrs] = linha.split(';').map((x) => x.trim());
      const i = par.indexOf('=');
      const nome = par.slice(0, i); const valor = par.slice(i + 1);
      const a = Object.fromEntries(attrs.map((x) => { const [k, ...v] = x.split('='); return [k.toLowerCase(), v.join('=') || true]; }));
      if (a.expires && new Date(a.expires).getTime() < Date.now()) { this.jar.delete(nome); continue; }
      this.jar.set(nome, { valor, path: a.path || '/', httpOnly: !!a.httponly, sameSite: a.samesite, secure: !!a.secure });
    }
  }
  async req(metodo, caminho, { corpo, csrf = true, headers = {} } = {}) {
    const h = { 'User-Agent': this.ua, ...headers };
    const ck = this.cookiesPara(caminho); if (ck) h.Cookie = ck;
    if (corpo !== undefined) h['Content-Type'] = 'application/json';
    if (csrf && this.csrf && metodo !== 'GET') h['X-CSRF-Token'] = this.csrf;
    if (this.origem) h.Origin = this.origem;
    const res = await fetch(Navegador.base + caminho, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    this.guardar(res);
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json, res };
  }
  async login(email, senha = 'senha-forte-de-teste-123') {
    const r = await this.req('POST', '/api/auth/login', { corpo: { email, senha }, csrf: false });
    if (r.status === 200) this.csrf = r.json.csrfToken;
    return r;
  }
}


module.exports = { Navegador };
