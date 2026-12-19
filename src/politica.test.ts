import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campoSensivel, decidir, nivelDe } from './politica.ts';

const cfg = { sites: { 'github.com': 'confirmar', 'exemplo.com': 'livre', 'docs.exemplo.com': 'leitura' } as const };

test('fora da lista cai em só leitura; escrita é negada', () => {
  assert.equal(nivelDe('https://qualquer.org/x', cfg), 'leitura');
  const d = decidir({ acao: 'click', url: 'https://qualquer.org' }, cfg);
  assert.deepEqual([d.tipo, (d as any).erro], ['negar', 'site_somente_leitura']);
});
test('banco começa bloqueado, até subdomínio; leitura também é negada', () => {
  assert.equal(nivelDe('https://app.nubank.com.br/', cfg), 'bloqueado');
  assert.equal(decidir({ acao: 'snapshot', url: 'https://nubank.com.br' }, cfg).tipo, 'negar');
});
test('domínio parecido não casa (evilgithub.com)', () => {
  assert.equal(nivelDe('https://evilgithub.com', cfg), 'leitura');
});
test('o padrão mais específico vence', () => {
  assert.equal(nivelDe('https://docs.exemplo.com', cfg), 'leitura');
  assert.equal(nivelDe('https://exemplo.com', cfg), 'livre');
});
test('confirmar: escrita pede confirmação; leitura passa', () => {
  assert.equal(decidir({ acao: 'type', url: 'https://github.com' }, cfg).tipo, 'confirmar');
  assert.equal(decidir({ acao: 'read_text', url: 'https://github.com' }, cfg).tipo, 'permitir');
});
test('livre: escrita passa, mas envio/compra/exclusão sempre confirma', () => {
  assert.equal(
    decidir({ acao: 'click', url: 'https://exemplo.com', elemento: 'link "Ver mais"' }, cfg).tipo,
    'permitir',
  );
  assert.equal(
    decidir({ acao: 'click', url: 'https://exemplo.com', elemento: 'button "Comprar agora"' }, cfg).tipo,
    'confirmar',
  );
  assert.equal(
    decidir({ acao: 'click', url: 'https://exemplo.com', elemento: 'button "Delete account"' }, cfg).tipo,
    'confirmar',
  );
});
test('rotina só lê', () => {
  assert.equal(decidir({ acao: 'click', url: 'https://exemplo.com', rotina: true }, cfg).tipo, 'negar');
  assert.equal(decidir({ acao: 'snapshot', url: 'https://exemplo.com', rotina: true }, cfg).tipo, 'permitir');
});
test('esquemas não-web são bloqueados; about:blank é leitura', () => {
  assert.equal(nivelDe('chrome://settings', cfg), 'bloqueado');
  assert.equal(nivelDe('file:///etc/passwd', cfg), 'bloqueado');
  assert.equal(nivelDe('about:blank', cfg), 'leitura');
});
test('campos sensíveis', () => {
  assert.ok(campoSensivel({ tipo: 'password' }));
  assert.ok(campoSensivel({ autocomplete: 'cc-number' }));
  assert.ok(campoSensivel({ autocomplete: 'one-time-code' }));
  assert.ok(campoSensivel({ rotulo: 'Código de verificação' }));
  assert.equal(campoSensivel({ tipo: 'text', nome: 'email', rotulo: 'E-mail' }), null);
});
