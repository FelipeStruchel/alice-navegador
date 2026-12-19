import { execFileSync, spawn } from 'node:child_process';
import net from 'node:net';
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
    const p = spawn(
      o.chromeExe ?? 'google-chrome',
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
