import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const pasta = mkdtempSync(join(tmpdir(), 'cfg-'));
process.env.ALICE_NAV_CONFIG = pasta;
const { mudarConfig, lerConfig } = await import('./config.ts');
const { sempreBloqueado } = await import('./politica.ts');

test.after(() => rmSync(pasta, { recursive: true, force: true }));

test('painel muda modo e níveis; mantém o resto do arquivo', () => {
  writeFileSync(join(pasta, 'config.json'), JSON.stringify({ porta: 9555, sites: { 'github.com': 'confirmar' } }));
  assert.deepEqual(
    mudarConfig(
      {
        modo: 'extensao',
        sites: { 'https://www.Wikipedia.org/wiki/x': 'livre', 'github.com': null },
        extensao: { cor: 'green', perfil: 'Profile 1' },
      },
      sempreBloqueado,
    ),
    { ok: true },
  );
  const c = lerConfig();
  assert.equal(c.modo, 'extensao');
  assert.equal(c.porta, 9555);
  assert.deepEqual(c.sites, { 'wikipedia.org': 'livre' });
  assert.equal(c.extensao.cor, 'green');
  assert.equal(c.extensao.perfil, 'Profile 1');
  assert.equal(statSync(join(pasta, 'config.json')).mode & 0o777, 0o600);
});

test('recusa: banco fora de bloqueado, nível, domínio, cor e perfil inválidos', () => {
  const antes = readFileSync(join(pasta, 'config.json'), 'utf8');
  for (const m of [
    { sites: { 'nubank.com.br': 'livre' } },
    { sites: { 'app.nubank.com.br': 'confirmar' } },
    { sites: { 'x.com': 'tudo' } },
    { sites: { 'não é domínio': 'livre' } },
    { modo: 'outro' },
    { extensao: { cor: '#fff' } },
    { extensao: { perfil: '../../etc' } },
  ]) {
    assert.ok('erro' in mudarConfig(m as any, sempreBloqueado), JSON.stringify(m));
  }
  assert.equal(readFileSync(join(pasta, 'config.json'), 'utf8'), antes, 'nada gravado numa recusa');
  assert.deepEqual(mudarConfig({ sites: { 'nubank.com.br': 'bloqueado' } }, sempreBloqueado), { ok: true });
});
