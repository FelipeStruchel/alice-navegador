import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  /** Minutos que um pedido de confirmação espera pelo Felipe antes de vencer. */
  confirmacaoMin: number;
  extensao: OpcoesExtensao;
};

/** Modo extensão: a Alice entra no Chrome do dia a dia do Felipe pela extensão do Playwright. */
export type OpcoesExtensao = {
  /** Pasta do perfil dentro do Chrome (Default, Profile 1...). */
  perfil?: string;
  /** Cor do grupo de abas "Alice": blue, red, yellow, green, pink, purple, cyan ou orange. */
  cor: string;
  /** Segundos esperando o Felipe aprovar a conexão na página da extensão. */
  esperaS: number;
  /** No WSL, roda o Playwright MCP no Node do Windows (onde estão o Chrome e a extensão). Padrão: sim no WSL. */
  motorNoWindows?: boolean;
};

let perfilCache: string | undefined;
function perfilPadrao(): string {
  perfilCache ??= calcularPerfil();
  return perfilCache;
}
function calcularPerfil(): string {
  // Como peça da Alice, o perfil mora nos dados da peça (ALICE_NAV_PERFIL, escrito pelo manifesto).
  if (process.env.ALICE_NAV_PERFIL) return process.env.ALICE_NAV_PERFIL;
  if (process.env.WSL_DISTRO_NAME) {
    const la = execFileSync('cmd.exe', ['/c', 'echo %LOCALAPPDATA%'], { encoding: 'utf8', cwd: '/mnt/c' }).trim();
    return `${la}\\AliceNavegador\\perfil`;
  }
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? homedir(), 'AliceNavegador', 'perfil');
  if (process.platform === 'darwin')
    return join(homedir(), 'Library', 'Application Support', 'alice-navegador', 'perfil');
  return join(homedir(), '.local', 'share', 'alice-navegador', 'perfil');
}

/** Portas escolhidas pela Alice quando o navegador roda como peça (elas mandam sobre o config.json). */
function portasDoAmbiente(): Partial<Pick<Config, 'porta' | 'controle' | 'mcpHttp'>> {
  const out: Partial<Pick<Config, 'porta' | 'controle' | 'mcpHttp'>> = {};
  const ler = (v: string | undefined) => (v && /^\d{1,5}$/.test(v) ? Number(v) : undefined);
  const porta = ler(process.env.ALICE_NAV_PORTA);
  const controle = ler(process.env.ALICE_NAV_CONTROLE);
  const mcpHttp = ler(process.env.ALICE_NAV_MCP_HTTP);
  if (porta) out.porta = porta;
  if (controle) out.controle = controle;
  if (mcpHttp) out.mcpHttp = mcpHttp;
  return out;
}

/** Lida a cada uso: o Felipe edita sites.json e vale na próxima ação. */
export function lerConfig(): Config {
  const f = join(PASTA, 'config.json');
  const salvo = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  return {
    sites: {},
    porta: 9333,
    controle: 7421,
    mcpHttp: 7422,
    modo: 'cdp',
    confirmacaoMin: 10,
    ...salvo,
    ...portasDoAmbiente(),
    perfil: process.env.ALICE_NAV_PERFIL ?? salvo.perfil ?? perfilPadrao(),
    extensao: { cor: 'purple', esperaS: 120, ...salvo.extensao },
  };
}

const NIVEIS = ['bloqueado', 'leitura', 'confirmar', 'livre'] as const;
const CORES = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'] as const;
const RE_DOMINIO = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export type MudancaConfig = {
  modo?: 'cdp' | 'extensao';
  /** nível por domínio; null tira o domínio da lista (volta ao padrão: só leitura) */
  sites?: Record<string, (typeof NIVEIS)[number] | null>;
  extensao?: { perfil?: string; cor?: string };
};

/**
 * Muda o config.json pelo canal de controle (o painel do app). Só modo, níveis por site e o visual da extensão;
 * portas, perfil e o resto continuam só no arquivo. Bancos e cofres de senha não saem de bloqueado.
 * Devolve o que mudou, ou o motivo da recusa.
 */
export function mudarConfig(
  m: MudancaConfig,
  sempreBloqueado: (d: string) => boolean,
): { ok: true } | { erro: string } {
  const f = join(PASTA, 'config.json');
  const salvo = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  if (m.modo !== undefined) {
    if (m.modo !== 'cdp' && m.modo !== 'extensao') return { erro: 'modo inválido' };
    salvo.modo = m.modo;
  }
  if (m.sites !== undefined) {
    if (typeof m.sites !== 'object' || m.sites === null) return { erro: 'sites inválido' };
    const sites = { ...(salvo.sites ?? {}) };
    for (const [bruto, nivel] of Object.entries(m.sites)) {
      const d = bruto
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./, '');
      if (!RE_DOMINIO.test(d)) return { erro: `domínio inválido: ${bruto}` };
      if (nivel === null) {
        delete sites[d];
        continue;
      }
      if (!NIVEIS.includes(nivel)) return { erro: `nível inválido: ${nivel}` };
      if (sempreBloqueado(d) && nivel !== 'bloqueado') return { erro: `${d} fica sempre bloqueado` };
      sites[d] = nivel;
    }
    salvo.sites = sites;
  }
  if (m.extensao !== undefined) {
    const x = { ...(salvo.extensao ?? {}) };
    if (m.extensao.cor !== undefined) {
      if (!CORES.includes(m.extensao.cor as any)) return { erro: 'cor inválida' };
      x.cor = m.extensao.cor;
    }
    if (m.extensao.perfil !== undefined) {
      if (!/^(Default|Profile \d{1,3})$/.test(m.extensao.perfil)) return { erro: 'perfil inválido' };
      x.perfil = m.extensao.perfil;
    }
    salvo.extensao = x;
  }
  mkdirSync(PASTA, { recursive: true, mode: 0o700 });
  const tmp = `${f}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(salvo, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, f);
  return { ok: true };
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

/**
 * Token da extensão do Playwright (página "Manage clients" da extensão). Opcional: sem ele, cada conexão
 * abre a página da extensão no Chrome e o Felipe aprova ali, escolhendo as abas. Nunca é gerado aqui.
 * Vem de PLAYWRIGHT_MCP_EXTENSION_TOKEN ou de extensao.token na pasta de config (modo 0600).
 */
export function tokenExtensao(): string | undefined {
  const doAmbiente = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN?.trim();
  if (doAmbiente) return doAmbiente;
  const f = join(PASTA, 'extensao.token');
  return existsSync(f) ? readFileSync(f, 'utf8').trim() || undefined : undefined;
}

function tokenDoArquivo(nome: string): string {
  mkdirSync(PASTA, { recursive: true, mode: 0o700 });
  const f = join(PASTA, nome);
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 });
  return readFileSync(f, 'utf8').trim();
}
