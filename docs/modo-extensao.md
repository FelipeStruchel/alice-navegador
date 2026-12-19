# Modo extensão: a Alice no seu Chrome do dia a dia

No modo padrão (`cdp`) a Alice usa um Chrome com perfil só dela. No modo extensão ela entra no Chrome que
você já usa, com os seus logins, pela [extensão do Playwright](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm).
A política do gateway (níveis por site, confirmação, nunca digitar senha) vale igual nos dois modos.

## O que a Alice enxerga

- As abas dela ficam num **grupo de abas chamado "Alice"** (cor configurável, roxo por padrão).
- O Playwright só enxerga as abas desse grupo: as que você escolher na página de aprovação e as que a
  Alice abrir. O resto do seu Chrome fica de fora. Arrastar uma aba para o grupo é o jeito de emprestar.
- Ferramentas que uma página registra por conta própria (WebMCP) ficam desligadas.

## Ligar

1. Instale a extensão no perfil do Chrome que a Alice vai usar.
2. No `config.json` do gateway:

   ```json
   { "modo": "extensao", "extensao": { "perfil": "Default", "cor": "purple", "esperaS": 120 } }
   ```

   `perfil` é a pasta do perfil no Chrome (`Default`, `Profile 1`...). `esperaS` é quanto o gateway espera
   você aprovar a conexão.
3. Na primeira ação, o gateway abre a página de aprovação da extensão no Chrome. Você escolhe as abas que
   quer emprestar (ou nenhuma: ela começa numa aba em branco) e aprova. Se o tempo acabar, a ação volta
   `navegador_indisponivel` e a próxima tenta de novo.

### Com ou sem token

- **Sem token (padrão):** cada conexão pede a sua aprovação na página da extensão. O canal de controle
  avisa com o evento `navegador` / `conectando`.
- **Com token:** a conexão entra direto. O token fica na página "Manage clients" da extensão; guarde em
  `extensao.token` na pasta de config (modo 0600) ou em `PLAYWRIGHT_MCP_EXTENSION_TOKEN`. Ele vai para o
  motor pelo ambiente, nunca pela linha de comando, e nunca entra no repositório (`*.token` no `.gitignore`).

## WSL

O Chrome do dia a dia é o do Windows. A página de aprovação conversa com o motor por um WebSocket em
`127.0.0.1`, e com a rede NAT do WSL2 o loopback do Windows não é o do WSL. Por isso, no WSL, o motor
(Playwright MCP, versão fixa) roda no **Node do Windows**, chamado por `cmd.exe`; o MCP continua em stdio e
atravessa o interop sem rede. Precisa de Node instalado no Windows. Para rodar o motor no próprio WSL,
use `"motorNoWindows": false`.

## Reconexão

Se o Chrome fechar ou a extensão desconectar, o gateway derruba o motor, cancela os pedidos abertos e
esquece as abas (os ids antigos não valem mais). A próxima ação conecta de novo. O canal de controle avisa
com `navegador` / `desconectado`.

## Verificado

Com o Playwright MCP 0.0.88 de verdade e um Chrome falso que só registra os argumentos: a página de
aprovação abre com o grupo `Alice` na cor escolhida e o token, e o tempo esgotado vira
`navegador_indisponivel`. O caminho completo com a extensão instalada precisa do seu Chrome.
