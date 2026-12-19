# alice-navegador

Gateway MCP "Alice Browser": as 15 ações do doc, com a política de segurança da Alice na frente do motor
(Playwright MCP). Independente da Alice; é plugado depois pelo contrato de plugins MCP.
Doc de desenho: https://claude.ai/artifact/CMorYiiRQrtzr3QuEgpR5D

## Rodar
    npm install
    npm test                 # 31 testes (política, conteúdo, gateway com motor falso, HTTP, servidor)
    node src/servidor.ts     # servidor MCP em stdio (a Alice inicia este processo)
    node src/servidor.ts --http           # MCP por HTTP em 127.0.0.1:7422/mcp, com token próprio
    node src/servidor.ts --http --stdio   # os dois no mesmo processo
    node teste/e2e.mjs       # ponta a ponta com Chrome real (abre o perfil da Alice)

## Como funciona
- **Chrome fechado:** o gateway lança o Chrome com o perfil próprio da Alice e `--remote-debugging-port`
  (o Chrome 136+ ignora a porta no perfil padrão, por isso o perfil é separado). No WSL, uma ponte
  (`ponte/relay-windows.mjs` + encaminhador local) liga o loopback do Windows ao WSL.
- **Motor:** Playwright MCP por CDP (`modo: "cdp"`). Modo `"extensao"` (anexar ao Chrome do Felipe, com Allow) existe, mas ainda não foi testado.
- **Config:** `~/.config/alice-navegador/config.json` (ou `ALICE_NAV_CONFIG`): `{ "sites": {"github.com": "confirmar"}, "porta": 9333, "controle": 7421, "mcpHttp": 7422 }`.
  Níveis: `bloqueado`, `leitura` (padrão fora da lista), `confirmar`, `livre`.
- **Só o núcleo confirma:** `127.0.0.1:7421` com `Authorization: Bearer <admin.token>`:
  `GET /pendentes`, `POST /confirmar/:id`, `/negar/:id`, `/devolvido/:id` (hand-off), `/parar`, `/retomar`.
  Não é ferramenta MCP, então o modelo não enxerga.
- **MCP por HTTP:** `127.0.0.1:7422/mcp` com `Authorization: Bearer <mcp.token>` (ou `ALICE_NAV_MCP_TOKEN`).
  Token diferente do `admin.token`: o modelo chama as ações, mas não confirma. Detalhes em `docs/transporte-http.md`.
- **Log:** `logs/acoes.jsonl` na pasta de config (nunca grava o que foi digitado).

## Regras implementadas
sites com níveis e checagem pós-ação (redirecionamento para site bloqueado limpa a aba) · confirmação antes de
escrita em `confirmar`, e sempre para enviar/comprar/postar/excluir · senha, cartão e código recusados (inspeção do campo; falha fechada) ·
conteúdo da página embrulhado como não confiável · texto de um site não é digitado em outro sem confirmação ·
só abas do grupo da Alice · ref só do último snapshot (seletor nunca passa) · rotina só lê · botão Parar.

## Pendente
modo extensão testado · segundo modelo no teste · login do Felipe no perfil da Alice ·
integração com confirmação no app/WhatsApp (fatia do núcleo).
