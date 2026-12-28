import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { iniciarControle } from './controle.ts';
import { Gateway, type Motor } from './gateway.ts';
import { Logins } from './logins.ts';

const TOKEN = 'a'.repeat(64);

/** Motor mínimo: uma aba, snapshot com um botão, foto da tela. */
function motorFalso(): Motor {
  const abas = [{ titulo: 'Repo', url: 'https://github.com/' }];
  let atual = 0;
  const lista = () => abas.map((a, i) => `- ${i}: [${a.titulo}](${a.url})`).join('\n');
  return {
    async chamar(f, a: any) {
      if (f === 'browser_tabs') {
        if (a.action === 'new') {
          abas.push({ titulo: '', url: 'about:blank' });
          atual = abas.length - 1;
        }
        if (a.action === 'select') atual = a.index;
        return { texto: lista(), imagens: [], erro: false };
      }
      if (f === 'browser_navigate') abas[atual]!.url = a.url;
      if (f === 'browser_snapshot')
        return { texto: '```yaml\n- button "Salvar" [ref=e1]\n```', imagens: [], erro: false };
      if (f === 'browser_take_screenshot')
        return {
          texto: '',
          imagens: [{ data: Buffer.from('jpeg!').toString('base64'), mimeType: 'image/jpeg' }],
          erro: false,
        };
      return { texto: '', imagens: [], erro: false };
    },
  };
}

let testeOk = true;

async function subir() {
  const d = mkdtempSync(join(tmpdir(), 'ctl-'));
  const logins = new Logins(join(d, 'logins.json'));
  const g = new Gateway({
    motor: motorFalso(),
    config: () => ({ sites: { 'github.com': 'confirmar' } }),
    log: () => {},
    abasIniciaisSaoDela: true,
    aoLogin: (x) => logins.registrar(x),
  });
  let cfg: any = { modo: 'cdp', sites: {} };
  const srv = await iniciarControle(g, 0, TOKEN, {
    logins,
    modo: () => 'extensao',
    chrome: () => ({ achado: false, nome: null, edge: true }),
    testar: async () => (testeOk ? { ok: true as const } : { ok: false as const, erro: 'chrome_ausente: sem Chrome' }),
    config: {
      ler: () => cfg,
      mudar: (m: any) => {
        if (m.modo === 'x') return { erro: 'modo inválido' };
        cfg = { ...cfg, ...m };
        return { ok: true as const };
      },
    },
  });
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${TOKEN}` };
  const req = (m: string, p: string, corpo?: unknown, extra: Record<string, string> = {}) =>
    fetch(base + p, {
      method: m,
      headers: { ...h, ...extra, ...(corpo ? { 'content-type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  return {
    g,
    base,
    h,
    req,
    fim: () => {
      srv.closeAllConnections();
      srv.close();
      rmSync(d, { recursive: true, force: true });
    },
  };
}

/** Lê eventos SSE até achar `quantos` blocos `data:`. */
async function lerEventos(r: Response, quantos: number) {
  const leitor = r.body!.getReader();
  const dec = new TextDecoder();
  let texto = '';
  const eventos: any[] = [];
  while (eventos.length < quantos) {
    const { value, done } = await leitor.read();
    if (done) break;
    texto += dec.decode(value, { stream: true });
    const blocos = texto.split('\n\n');
    texto = blocos.pop()!;
    for (const b of blocos) {
      const d = /^data: (.*)$/m.exec(b)?.[1];
      if (d) eventos.push(JSON.parse(d));
    }
  }
  await leitor.cancel();
  return eventos;
}

test('sem token, token errado ou com Origin de página: recusado', async () => {
  const s = await subir();
  try {
    assert.equal((await fetch(`${s.base}/pendentes`)).status, 401);
    assert.equal((await fetch(`${s.base}/pendentes`, { headers: { authorization: 'Bearer x' } })).status, 401);
    assert.equal((await s.req('GET', '/pendentes', undefined, { origin: 'https://site.mau' })).status, 403);
    assert.equal((await s.req('GET', '/estado')).status, 200);
  } finally {
    s.fim();
  }
});

test('eventos: lista inicial, pedido novo com foto, confirmação pelo app e desfecho', async () => {
  const s = await subir();
  try {
    const ev = await s.req('GET', '/eventos');
    assert.match(ev.headers.get('content-type')!, /text\/event-stream/);
    const lendo = lerEventos(ev, 3);
    await new Promise((r) => setTimeout(r, 50));
    await s.g.acao('snapshot', { aba: 't1' });
    const p: any = await s.g.acao('click', { aba: 't1', ref: 'e1' });
    assert.equal(p.status, 'needs_confirmation');
    const lista: any[] = await (await s.req('GET', '/pendentes')).json();
    assert.equal(lista[0].id, p.id);
    assert.equal(lista[0].efeito, 'Clicar em button "Salvar"');
    const img = await s.req('GET', `/pendentes/${p.id}/imagem`);
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    assert.equal(Buffer.from(await img.arrayBuffer()).toString(), 'jpeg!');
    const r: any = await (await s.req('POST', `/confirmar/${p.id}`, undefined, { 'x-quem': 'app-celular' })).json();
    assert.equal(r.status, 'ok');
    const eventos = await lendo;
    assert.deepEqual(
      eventos.map((e) => e.tipo),
      ['pendentes', 'pedido', 'resolvido'],
    );
    assert.equal(eventos[1].pedido.id, p.id);
    assert.equal(eventos[2].desfecho, 'confirmado');
    assert.equal(eventos[2].quem, 'app-celular');
    assert.equal((await s.req('GET', `/pendentes/${p.id}/imagem`)).status, 404);
  } finally {
    s.fim();
  }
});

test('entrar por HTTP: abre o site, devolvido grava o login; corpo inválido dá 400', async () => {
  const s = await subir();
  try {
    assert.equal((await s.req('POST', '/entrar', { site: 'x' })).status, 400);
    const r: any = await (await s.req('POST', '/entrar', { url: 'github.com/login' })).json();
    assert.equal(r.status, 'aguardando_usuario');
    const [p]: any[] = await (await s.req('GET', '/pendentes')).json();
    assert.equal(p.handoff, 'login');
    assert.equal(p.url, 'https://github.com/login');
    assert.deepEqual(await (await s.req('POST', `/devolvido/${r.id}`)).json(), { ok: true });
    const logins: any[] = await (await s.req('GET', '/logins')).json();
    assert.deepEqual(
      logins.map((l) => l.dominio),
      ['github.com'],
    );
    const estado: any = await (await s.req('GET', '/estado')).json();
    assert.deepEqual(estado, {
      parado: false,
      modo: 'extensao',
      pendentes: 0,
      chrome: { achado: false, nome: null, edge: true },
    });
  } finally {
    s.fim();
  }
});

test('config pelo painel: lê, muda e recusa com 400', async () => {
  const s = await subir();
  try {
    assert.deepEqual(await (await s.req('GET', '/config')).json(), { modo: 'cdp', sites: {} });
    const r = await s.req('POST', '/config', { modo: 'extensao' });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as any).modo, 'extensao');
    const ruim = await s.req('POST', '/config', { modo: 'x' });
    assert.equal(ruim.status, 400);
    assert.deepEqual(await ruim.json(), { erro: 'modo inválido' });
  } finally {
    s.fim();
  }
});

test('testar: 200 quando abriu e fechou a página, 409 com o motivo quando não', async () => {
  const s = await subir();
  try {
    testeOk = true;
    let r = await s.req('POST', '/testar');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    testeOk = false;
    r = await s.req('POST', '/testar');
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { ok: false, erro: 'chrome_ausente: sem Chrome' });
  } finally {
    testeOk = true;
    s.fim();
  }
});
