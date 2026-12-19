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
