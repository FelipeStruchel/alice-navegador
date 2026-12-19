import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Motor, RespostaMotor } from './gateway.ts';

export type OpcoesMotor = { modo: 'cdp'; cdp: string } | { modo: 'extensao'; token?: string };

/** Cliente MCP do Playwright MCP. Trocar de motor = trocar este arquivo; o resto do gateway não muda. */
export async function conectarMotor(o: OpcoesMotor): Promise<Motor & { fechar: () => Promise<void> }> {
  const args = ['-y', '@playwright/mcp@latest', ...(o.modo === 'cdp' ? ['--cdp-endpoint', o.cdp] : ['--extension'])];
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined),
  ) as any;
  if (o.modo === 'extensao' && o.token) env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = o.token;
  const c = new Client({ name: 'alice-browser', version: '0.1.0' });
  await c.connect(new StdioClientTransport({ command: 'npx', args, env, stderr: 'ignore' }));
  return {
    async chamar(ferramenta, a): Promise<RespostaMotor> {
      const r: any = await c.callTool({ name: ferramenta, arguments: a });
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
    fechar: () => c.close(),
  };
}
