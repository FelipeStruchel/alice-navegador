import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { OpcoesExtensao } from './config.ts';
import type { Motor, RespostaMotor } from './gateway.ts';

/** Versão fixa do Playwright MCP: os nomes de parâmetros mudam entre versões (ex.: `ref` virou `target`). */
export const VERSAO_PLAYWRIGHT_MCP = '0.0.88';

export type OpcoesMotor =
  { modo: 'cdp'; cdp: string } | { modo: 'extensao'; token?: string; extensao: OpcoesExtensao; emWsl?: boolean };

/**
 * Valem nos dois modos. --no-webmcp: ferramentas que a própria página registra ficam de fora (a página não
 * ganha voz no motor). --codegen none: o motor não devolve o código que rodou, que repetiria o que foi
 * digitado, inclusive a senha de um login preenchido pelo app.
 */
const FLAGS_SEMPRE = ['--no-webmcp', '--codegen', 'none'];

export type Comando = { command: string; args: string[]; env: Record<string, string>; cwd?: string };

/** Caminho do cli.js do Playwright MCP instalado neste projeto (a versão de package-lock.json). */
function cliLocal(): string {
  const req = createRequire(import.meta.url);
  return join(dirname(req.resolve('@playwright/mcp/package.json')), 'cli.js');
}

/**
 * Monta o processo do motor. Separado da conexão para dar para testar sem Chrome.
 *
 * Modo extensão: o Playwright MCP abre a página da extensão no Chrome do Felipe e espera a conexão.
 * As abas da Alice ficam num grupo próprio ("Alice"), e o Playwright só enxerga as abas desse grupo:
 * as que ele escolher na página de aprovação e as que a Alice abrir. O token é opcional; sem ele,
 * cada conexão pede aprovação na página da extensão. Ele vai pelo ambiente, nunca pela linha de comando.
 *
 * No WSL o Chrome é o do Windows. O motor roda então no Node do Windows (via cmd.exe), para abrir o Chrome
 * e escutar a extensão no loopback do próprio Windows; o stdio do MCP atravessa o interop sem rede.
 */
export function comandoMotor(o: OpcoesMotor, ambiente: NodeJS.ProcessEnv = process.env): Comando {
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(ambiente).filter((p): p is [string, string] => p[1] !== undefined),
  );
  delete env.PLAYWRIGHT_MCP_EXTENSION_TOKEN; // só passa adiante o token que o gateway escolheu
  if (o.modo === 'cdp') {
    return { command: process.execPath, args: [cliLocal(), '--cdp-endpoint', o.cdp, ...FLAGS_SEMPRE], env };
  }
  const x = o.extensao;
  const flags = [
    '--extension',
    '--session-name',
    'Alice',
    '--session-color',
    x.cor,
    '--cdp-timeout',
    String(Math.round(x.esperaS * 1000)),
    ...FLAGS_SEMPRE,
    ...(x.perfil ? ['--profile-dir-name', x.perfil] : []),
  ];
  if (o.token) env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = o.token;
  const noWindows = x.motorNoWindows ?? !!o.emWsl;
  if (!noWindows) return { command: process.execPath, args: [cliLocal(), ...flags], env };
  if (o.token) env.WSLENV = [env.WSLENV, 'PLAYWRIGHT_MCP_EXTENSION_TOKEN'].filter(Boolean).join(':');
  return {
    command: 'cmd.exe',
    args: ['/c', 'npx.cmd', '--yes', `@playwright/mcp@${VERSAO_PLAYWRIGHT_MCP}`, ...flags],
    env,
    cwd: '/mnt/c', // cmd.exe não aceita pasta UNC (\\wsl$) como diretório atual
  };
}

export type MotorConectado = Motor & { fechar: () => Promise<void>; vivo: () => boolean };

/** Cliente MCP do Playwright MCP. Trocar de motor = trocar este arquivo; o resto do gateway não muda. */
export async function conectarMotor(o: OpcoesMotor, aoCair?: () => void): Promise<MotorConectado> {
  const cmd = comandoMotor(o);
  // A primeira chamada no modo extensão espera o Felipe aprovar no Chrome; o padrão do SDK (60 s) não basta.
  const timeout = o.modo === 'extensao' ? o.extensao.esperaS * 1000 + 60_000 : 120_000;
  const c = new Client({ name: 'alice-browser', version: '0.2.0' });
  let vivo = true;
  c.onclose = () => {
    if (!vivo) return;
    vivo = false;
    aoCair?.();
  };
  await c.connect(new StdioClientTransport({ ...cmd, stderr: 'ignore' }));
  return {
    async chamar(ferramenta, a): Promise<RespostaMotor> {
      if (!vivo) throw new Error('navegador_indisponivel: o motor caiu');
      const r: any = await c.callTool({ name: ferramenta, arguments: a }, undefined, { timeout });
      const partes: any[] = r.content ?? [];
      return {
        texto: partes
          .filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('\n'),
        imagens: partes.filter((p) => p.type === 'image').map((p) => ({ data: p.data, mimeType: p.mimeType })),
        erro: !!r.isError,
      };
    },
    vivo: () => vivo,
    fechar: async () => {
      vivo = false;
      await c.close();
    },
  };
}
