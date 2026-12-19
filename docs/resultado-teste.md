# Resultado do teste do motor (18-19/12/2026)

Configuração testada: Chrome 158 do Windows lançado com perfil próprio da Alice
(`%LOCALAPPDATA%\AliceNavegador\perfil`) e `--remote-debugging-port=9333`; Playwright MCP
(`@playwright/mcp@latest --cdp-endpoint`) como motor; cliente MCP em Node (teste/rodar.mjs) no WSL,
com relay de porta (ponte/relay-windows.mjs no Node do Windows + socat no WSL).

Passou:

- 25 ferramentas expostas; `browser_tabs` lista, cria e seleciona abas.
- Abrir aba nova, navegar, alternar entre 3 abas: ok.
- `browser_snapshot` devolve árvore de acessibilidade com refs (`e13`); `browser_click` por ref
  seguiu um link (abriu aba nova, que o motor passou a controlar).
- Nesta versão o parâmetro do clique é `target` (não `ref`).

Não testado ainda (precisa do Felipe):

- Modo extensão (anexar ao Chrome normal dele, com Allow): a pergunta do doc sobre abas novas
  continua aberta para esse caminho. A documentação diz que abre abas próprias num grupo da sessão.
- Segundo modelo (só Claude via script MCP foi exercitado; o contrato é MCP puro).
- Sites logados: o perfil da Alice está vazio até o Felipe logar via hand_off.

Conclusão parcial: o caminho "Chrome com perfil da Alice + porta de debug" funciona e dá controle total de
abas. O motor da Alice no modo lançado é Playwright MCP por CDP. A decisão Playwright MCP x Browser MCP só
importa para o modo "anexar ao Chrome dele".

## Teste ponta a ponta do gateway (19/12/2026)

`teste/e2e.mjs` com o Chrome fechado: o gateway lançou o Chrome com o perfil da Alice, abriu aba em example.com
(`confirmar`), snapshot só interativos, clique virou `needs_confirmation`, o núcleo confirmou pelo canal de controle
(com token; sem token dá 401) e o clique seguiu. `tab_open` em app.nubank.com.br foi negado como `site_bloqueado`.
