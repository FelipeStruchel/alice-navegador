import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { comandoMotor, VERSAO_PLAYWRIGHT_MCP } from './motor.ts';

const extensao = { cor: 'purple', esperaS: 120 };

test('CDP usa o Playwright MCP instalado aqui, na versão fixa, sem ferramentas da página', () => {
  const c = comandoMotor({ modo: 'cdp', cdp: 'http://127.0.0.1:9333' }, { PATH: '/bin' });
  assert.equal(c.command, process.execPath);
  assert.ok(existsSync(c.args[0]!), 'cli.js do @playwright/mcp instalado');
  assert.deepEqual(c.args.slice(1), ['--cdp-endpoint', 'http://127.0.0.1:9333', '--no-webmcp', '--codegen', 'none']);
});

test('extensão: grupo de abas "Alice", espera a aprovação e o token vai só pelo ambiente', () => {
  const c = comandoMotor(
    { modo: 'extensao', token: 'tok-123', extensao: { ...extensao, perfil: 'Profile 1' } },
    { PATH: '/bin', PLAYWRIGHT_MCP_EXTENSION_TOKEN: 'de-fora' },
  );
  assert.equal(c.command, process.execPath);
  const a = c.args.slice(1);
  assert.ok(a.includes('--extension'));
  assert.deepEqual(a.slice(a.indexOf('--session-name'), a.indexOf('--session-name') + 4), [
    '--session-name',
    'Alice',
    '--session-color',
    'purple',
  ]);
  assert.equal(a[a.indexOf('--cdp-timeout') + 1], '120000');
  assert.equal(a[a.indexOf('--profile-dir-name') + 1], 'Profile 1');
  assert.ok(a.includes('--no-webmcp'));
  assert.equal(a[a.indexOf('--codegen') + 1], 'none', 'motor não repete o que foi digitado');
  assert.ok(!c.args.join(' ').includes('tok-123'), 'token nunca na linha de comando');
  assert.equal(c.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN, 'tok-123');
});

test('extensão sem token: cada conexão pede aprovação; token herdado do ambiente não vaza', () => {
  const c = comandoMotor({ modo: 'extensao', extensao }, { PLAYWRIGHT_MCP_EXTENSION_TOKEN: 'de-fora' });
  assert.equal(c.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN, undefined);
});

test('extensão no WSL: o motor roda no Node do Windows e o token atravessa por WSLENV', () => {
  const c = comandoMotor(
    { modo: 'extensao', token: 'tok', extensao, emWsl: true },
    { WSLENV: 'USERPROFILE/p', PATH: '/bin' },
  );
  assert.equal(c.command, 'cmd.exe');
  assert.deepEqual(c.args.slice(0, 4), ['/c', 'npx.cmd', '--yes', `@playwright/mcp@${VERSAO_PLAYWRIGHT_MCP}`]);
  assert.equal(c.cwd, '/mnt/c');
  assert.equal(c.env.WSLENV, 'USERPROFILE/p:PLAYWRIGHT_MCP_EXTENSION_TOKEN');
  const semWin = comandoMotor({ modo: 'extensao', extensao: { ...extensao, motorNoWindows: false }, emWsl: true });
  assert.equal(semWin.command, process.execPath);
});

test('a versão fixa é a mesma do package.json', async () => {
  const pkg = (await import('../package.json', { with: { type: 'json' } })).default as any;
  assert.equal(pkg.dependencies['@playwright/mcp'], VERSAO_PLAYWRIGHT_MCP);
});
