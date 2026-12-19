import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Sobe o servidor de verdade, sem Chrome: o motor só liga na primeira ação, e aqui só listamos ferramentas.
function pastaTemp() {
  const d = mkdtempSync(join(tmpdir(), 'alice-nav-'));
  writeFileSync(join(d, 'config.json'), JSON.stringify({ controle: 0, mcpHttp: 0, perfil: join(d, 'perfil') }));
  return d;
}
const env = (d: string, extra: Record<string, string> = {}) =>
  ({
    ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)),
    ALICE_NAV_CONFIG: d,
    ...extra,
  }) as Record<string, string>;

test('stdio continua sendo o padrão', async () => {
  const d = pastaTemp();
  const c = new Client({ name: 'teste', version: '0' });
  try {
    await c.connect(
      new StdioClientTransport({ command: process.execPath, args: ['src/servidor.ts'], env: env(d), stderr: 'ignore' }),
    );
    assert.equal((await c.listTools()).tools.length, 15);
  } finally {
    await c.close();
    rmSync(d, { recursive: true, force: true });
  }
});

async function subirHttp(d: string, extra: Record<string, string> = {}) {
  const p = spawn(process.execPath, ['src/servidor.ts', '--http'], {
    env: env(d, extra),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const porta = await new Promise<number>((ok, falha) => {
    let saida = '';
    p.stderr.on('data', (b) => {
      saida += b;
      const m = /MCP HTTP em http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(saida);
      if (m) ok(Number(m[1]));
    });
    p.once('exit', (c) => falha(new Error(`saiu (${c}): ${saida}`)));
    setTimeout(() => falha(new Error(`não subiu: ${saida}`)), 15000);
  });
  return { p, url: new URL(`http://127.0.0.1:${porta}/mcp`) };
}

test('--http: gera mcp.token 0600 separado do admin.token e serve as 15 ações', async () => {
  const d = pastaTemp();
  const { p, url } = await subirHttp(d);
  try {
    const mcp = readFileSync(join(d, 'mcp.token'), 'utf8').trim();
    const admin = readFileSync(join(d, 'admin.token'), 'utf8').trim();
    assert.notEqual(mcp, admin);
    assert.equal(statSync(join(d, 'mcp.token')).mode & 0o777, 0o600);
    const semToken = await fetch(url, { method: 'POST', body: '{}' });
    assert.equal(semToken.status, 401);
    const comAdmin = await fetch(url, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${admin}` } });
    assert.equal(comAdmin.status, 401);
    const c = new Client({ name: 'teste', version: '0' });
    await c.connect(
      new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${mcp}` } } }),
    );
    assert.equal((await c.listTools()).tools.length, 15);
    await c.close();
  } finally {
    p.kill('SIGTERM');
    rmSync(d, { recursive: true, force: true });
  }
});

test('--http: ALICE_NAV_MCP_TOKEN tem preferência sobre o arquivo', async () => {
  const d = pastaTemp();
  const tok = 'e'.repeat(48);
  const { p, url } = await subirHttp(d, { ALICE_NAV_MCP_TOKEN: tok });
  try {
    const c = new Client({ name: 'teste', version: '0' });
    await c.connect(
      new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${tok}` } } }),
    );
    assert.equal((await c.listTools()).tools.length, 15);
    await c.close();
  } finally {
    p.kill('SIGTERM');
    rmSync(d, { recursive: true, force: true });
  }
});
