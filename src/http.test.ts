import assert from 'node:assert/strict';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { criarServidorMcp } from './ferramentas.ts';
import { Gateway, type Motor } from './gateway.ts';
import { iniciarHttp } from './http.ts';

const TOKEN = 'm'.repeat(64);
const ADMIN = 'a'.repeat(64);

/** Motor falso mínimo: uma aba em site livre, snapshot com um botão de compra. */
function motorFalso(): Motor {
  return {
    async chamar(f) {
      if (f === 'browser_tabs')
        return { texto: '### Result\n- 0: (current) [x](https://livre.com/)', imagens: [], erro: false };
      if (f === 'browser_snapshot')
        return { texto: '```yaml\n- button "Comprar agora" [ref=e3]\n```', imagens: [], erro: false };
      return { texto: '', imagens: [], erro: false };
    },
  };
}
const gateway = () =>
  new Gateway({
    motor: motorFalso(),
    config: () => ({ sites: { 'livre.com': 'livre' } }) as any,
    log: () => {},
    abasIniciaisSaoDela: true,
  });

async function subir(g = gateway()) {
  const web = await iniciarHttp({ criar: () => criarServidorMcp(g), porta: 0, token: TOKEN, tokenControle: ADMIN });
  return { g, web, url: new URL(`http://127.0.0.1:${web.porta}/mcp`) };
}
async function cliente(url: URL, token = TOKEN) {
  const c = new Client({ name: 'teste', version: '0' });
  await c.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  );
  return c;
}
/** Pedido cru, para controlar Host e Origin (fetch não deixa trocar o Host). */
function cru(porta: number, headers: Record<string, string>, corpo = '{}'): Promise<number> {
  return new Promise((ok, falha) => {
    const r = http.request(
      {
        host: '127.0.0.1',
        port: porta,
        path: '/mcp',
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      },
      (res) => {
        res.resume();
        ok(res.statusCode!);
      },
    );
    r.on('error', falha);
    r.end(corpo);
  });
}
const init = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '0' } },
});

test('com o token do MCP: lista as 15 ações e chama tabs_list', async () => {
  const { web, url } = await subir();
  try {
    const c = await cliente(url);
    const nomes = (await c.listTools()).tools.map((t) => t.name);
    assert.equal(nomes.length, 15);
    assert.ok(!nomes.some((n) => /confirm|negar|parar|pendente|devolv/i.test(n)), 'nada de controle exposto ao modelo');
    const r: any = await c.callTool({ name: 'tabs_list', arguments: {} });
    assert.equal(JSON.parse(r.content[0].text).status, 'ok');
    await c.close();
  } finally {
    await web.fechar();
  }
});

test('sem token, token errado ou token do controle: 401', async () => {
  const { web } = await subir();
  const host = `127.0.0.1:${web.porta}`;
  try {
    assert.equal(await cru(web.porta, { host }, init), 401);
    assert.equal(await cru(web.porta, { host, authorization: `Bearer ${'x'.repeat(64)}` }, init), 401);
    assert.equal(await cru(web.porta, { host, authorization: `Bearer ${ADMIN}` }, init), 401);
    assert.equal(await cru(web.porta, { host, authorization: `Bearer ${TOKEN}` }, init), 200);
  } finally {
    await web.fechar();
  }
});

test('Host estranho ou Origin de navegador: 403, mesmo com token', async () => {
  const { web } = await subir();
  const auth = `Bearer ${TOKEN}`;
  try {
    assert.equal(await cru(web.porta, { host: `evil.com:${web.porta}`, authorization: auth }, init), 403);
    assert.equal(
      await cru(web.porta, { host: `127.0.0.1:${web.porta}`, origin: 'https://evil.com', authorization: auth }, init),
      403,
    );
    assert.equal(await cru(web.porta, { host: `localhost:${web.porta}`, authorization: auth }, init), 200);
  } finally {
    await web.fechar();
  }
});

test('sem sessão, o primeiro pedido tem de ser initialize; sessão inventada dá 404', async () => {
  const { web } = await subir();
  const h = { host: `127.0.0.1:${web.porta}`, authorization: `Bearer ${TOKEN}` };
  try {
    assert.equal(await cru(web.porta, h, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })), 400);
    assert.equal(
      await cru(
        web.porta,
        { ...h, 'mcp-session-id': 'nao-existe' },
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      ),
      404,
    );
    assert.equal(await cru(web.porta, h, '{quebrado'), 400);
  } finally {
    await web.fechar();
  }
});

test('escuta só no loopback: pelo IP de rede da máquina a conexão é recusada', async (t) => {
  const ip = Object.values(networkInterfaces())
    .flat()
    .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  if (!ip) return t.skip('máquina sem interface de rede além do loopback');
  const { web } = await subir();
  try {
    const erro = await new Promise<string>((fim) => {
      const r = http.request({ host: ip, port: web.porta, path: '/mcp' }, () => fim('conectou'));
      r.on('error', (e: any) => fim(e.code));
      r.end();
    });
    assert.equal(erro, 'ECONNREFUSED');
  } finally {
    await web.fechar();
  }
});

test('duas sessões dividem o mesmo Gateway; confirmar continua fora do MCP', async () => {
  const { g, web, url } = await subir();
  try {
    const a = await cliente(url);
    const b = await cliente(url);
    await a.callTool({ name: 'snapshot', arguments: { aba: 't1' } });
    const r: any = await b.callTool({ name: 'click', arguments: { aba: 't1', ref: 'e3' } }); // ref do snapshot de A
    const corpo = JSON.parse(r.content[0].text);
    assert.equal(corpo.status, 'needs_confirmation');
    assert.equal(g.listarPendentes().length, 1);
    await a.close();
    await b.close();
  } finally {
    await web.fechar();
  }
});

test('recusa subir com token curto ou igual ao do controle', async () => {
  const criar = () => criarServidorMcp(gateway());
  await assert.rejects(iniciarHttp({ criar, porta: 0, token: 'curto' }), /32/);
  await assert.rejects(iniciarHttp({ criar, porta: 0, token: ADMIN, tokenControle: ADMIN }), /igual/);
});
