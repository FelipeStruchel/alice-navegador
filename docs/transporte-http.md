# Transporte MCP por HTTP local

O gateway fala MCP por **stdio** (padrão, a Alice inicia o processo) ou por **Streamable HTTP** local,
para quando a Alice (ou outro cliente) quer se ligar a um gateway que já está rodando.

## Subir

    node src/servidor.ts                 # só stdio (como antes)
    node src/servidor.ts --http          # só HTTP em http://127.0.0.1:7422/mcp
    node src/servidor.ts --http --stdio  # os dois no mesmo processo, com o mesmo estado

A porta vem de `mcpHttp` no `config.json` (padrão 7422). O processo escreve no stderr onde está escutando.

## Token

- O cliente manda `Authorization: Bearer <token do MCP>`.
- O token vem de `ALICE_NAV_MCP_TOKEN` ou, sem ela, de `mcp.token` na pasta de config
  (`~/.config/alice-navegador/` ou `ALICE_NAV_CONFIG`). Na primeira subida o arquivo é gerado com 64 caracteres hex, modo 0600.
- **É outro token, não o `admin.token` do canal de controle.** O servidor se recusa a subir se os dois forem iguais
  ou se o do MCP tiver menos de 32 caracteres. O `admin.token` não abre o `/mcp`, e o token do MCP não abre o controle.
  Assim o modelo usa as 15 ações, mas confirmar, negar, devolver hand-off e Parar ficam só com o núcleo.
- Nunca vai para o repositório (`*.token` está no `.gitignore`).

## Proteções

- Escuta só em `127.0.0.1` (pelo IP de rede da máquina a conexão é recusada).
- `Host` precisa ser `127.0.0.1:<porta>` ou `localhost:<porta>`; qualquer pedido com `Origin` (página de navegador) leva 403.
  Isso fecha DNS rebinding e impede que um site aberto no Chrome tente falar com o gateway.
- Corpo limitado a 1 MB; no máximo 16 sessões MCP abertas. Cada cliente ganha a sua sessão,
  mas todas dividem o mesmo Gateway (abas, pendentes, hand-offs e Parar são um só estado).

## Exemplo de cliente (Node)

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const c = new Client({ name: 'alice', version: '0' });
await c.connect(
  new StreamableHTTPClientTransport(new URL('http://127.0.0.1:7422/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${process.env.ALICE_NAV_MCP_TOKEN}` } },
  }),
);
```

## WSL e Windows

O gateway roda no WSL. Com a rede NAT padrão do WSL2, `127.0.0.1:7422` do WSL **não** é o loopback do Windows:
um cliente que rode no próprio WSL alcança, um processo do Windows não (o Windows encaminha `localhost` para o WSL
em alguns casos, mas não conte com isso). Se a Alice rodar fora do WSL, use stdio ou teste antes.
