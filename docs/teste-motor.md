# Teste do motor: Playwright MCP em modo extensão

Pergunta em aberto do doc: o modo extensão abre abas novas e trabalha em várias,
ou só na aba que o usuário escolhe? Se só na escolhida, o motor vira o Browser MCP.

## O que a documentação diz (a confirmar no teste)

- Extensão "Playwright Extension" (Chrome Web Store, id mmlmfjhmonkocbjadbfplnigmagldckm).
- Sem token: abre uma página de aprovação; o usuário escolhe um grupo de abas ou abas soltas.
  Sem escolher nada, o cliente recebe uma aba em branco nova.
- Com token (`PLAYWRIGHT_MCP_EXTENSION_TOKEN`, na página "Manage clients" da extensão):
  pula a aprovação, começa com aba em branco nova. O token é do perfil.
- O cliente alcança só abas que ele possui: escolhidas, abertas por ele, ou arrastadas ao grupo dele.
- Documentação NÃO prova isso na prática; o teste abaixo verifica.

## Passos do Felipe

1. No Chrome do dia a dia (o perfil com seus logins), instalar a extensão:
   https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm
2. Clicar no ícone da extensão, abrir "Manage clients" e copiar o valor de
   `PLAYWRIGHT_MCP_EXTENSION_TOKEN`.
3. Me passar o token por um canal seguro, ou exportar na máquina onde o teste roda:
   `export PLAYWRIGHT_MCP_EXTENSION_TOKEN=...` (nunca vai para o repositório).
4. Deixar o Chrome aberto. Abrir uma aba qualquer logada (ex.: GitHub) para o teste de "aba escolhida".

## Roteiro (teste/rodar.mjs)

A. conectar e listar abas; B. abrir aba nova pelo motor e navegar; C. snapshot e clique por ref;
D. trabalhar em duas abas alternando; E. tentar tocar numa aba do Felipe que não foi escolhida.
Resultado vai para docs/resultado-teste.md.

## Descobertas do ambiente (18/12/2026)

- O Chrome do dia a dia é o **do Windows** (158.0.8127.108, `C:\Program Files\Google\Chrome\Application\chrome.exe`).
  Este código roda no WSL2 com rede NAT.
- O remote debugging ligado pelo Felipe faz o Chrome escutar em `127.0.0.1:9222` **no Windows**.
  `/json/version` responde 404 (é o modo novo, só WebSocket, com diálogo de Allow a cada conexão).
- Do WSL, `127.0.0.1:9222` e `<ip do Windows no WSL>:9222` **não alcançam** o Chrome do Windows (escuta só em loopback do Windows).
  Opções: `networkingMode=mirrored` no `.wslconfig`, ou rodar o gateway como processo do Windows.
- Lançar o Chrome do Windows a partir do WSL funciona (testado com `Start-Process` via `powershell.exe`,
  perfil temporário e `--remote-debugging-port=9333`: subiu e respondeu `/json/version`; encerrado e apagado depois).

## Requisito novo: o agente abre o Chrome sozinho

Não confirmado ainda, e há uma tensão:

- Chrome 136+ ignora `--remote-debugging-port` quando o `--user-data-dir` é o padrão (regra de segurança do Chrome;
  não testei no perfil real para não mexer na sessão aberta do Felipe).
  Logo, "subir com o perfil dele e a porta" só funciona com um diretório de dados **separado**.
- O modo extensão do Playwright MCP e o toggle do chrome://inspect só **anexam** a um Chrome já aberto; não lançam.
  O lançamento fica por conta do gateway.
- No modo do toggle, cada conexão pede Allow (precisa dele). Num perfil separado com porta de debug não há diálogo.

Desenho candidato: o gateway tenta conectar; sem Chrome, lança `chrome.exe` com `--user-data-dir` próprio da Alice
(logado uma vez pelo Felipe, via hand_off) + `--remote-debugging-port`, espera a porta e segue.
Para o perfil normal dele, só anexar ao que já está aberto.
