import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { acharChrome } from './chrome.ts';

test('Windows: acha o Chrome na pasta do usuário, sem caminho fixo', () => {
  const env = { ProgramFiles: 'D:\\Programas', LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' };
  const alvo = join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe');
  assert.deepEqual(
    acharChrome('win32', env, (p) => p === alvo),
    { exe: alvo, nome: 'Chrome' },
  );
});

test('Mac: Chrome em Aplicativos', () => {
  const alvo = join('/Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome');
  assert.deepEqual(
    acharChrome('darwin', { HOME: '/Users/ana' }, (p) => p === alvo),
    { exe: alvo, nome: 'Chrome' },
  );
});

test('Linux: pelo PATH, e Chromium serve', () => {
  const alvo = join('/usr/bin', 'chromium');
  assert.deepEqual(
    acharChrome('linux', { PATH: '/usr/local/bin:/usr/bin' }, (p) => p === alvo),
    {
      exe: alvo,
      nome: 'Chromium',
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
