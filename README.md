# alice-navegador

Gateway MCP "Alice Browser": as 15 ações do doc, com a política de segurança da Alice na frente do motor
(Playwright MCP). Independente da Alice; é plugado depois pelo contrato de plugins MCP.
Doc de desenho: https://claude.ai/artifact/CMorYiiRQrtzr3QuEgpR5D

## Rodar
    npm install
    npm test                 # 21 testes (política, conteúdo, gateway com motor falso)
    node src/servidor.ts     # servidor MCP em stdio (a Alice inicia este processo)
    node teste/e2e.mjs       # ponta a ponta com Chrome real (abre o perfil da Alice)

## Como funciona
- **Chrome fechado:** o gateway lança o Chrome com o perfil próprio da Alice e `--remote-debugging-port`
  (o Chrome 136+ ignora a porta no perfil padrão, por isso o perfil é separado). No WSL, uma ponte
  (`ponte/relay-windows.mjs` + encaminhador local) liga o loopback do Windows ao WSL.
- **Motor:** Playwright MCP por CDP (`modo: "cdp"`). Modo `"extensao"` (anexar ao Chrome do Felipe, com Allow) existe, mas ainda não foi testado.
- **Config:** `~/.config/alice-navegador/config.json` (ou `ALICE_NAV_CONFIG`): `{ "sites": {"github.com": "confirmar"}, "porta": 9333, "controle": 7421 }`.
  Níveis: `bloqueado`, `leitura` (padrão fora da lista), `confirmar`, `livre`.
- **Só o núcleo confirma:** `127.0.0.1:7421` com `Authorization: Bearer <admin.token>`:
  `GET /pendentes`, `POST /confirmar/:id`, `/negar/:id`, `/devolvido/:id` (hand-off), `/parar`, `/retomar`.
  Não é ferramenta MCP, então o modelo não enxerga.
- **Log:** `logs/acoes.jsonl` na pasta de config (nunca grava o que foi digitado).

## Regras implementadas
sites com níveis e checagem pós-ação (redirecionamento para site bloqueado limpa a aba) · confirmação antes de
escrita em `confirmar`, e sempre para enviar/comprar/postar/excluir · senha, cartão e código recusados (inspeção do campo; falha fechada) ·
conteúdo da página embrulhado como não confiável · texto de um site não é digitado em outro sem confirmação ·
só abas do grupo da Alice · ref só do último snapshot (seletor nunca passa) · rotina só lê · botão Parar.

## Pendente
Transporte HTTP local com token (hoje só stdio) · modo extensão testado · segundo modelo no teste · login do Felipe no perfil da Alice ·
integração com confirmação no app/WhatsApp (fatia do núcleo).
