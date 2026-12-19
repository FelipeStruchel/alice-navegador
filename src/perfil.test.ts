import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Logins } from './logins.ts';
import { prepararPerfil } from './perfil.ts';

test('perfil novo nasce sem salvar senha, cartão ou endereço', () => {
  const d = mkdtempSync(join(tmpdir(), 'perfil-'));
  try {
    assert.equal(prepararPerfil(d), 'criado');
    const p = JSON.parse(readFileSync(join(d, 'Default', 'Preferences'), 'utf8'));
    assert.equal(p.credentials_enable_service, false);
    assert.equal(p.profile.password_manager_enabled, false);
    assert.equal(p.autofill.credit_card_enabled, false);
    assert.equal(prepararPerfil(d), 'ja_estava');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('perfil existente: liga a regra e mantém o resto das preferências', () => {
  const d = mkdtempSync(join(tmpdir(), 'perfil-'));
  try {
    mkdirSync(join(d, 'Default'));
    const arq = join(d, 'Default', 'Preferences');
    writeFileSync(arq, JSON.stringify({ profile: { name: 'Alice', password_manager_enabled: true }, intl: { x: 1 } }));
    assert.equal(prepararPerfil(d), 'atualizado');
    const p = JSON.parse(readFileSync(arq, 'utf8'));
    assert.equal(p.profile.name, 'Alice');
    assert.equal(p.profile.password_manager_enabled, false);
    assert.deepEqual(p.intl, { x: 1 });
    writeFileSync(arq, '{quebrado');
    assert.equal(prepararPerfil(d), 'ilegivel');
    assert.equal(readFileSync(arq, 'utf8'), '{quebrado'); // não estraga o que não entende
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('lista de logins guarda só domínio e datas, em arquivo 0600', () => {
  const d = mkdtempSync(join(tmpdir(), 'logins-'));
  try {
    const l = new Logins(join(d, 'logins.json'));
    assert.deepEqual(l.listar(), []);
    l.registrar('github.com', new Date('2026-12-19T10:00:00Z'));
    l.registrar('github.com', new Date('2026-12-20T10:00:00Z'));
    l.registrar('amazon.com.br');
    const lista = l.listar();
    assert.deepEqual(
      lista.map((x) => x.dominio),
      ['amazon.com.br', 'github.com'],
    );
    const gh = lista.find((x) => x.dominio === 'github.com')!;
    assert.equal(gh.desde, '2026-12-19T10:00:00.000Z');
    assert.equal(gh.ultimo, '2026-12-20T10:00:00.000Z');
    assert.deepEqual(Object.keys(gh).sort(), ['desde', 'dominio', 'ultimo']);
    assert.equal(statSync(join(d, 'logins.json')).mode & 0o777, 0o600);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
