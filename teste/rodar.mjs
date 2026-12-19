// Teste do motor: Playwright MCP -> Chrome via CDP (perfil da Alice). Uso: node teste/rodar.mjs <cdp-url>
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cdp = process.argv[2] ?? 'http://127.0.0.1:9333';
const c = new Client({ name: 'teste-motor', version: '0' });
await c.connect(
  new StdioClientTransport({ command: 'npx', args: ['-y', '@playwright/mcp@latest', '--cdp-endpoint', cdp] }),
);
const tools = (await c.listTools()).tools.map((t) => t.name);
console.log('ferramentas:', tools.length, tools.filter((n) => /tab|snapshot|click/.test(n)).join(','));
const call = async (name, args = {}) => {
  const r = await c.callTool({ name, arguments: args });
  const t = r.content.map((x) => x.text ?? `[${x.type}]`).join('\n');
  console.log(`\n### ${name} ${JSON.stringify(args)}${r.isError ? ' ERRO' : ''}\n${t.slice(0, 700)}`);
  return t;
};
await call('browser_tabs', { action: 'list' });
await call('browser_tabs', { action: 'new' });
await call('browser_navigate', { url: 'https://example.com' });
const snap = await call('browser_snapshot');
const ref = /link "[^"]*"[^\n]*\[ref=(e\d+)\]/.exec(snap)?.[1];
console.log('ref do link:', ref);
if (ref) await call('browser_click', { element: 'link', target: ref });
await call('browser_tabs', { action: 'new' });
await call('browser_navigate', { url: 'https://example.org' });
await call('browser_tabs', { action: 'list' });
await call('browser_tabs', { action: 'select', index: 1 });
await call('browser_snapshot');
await c.close();
