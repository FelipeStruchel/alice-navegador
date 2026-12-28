import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { acharChrome, garantirNavegador, situacaoDoChrome, testarPagina } from './chrome.ts';
import { lerConfig, mudarConfig, PASTA, tokenAdmin, tokenExtensao, tokenMcp } from './config.ts';
import { iniciarControle } from './controle.ts';
import { criarServidorMcp } from './ferramentas.ts';
import type { Motor } from './gateway.ts';
import { Gateway } from './gateway.ts';
import { iniciarHttp, type ServidorHttp } from './http.ts';
import { criarLog } from './log.ts';
import { Logins } from './logins.ts';
import { conectarMotor, type MotorConectado } from './motor.ts';
import { BLOQUEADOS_PADRAO, sempreBloqueado } from './politica.ts';

const cfg0 = lerConfig();
// Transportes: sem flag = só stdio (como sempre). --http = só HTTP local. --http --stdio = os dois no mesmo processo.
const argv = process.argv.slice(2);
const usarHttp = argv.includes('--http');
const usarStdio = !usarHttp || argv.includes('--stdio');
const stderr = (m: string) => process.stderr.write(`[alice-browser] ${m}\n`);

// O motor sobe sob demanda, na primeira ação: o plugin só pesa quando a tarefa precisa do navegador.
// Se ele cair (Chrome fechado, extensão desconectada), a próxima ação sobe de novo, com abas e pedidos zerados.
let parar: (() => void) | undefined;
let motorPronto: Promise<Motor> | undefined;
let motorAtual: MotorConectado | undefined;
let anunciado = false;
const logins = new Logins(join(PASTA, 'logins.json'));
const NAVEGADOR_FORA =
  /browser has been closed|Browser closed|browser.{0,40}disconnected|ECONNREFUSED|did not connect|Extension not found/i;

const g = new Gateway({
  motor: {
    async chamar(f, a) {
      const r = await (await motor()).chamar(f, a);
      if (r.erro && NAVEGADOR_FORA.test(r.texto)) {
        caiu('o navegador fechou ou desconectou');
        throw new Error(`navegador_indisponivel: ${r.texto.slice(0, 300)}`);
      }
      if (!anunciado) {
        anunciado = true; // primeira resposta do Chrome nesta conexão (no modo extensão, depois da aprovação)
        g.emitir({ tipo: 'navegador', estado: 'conectado' });
      }
      return r;
    },
  },
  config: lerConfig,
  // CDP: o perfil é só da Alice, toda aba é dela. Extensão: o Playwright só enxerga o grupo "Alice"
  // (abas que o Felipe escolheu na página de aprovação e as que ela abrir), nunca o resto do Chrome dele.
  abasIniciaisSaoDela: true,
  rotina: cfg0.rotina,
  confirmacaoMin: cfg0.confirmacaoMin,
  aoLogin: (d) => logins.registrar(d),
  log: criarLog(join(PASTA, 'logs', 'acoes.jsonl')),
});

function caiu(motivo: string) {
  motorPronto = undefined;
  const velho = motorAtual;
  motorAtual = undefined;
  anunciado = false;
  velho?.fechar().catch(() => {});
  parar?.();
  parar = undefined;
  g.reiniciar(motivo);
  g.emitir({ tipo: 'navegador', estado: 'desconectado', motivo });
  stderr(`motor caiu: ${motivo}`);
}

function motor(): Promise<Motor> {
  motorPronto ??= (async () => {
    const cfg = lerConfig();
    let m: MotorConectado;
    if (cfg.modo === 'extensao') {
      const token = tokenExtensao();
      if (!token) {
        g.emitir({
          tipo: 'navegador',
          estado: 'conectando',
          motivo: 'Aprove a conexão da Alice na página da extensão, no seu Chrome.',
        });
      }
      m = await conectarMotor(
        { modo: 'extensao', token, extensao: cfg.extensao, emWsl: !!process.env.WSL_DISTRO_NAME },
        () => caiu('o navegador desconectou'),
      );
    } else {
      const nav = await garantirNavegador({ porta: cfg.porta, perfil: cfg.perfil, logar: stderr });
      parar = nav.parar;
      m = await conectarMotor({ modo: 'cdp', cdp: nav.cdp }, () => caiu('o Chrome da Alice fechou'));
    }
    motorAtual = m;
    return m;
  })().catch((e) => {
    motorPronto = undefined;
    throw e;
  });
  return motorPronto;
}

const admin = tokenAdmin();
/** O que o painel do app mostra: nunca portas, caminhos ou tokens. */
function configPublica() {
  const c = lerConfig();
  return {
    modo: c.modo,
    sites: c.sites,
    sempreBloqueados: BLOQUEADOS_PADRAO.length,
    extensao: { perfil: c.extensao.perfil ?? 'Default', cor: c.extensao.cor, comToken: !!tokenExtensao() },
  };
}
/** Abre o Chrome da Alice (se ainda não estiver aberto) e abre e fecha uma página. No modo Seu Chrome, nada a testar. */
async function testar(): Promise<{ ok: true } | { ok: false; erro: string }> {
  const cfg = lerConfig();
  if (cfg.modo === 'extensao') return { ok: true };
  try {
    const nav = await garantirNavegador({ porta: cfg.porta, perfil: cfg.perfil, logar: stderr });
    parar ??= nav.parar;
    await testarPagina(nav.cdp);
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : String(e) };
  }
}

const ctl = await iniciarControle(g, cfg0.controle, admin, {
  logins,
  modo: () => lerConfig().modo,
  chrome: () => situacaoDoChrome(acharChrome()),
  testar,
  config: {
    ler: configPublica,
    mudar: (m) => {
      const antes = lerConfig().modo;
      const r = mudarConfig(m ?? {}, sempreBloqueado);
      // trocou de modo: derruba o motor; a próxima ação sobe no modo novo
      if ('ok' in r && lerConfig().modo !== antes && motorPronto) caiu(`modo trocado para ${lerConfig().modo}`);
      return r;
    },
  },
});
const portaCtl = (ctl.address() as AddressInfo).port;
stderr(`controle em 127.0.0.1:${portaCtl}; log em ${join(PASTA, 'logs', 'acoes.jsonl')}`);

let web: ServidorHttp | undefined;
if (usarHttp) {
  web = await iniciarHttp({
    criar: () => criarServidorMcp(g),
    porta: cfg0.mcpHttp,
    token: tokenMcp(),
    tokenControle: admin,
  });
  stderr(`MCP HTTP em http://127.0.0.1:${web.porta}/mcp (Authorization: Bearer <token do MCP>)`);
}
const sair = async () => {
  ctl.close();
  await web?.fechar();
  parar?.();
  process.exit(0);
};
process.on('SIGINT', sair);
process.on('SIGTERM', sair);
if (usarStdio) await criarServidorMcp(g).connect(new StdioServerTransport());
