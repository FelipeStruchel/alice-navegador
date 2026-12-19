import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { join } from 'node:path';
import { Gateway } from './gateway.ts';
import { criarServidorMcp } from './ferramentas.ts';
import { garantirNavegador } from './chrome.ts';
import { conectarMotor } from './motor.ts';
import { lerConfig, PASTA, tokenAdmin } from './config.ts';
import { criarLog } from './log.ts';
import { iniciarControle } from './controle.ts';
import type { Motor } from './gateway.ts';

const cfg0 = lerConfig();
const stderr = (m: string) => process.stderr.write(`[alice-browser] ${m}\n`);

// O motor sobe sob demanda, na primeira ação: o plugin só pesa quando a tarefa precisa do navegador.
let parar: (() => void) | undefined;
let motorPronto: Promise<Motor> | undefined;
function motor(): Promise<Motor> {
  return (motorPronto ??= (async () => {
    if (cfg0.modo === 'extensao') {
      const m = await conectarMotor({ modo: 'extensao', token: process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN });
      return m;
    }
    const nav = await garantirNavegador({ porta: cfg0.porta, perfil: cfg0.perfil, logar: stderr });
    parar = nav.parar;
    return conectarMotor({ modo: 'cdp', cdp: nav.cdp });
  })().catch((e) => { motorPronto = undefined; throw e; }));
}
const motorPreguicoso: Motor = { chamar: async (f, a) => (await motor()).chamar(f, a) };

const g = new Gateway({
  motor: motorPreguicoso, config: lerConfig, abasIniciaisSaoDela: cfg0.modo === 'cdp', rotina: cfg0.rotina,
  log: criarLog(join(PASTA, 'logs', 'acoes.jsonl')),
});

const s = criarServidorMcp(g);

const ctl = await iniciarControle(g, cfg0.controle, tokenAdmin());
stderr(`controle em 127.0.0.1:${cfg0.controle}; log em ${join(PASTA, 'logs', 'acoes.jsonl')}`);
const sair = () => { ctl.close(); parar?.(); process.exit(0); };
process.on('SIGINT', sair); process.on('SIGTERM', sair);
await s.connect(new StdioServerTransport());
