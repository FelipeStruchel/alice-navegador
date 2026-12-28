import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepararPerfil } from './perfil.ts';

export type OpcoesChrome = {
  porta: number;
  /** Pasta do perfil da Alice (caminho do Windows no WSL, ou do Linux). */
  perfil: string;
  chromeExe?: string;
  logar?: (msg: string) => void;
};

const emWsl = !!process.env.WSL_DISTRO_NAME;
const CHROME_WIN = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type NomeNavegador = 'Chrome' | 'Chromium' | 'Edge';
export type ChromeAchado =
  { exe: string; nome: NomeNavegador; edge?: string | null } | { exe: null; edge: string | null };

/**
 * Acha o Chrome deste computador, pelo jeito de cada sistema, sem caminho fixo: no Windows nas pastas de
 * programas da máquina e do usuário, no Mac em Aplicativos (do sistema e do usuário), no Linux pelo PATH.
 * Diz também onde está o Edge, quando há: com ``ALICE_NAV_NAVEGADOR=edge`` (você escolheu o Edge na tela
 * "Falta o Chrome"), a Alice usa o Edge, com um perfil só dela, do mesmo jeito.
 */
export function acharChrome(
  plataforma: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  existe: (p: string) => boolean = existsSync,
): ChromeAchado {
  if (env.ALICE_NAV_CHROME && existe(env.ALICE_NAV_CHROME)) return { exe: env.ALICE_NAV_CHROME, nome: 'Chrome' };
  const candidatos: Array<[string, 'Chrome' | 'Chromium']> = [];
  let edge: string[] = [];
  if (plataforma === 'win32') {
    const raizes = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean) as string[];
    for (const r of raizes) candidatos.push([join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), 'Chrome']);
    edge = raizes.map((r) => join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  } else if (plataforma === 'darwin') {
    for (const r of ['/Applications', join(env.HOME ?? '', 'Applications')]) {
      candidatos.push([join(r, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'), 'Chrome']);
      candidatos.push([join(r, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'), 'Chromium']);
    }
    edge = ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
  } else {
    const pastas = (env.PATH ?? '').split(delimiter).filter(Boolean);
    for (const nome of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      for (const p of pastas) candidatos.push([join(p, nome), nome.startsWith('google') ? 'Chrome' : 'Chromium']);
    }
    edge = pastas.map((p) => join(p, 'microsoft-edge'));
  }
  const oEdge = edge.find((e) => existe(e)) ?? null;
  if (env.ALICE_NAV_NAVEGADOR === 'edge' && oEdge) return { exe: oEdge, nome: 'Edge', edge: oEdge };
  for (const [exe, nome] of candidatos) if (existe(exe)) return { exe, nome, edge: oEdge };
  return { exe: null, edge: oEdge };
}

/** O que a tela de Conectores precisa saber, sem caminhos: se há um navegador para usar e se há um Edge. */
export function situacaoDoChrome(achado: ChromeAchado = acharChrome()): {
  achado: boolean;
  nome: NomeNavegador | null;
  edge: boolean;
} {
  return { achado: achado.exe !== null, nome: achado.exe ? achado.nome : null, edge: !!achado.edge };
}

/**
 * Abre uma aba em branco e fecha, pela porta de debug: o teste do fim de "Ligar o navegador". Só serve ao perfil
 * da Alice (no modo Seu Chrome quem abre é a extensão).
 */
export async function testarPagina(cdp: string): Promise<void> {
  const r = await fetch(`${cdp}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`navegador_indisponivel: o Chrome não abriu a página (${r.status})`);
  const aba = (await r.json()) as { id?: string };
  if (!aba.id) throw new Error('navegador_indisponivel: o Chrome abriu a página sem dizer qual');
  const f = await fetch(`${cdp}/json/close/${encodeURIComponent(aba.id)}`, { signal: AbortSignal.timeout(10_000) });
  if (!f.ok) throw new Error(`navegador_indisponivel: o Chrome não fechou a página (${f.status})`);
}

async function cdpVivo(porta: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${porta}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

function ipDoWindows(): string {
  const saida = execFileSync('ip', ['route', 'show', 'default'], { encoding: 'utf8' });
  const ip = /via (\d+\.\d+\.\d+\.\d+)/.exec(saida)?.[1];
  if (!ip) throw new Error('Não achei o IP do Windows no WSL');
  return ip;
}

/** Encaminha 127.0.0.1:porta (WSL) -> ip do Windows:porta (onde roda o relay). */
function abrirEncaminhador(porta: number, destino: string): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer((c) => {
      const u = net.connect(porta, destino);
      c.pipe(u).pipe(c);
      const fim = () => {
        c.destroy();
        u.destroy();
      };
      c.on('error', fim);
      u.on('error', fim);
    });
    srv.once('error', reject);
    srv.listen(porta, '127.0.0.1', () => resolve(srv));
  });
}

export type Navegador = { cdp: string; origem: 'ja-aberto' | 'lancado'; parar: () => void };

/**
 * Garante um Chrome com porta de debug no perfil da Alice. Se não há instância, lança.
 * Nunca toca no perfil padrão do Felipe (o Chrome 136+ ignora a porta nele de qualquer forma).
 */
export async function garantirNavegador(o: OpcoesChrome): Promise<Navegador> {
  const log = o.logar ?? (() => {});
  const cdp = `http://127.0.0.1:${o.porta}`;
  const limpar: Array<() => void> = [];
  const parar = () =>
    limpar.forEach((f) => {
      try {
        f();
      } catch {
        /* já encerrado */
      }
    });

  if (emWsl) {
    // WSL: o Chrome escuta no loopback do Windows; ponte = relay (Node do Windows) + encaminhador aqui.
    const winIp = ipDoWindows();
    if (!(await cdpVivo(o.porta))) {
      await lancarWindows(o, log);
    }
    const relayPath = fileURLToPath(new URL('../ponte/relay-windows.mjs', import.meta.url));
    const relayWin = execFileSync('wslpath', ['-w', relayPath], { encoding: 'utf8' }).trim();
    const relay = spawn('node.exe', [relayWin, winIp, String(o.porta)], { stdio: 'ignore' });
    limpar.push(() => relay.kill());
    await sleep(800);
    const enc = await abrirEncaminhador(o.porta, winIp);
    limpar.push(() => enc.close());
  } else if (!(await cdpVivo(o.porta))) {
    semSenhaSalva(o.perfil, log);
    const achado = o.chromeExe ? { exe: o.chromeExe } : acharChrome();
    if (!achado.exe) throw new Error('chrome_ausente: o Google Chrome não está instalado neste computador');
    const p = spawn(
      achado.exe,
      [
        `--user-data-dir=${o.perfil}`,
        `--remote-debugging-port=${o.porta}`,
        '--no-first-run',
        '--no-default-browser-check',
        'about:blank',
      ],
      { detached: true, stdio: 'ignore' },
    );
    p.unref();
  }

  for (let i = 0; i < 30; i++) {
    if (await cdpVivo(o.porta)) return { cdp, origem: 'lancado', parar };
    await sleep(500);
  }
  parar();
  throw new Error('navegador_indisponivel: o Chrome da Alice não respondeu na porta de debug');
}

/** O perfil da Alice nunca guarda senha: ajusta as preferências antes de cada abertura. */
function semSenhaSalva(perfil: string, log: (m: string) => void) {
  const pasta = emWsl ? execFileSync('wslpath', ['-u', perfil], { encoding: 'utf8' }).trim() : perfil;
  const r = prepararPerfil(pasta);
  if (r === 'ilegivel') log('Preferences do perfil da Alice ilegível: não consegui desligar o salvamento de senha');
}

async function lancarWindows(o: OpcoesChrome, log: (m: string) => void) {
  log(`Chrome fechado: lançando com perfil ${o.perfil} e porta ${o.porta}`);
  semSenhaSalva(o.perfil, log);
  const args = [
    `--user-data-dir=${o.perfil}`,
    `--remote-debugging-port=${o.porta}`,
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ]
    .map((a) => `"${a}"`)
    .join(',');
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Start-Process "${o.chromeExe ?? CHROME_WIN}" -ArgumentList ${args}`,
  ]);
}
