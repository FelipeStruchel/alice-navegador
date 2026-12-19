import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ConfigSites } from './politica.ts';

export const PASTA = process.env.ALICE_NAV_CONFIG ?? join(homedir(), '.config', 'alice-navegador');

export type Config = ConfigSites & {
  porta: number;
  controle: number;
  mcpHttp: number;
  perfil: string;
  modo: 'cdp' | 'extensao';
  rotina?: boolean;
};

function perfilPadrao(): string {
  if (process.env.WSL_DISTRO_NAME) {
    const la = execFileSync('cmd.exe', ['/c', 'echo %LOCALAPPDATA%'], { encoding: 'utf8', cwd: '/mnt/c' }).trim();
    return `${la}\\AliceNavegador\\perfil`;
  }
  return join(homedir(), '.local', 'share', 'alice-navegador', 'perfil');
}

/** Lida a cada uso: o Felipe edita sites.json e vale na próxima ação. */
export function lerConfig(): Config {
  const f = join(PASTA, 'config.json');
  const salvo = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  return { sites: {}, porta: 9333, controle: 7421, mcpHttp: 7422, perfil: perfilPadrao(), modo: 'cdp', ...salvo };
}

/** Token do canal de controle (confirmar/negar/parar). Só o núcleo lê; fica fora do repositório, modo 0600. */
export function tokenAdmin(): string {
  return tokenDoArquivo('admin.token');
}

/**
 * Token do transporte MCP por HTTP (o que o modelo/cliente usa). Separado do token de controle:
 * quem tem este só chama as 15 ações, nunca confirma nada.
 * Vem de ALICE_NAV_MCP_TOKEN, ou de mcp.token na pasta de config (gerado na primeira vez, modo 0600).
 */
export function tokenMcp(): string {
  const doAmbiente = process.env.ALICE_NAV_MCP_TOKEN?.trim();
  return doAmbiente ? doAmbiente : tokenDoArquivo('mcp.token');
}

function tokenDoArquivo(nome: string): string {
  mkdirSync(PASTA, { recursive: true, mode: 0o700 });
  const f = join(PASTA, nome);
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 });
  return readFileSync(f, 'utf8').trim();
}
