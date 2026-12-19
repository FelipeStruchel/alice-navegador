import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const c = new Client({ name: 'e2e', version: '0' });
await c.connect(
  new StdioClientTransport({ command: 'node', args: ['src/servidor.ts'], env: process.env, stderr: 'inherit' }),
);
console.log('ferramentas:', (await c.listTools()).tools.map((t) => t.name).join(' '));
const call = async (n, a = {}) => {
  const r = await c.callTool({ name: n, arguments: a });
  const t = r.content[0].text;
  console.log(`\n# ${n} ${JSON.stringify(a)}${r.isError ? ' [erro]' : ''}\n${t.slice(0, 500)}`);
  return JSON.parse(t);
};
const tok = readFileSync(`${process.env.ALICE_NAV_CONFIG}/admin.token`, 'utf8').trim();
const ctl = (p) =>
  fetch(`http://127.0.0.1:7421${p}`, { method: 'POST', headers: { authorization: `Bearer ${tok}` } }).then((r) =>
    r.json(),
  );
const _t0 = await call('tabs_list');
const o = await call('tab_open', { url: 'https://example.com' });
const s = await call('snapshot', { aba: o.aba, so_interativos: true });
const ref = /link[^\n]*\[ref=(e\d+)\]/.exec(s.conteudo)?.[1];
const pend = await call('click', { aba: o.aba, ref });
if (pend.status === 'needs_confirmation') {
  console.log('\n# núcleo confirma:');
  console.log(JSON.stringify(await ctl(`/confirmar/${pend.id}`)).slice(0, 300));
}
await call('tab_open', { url: 'https://app.nubank.com.br' });
console.log('sem token ->', (await fetch('http://127.0.0.1:7421/pendentes')).status);
await call('tabs_list');
await c.close();
