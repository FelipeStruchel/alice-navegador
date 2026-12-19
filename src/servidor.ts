import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { garantirNavegador } from './chrome.ts';
import { lerConfig, PASTA, tokenAdmin, tokenMcp } from './config.ts';
import { iniciarControle } from './controle.ts';
import { criarServidorMcp } from './ferramentas.ts';
import type { Motor } from './gateway.ts';
import { Gateway } from './gateway.ts';
import { iniciarHttp, type ServidorHttp } from './http.ts';
import { criarLog } from './log.ts';
import { conectarMotor } from './motor.ts';

const cfg0 = lerConfig();
// Transportes: sem flag = só stdio (como sempre). --http = só HTTP local. --http --stdio = os dois no mesmo processo.
const argv = process.argv.slice(2);
const usarHttp = argv.includes('--http');
const usarStdio = !usarHttp || argv.includes('--stdio');
const stderr = (m: string) => process.stderr.write(`[alice-browser] ${m}\n`);

// O motor sobe sob demanda, na primeira ação: o plugin só pesa quando a tarefa precisa do navegador.
let parar: (() => void) | undefined;
let motorPronto: Promise<Motor> | undefined;
function motor(): Promise<Motor> {
  motorPronto ??= (async () => {
    if (cfg0.modo === 'extensao') {
      const m = await conectarMotor({ modo: 'extensao', token: process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN });
      return m;
    }
    const nav = await garantirNavegador({ porta: cfg0.porta, perfil: cfg0.perfil, logar: stderr });
    parar = nav.parar;
    return conectarMotor({ modo: 'cdp', cdp: nav.cdp });
  })().catch((e) => {
    motorPronto = undefined;
    throw e;
  });
  return motorPronto;
}
const motorPreguicoso: Motor = { chamar: async (f, a) => (await motor()).chamar(f, a) };

const g = new Gateway({
  motor: motorPreguicoso,
  config: lerConfig,
  abasIniciaisSaoDela: cfg0.modo === 'cdp',
  rotina: cfg0.rotina,
  log: criarLog(join(PASTA, 'logs', 'acoes.jsonl')),
});

const admin = tokenAdmin();
const ctl = await iniciarControle(g, cfg0.controle, admin);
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
