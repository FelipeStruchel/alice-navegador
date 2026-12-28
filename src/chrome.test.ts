import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { acharChrome, situacaoDoChrome, testarPagina } from './chrome.ts';

test('Windows: acha o Chrome na pasta do usuário, sem caminho fixo', () => {
  const env = { ProgramFiles: 'D:\\Programas', LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' };
  const alvo = join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe');
  assert.deepEqual(
    acharChrome('win32', env, (p) => p === alvo),
    { exe: alvo, nome: 'Chrome', edge: null },
  );
});

test('Mac: Chrome em Aplicativos', () => {
  const alvo = join('/Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome');
  assert.deepEqual(
    acharChrome('darwin', { HOME: '/Users/ana' }, (p) => p === alvo),
    { exe: alvo, nome: 'Chrome', edge: null },
  );
});

test('Linux: pelo PATH, e Chromium serve', () => {
  const alvo = join('/usr/bin', 'chromium');
  assert.deepEqual(
    acharChrome('linux', { PATH: '/usr/local/bin:/usr/bin' }, (p) => p === alvo),
    {
      exe: alvo,
      nome: 'Chromium',
      edge: null,
    },
  );
});

test('sem Chrome, diz se há Edge', () => {
  const edge = join('C:\\PF', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  assert.deepEqual(
    acharChrome('win32', { ProgramFiles: 'C:\\PF' }, (p) => p === edge),
    { exe: null, edge },
  );
  assert.deepEqual(
    acharChrome('linux', { PATH: '/usr/bin' }, () => false),
    { exe: null, edge: null },
  );
});

test('com ALICE_NAV_NAVEGADOR=edge, usa o Edge mesmo com o Chrome aqui', () => {
  const chrome = join('C:\\PF', 'Google', 'Chrome', 'Application', 'chrome.exe');
  const edge = join('C:\\PF', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  const existe = (p: string) => p === chrome || p === edge;
  assert.deepEqual(acharChrome('win32', { ProgramFiles: 'C:\\PF' }, existe), { exe: chrome, nome: 'Chrome', edge });
  assert.deepEqual(acharChrome('win32', { ProgramFiles: 'C:\\PF', ALICE_NAV_NAVEGADOR: 'edge' }, existe), {
    exe: edge,
    nome: 'Edge',
    edge,
  });
  // escolheu o Edge mas ele sumiu: volta para o Chrome
  assert.deepEqual(
    acharChrome('win32', { ProgramFiles: 'C:\\PF', ALICE_NAV_NAVEGADOR: 'edge' }, (p) => p === chrome),
    { exe: chrome, nome: 'Chrome', edge: null },
  );
});

test('situacaoDoChrome não mostra caminho', () => {
  assert.deepEqual(situacaoDoChrome({ exe: null, edge: '/x/msedge' }), { achado: false, nome: null, edge: true });
  assert.deepEqual(situacaoDoChrome({ exe: '/x/chrome', nome: 'Chrome', edge: null }), {
    achado: true,
    nome: 'Chrome',
    edge: false,
  });
});

test('testarPagina abre e fecha uma aba pela porta de debug', async () => {
  const pedidos: string[] = [];
  const srv = http.createServer((req, res) => {
    pedidos.push(`${req.method} ${req.url}`);
    if (req.url?.startsWith('/json/new')) return res.end(JSON.stringify({ id: 'ABC' }));
    if (req.url === '/json/close/ABC') return res.end('Target is closing');
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  try {
    const cdp = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    await testarPagina(cdp);
    assert.deepEqual(pedidos, ['PUT /json/new?about:blank', 'GET /json/close/ABC']);
  } finally {
    srv.close();
  }
});
