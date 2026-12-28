# alice-navegador

Um navegador para agentes de IA que não depende do modelo. É um servidor
[MCP](https://modelcontextprotocol.io) que dá a qualquer modelo (Claude, GPT, Gemini, um modelo local)
16 ações de navegação no Chrome, com uma política de segurança que fica **fora do modelo** e que ele
não consegue desligar.

Faz parte da Alice, minha assistente pessoal de IA, mas é independente dela: qualquer cliente MCP pode usar.

## Por que existe

Agentes que navegam costumam vir presos a um fornecedor (a extensão de um, o navegador hospedado de outro)
e confiam no próprio modelo para não fazer besteira. Aqui a ideia é o contrário:

- **Agnóstico ao modelo.** O contrato é MCP. Trocar o modelo não muda nada no navegador.
- **Segurança fora do prompt.** Quem decide se uma ação passa é o gateway, por regra, antes de chegar ao
  Chrome. Uma página maliciosa pode convencer o modelo, mas não convence o gateway.
- **Confirmação que o modelo não enxerga.** Ações que precisam de um "sim" humano ficam pendentes num canal
  de controle separado, com outro token. O modelo pode pedir, mas não pode aprovar.
- **Dois modos.** Num perfil do Chrome só do agente, que ele abre sozinho quando está fechado e que nunca
  salva senha; ou no Chrome do dia a dia, pela extensão do Playwright, preso a um grupo de abas "Alice".

## Arquitetura

```mermaid
flowchart LR
    M[Modelo / cliente MCP] -- "MCP (stdio ou HTTP + token)" --> G
    subgraph G[Gateway alice-navegador]
        P[Política por site e por ação]
        C[Conteúdo marcado como não confiável]
        F[Fila de confirmação e hand-off]
    end
    G -- "MCP (stdio)" --> E[Playwright MCP]
    E -- CDP --> B[Chrome com perfil da Alice]
    E -- extensão --> D[Chrome do usuário, grupo de abas Alice]
    N[Núcleo / app do usuário] -- "canal de controle + admin token + eventos" --> F
```

1. O modelo chama uma das 16 ações.
2. O gateway classifica a ação (leitura, navegação, escrita, controle) e consulta o nível do site.
3. A ação passa, é negada com um erro tipado, ou fica pendente esperando confirmação no canal de controle.
   O núcleo recebe o pedido por eventos e leva ao app; o modelo espera o desfecho com `aguardar`.
4. O que volta da página é embrulhado como conteúdo não confiável antes de chegar ao modelo.
5. Tudo vai para um log local, sem o texto digitado.

### As 16 ações

| Classe    | Ações                                                                                    |
| --------- | ---------------------------------------------------------------------------------------- |
| leitura   | `tabs_list`, `snapshot`, `read_text`, `screenshot`, `wait_for`                           |
| navegação | `tab_open`, `tab_close`, `navigate`                                                      |
| escrita   | `click`, `type`, `fill_form`, `select_option`, `press_key`, `handle_dialog`              |
| controle  | `hand_off` (passo da pessoa: login, 2FA, CAPTCHA, pagamento), `aguardar` (resposta dela) |

### Regras de segurança implementadas

- **Níveis por site:** `bloqueado`, `leitura` (padrão para o que não está na lista), `confirmar` e `livre`.
  O domínio mais específico vence, e a checagem se repete depois da ação: um redirecionamento para site
  bloqueado limpa a aba.
- **Confirmação** antes de qualquer escrita em site `confirmar`, e sempre para enviar, comprar, postar ou excluir.
- **Campos sensíveis recusados:** senha, cartão e código de verificação. O campo é inspecionado e, na dúvida,
  a ação é negada.
- **Sem vazamento entre sites:** texto lido em um site não é digitado em outro sem confirmação.
- **Escopo de abas:** só as abas do grupo da Alice; as do usuário não são tocadas.
- **Refs só do último snapshot:** o modelo nunca passa seletor CSS, só referências que o gateway acabou de entregar.
- **Rotinas só leem**, e existe um botão **Parar** que congela tudo e cancela as confirmações abertas.
- **Bancos e cofres de senha bloqueados:** bancos, corretoras, carteiras e gerenciadores de senha começam em
  `bloqueado`, e o painel do app não consegue tirá-los de lá.
- **Ação sensível marcada:** clicar em enviar, comprar, pagar, postar ou excluir (e afins), apertar tecla e
  responder diálogo saem marcados como sensíveis no pedido, para o app pedir a digital no celular.
- **Foto com o alvo:** a foto da aba que vai no pedido mostra em amarelo o elemento em que a ação vai mexer; o
  contorno é tirado logo depois da foto.
- **Pedidos vencem:** uma confirmação sem resposta em 10 minutos vence e nada é feito.
- **Perfil sem senha:** o perfil da Alice é aberto com o salvamento de senha, o login automático e o
  preenchimento de cartão e endereço desligados. O login nos sites é feito pela pessoa; fica só a sessão.
- **Login pelo app sem passar pelo modelo:** o navegador acha os campos de login, a pessoa digita no app e o
  valor vai direto para a página, só se a aba ainda estiver no mesmo site. O que foi digitado é mascarado em
  tudo que volta ao modelo e nunca vai para log ou disco. Quem preferir digitar na própria janela escolhe isso
  no app: a aba vem para a frente e o pedido se resolve sozinho quando o formulário de login some.

## Rodar

Requer Node.js 22.18 ou mais novo (roda TypeScript direto, sem build) e Google Chrome.

```bash
npm install
npm test                               # testes, sem Chrome
node src/servidor.ts                   # MCP em stdio (o cliente inicia o processo)
node src/servidor.ts --http            # MCP por HTTP em 127.0.0.1:7422/mcp, com token
node src/servidor.ts --http --stdio    # os dois no mesmo processo
node teste/e2e.mjs                     # ponta a ponta com Chrome real
node src/cli.ts pendentes              # canal de controle pela linha de comando (ajuda: node src/cli.ts)
node src/cli.ts entrar github.com      # abre o site no perfil da Alice para você fazer login
```

### Configuração

Arquivo `~/.config/alice-navegador/config.json` (ou o caminho em `ALICE_NAV_CONFIG`):

```json
{ "sites": { "github.com": "confirmar" }, "porta": 9333, "controle": 7421, "mcpHttp": 7422, "modo": "cdp" }
```

- **Modo:** `cdp` (perfil próprio da Alice, padrão) ou `extensao` (o seu Chrome, pela extensão do Playwright).
  Detalhes em [`docs/modo-extensao.md`](docs/modo-extensao.md). Login nos sites do perfil dela:
  [`docs/login-no-perfil.md`](docs/login-no-perfil.md).

- **Canal de controle:** `127.0.0.1:7421`, com `Authorization: Bearer <admin.token>`.
  Pedidos, eventos ao vivo (SSE), confirmar, negar, devolver hand-off, entrar num site, Parar.
  Também lê e muda pelo app o modo, o nível de cada site e a cor do grupo de abas (`GET` e `POST /config`;
  o que volta não tem portas, caminhos nem tokens, e a gravação mantém o resto do arquivo).
  Não é ferramenta MCP, então o modelo não tem como chamar. O contrato com o núcleo e o app está em
  [`docs/confirmacao-pelo-app.md`](docs/confirmacao-pelo-app.md).
- **MCP por HTTP:** `127.0.0.1:7422/mcp`, com `Authorization: Bearer <mcp.token>` (ou `ALICE_NAV_MCP_TOKEN`).
  É um token diferente do de controle, gerado na primeira subida com permissão 0600. Só escuta em loopback,
  recusa `Origin` de página e valida o `Host` (proteção contra DNS rebinding). Detalhes em
  [`docs/transporte-http.md`](docs/transporte-http.md).
- **Log:** `logs/acoes.jsonl` na pasta de config.

### WSL e Windows

O gateway pode rodar no WSL controlando o Chrome do Windows. Uma ponte (`ponte/relay-windows.mjs`) liga
o loopback do Windows ao WSL. O Chrome 136+ ignora a porta de debug no perfil padrão, por isso o agente
usa um perfil separado. O registro dos testes está em [`docs/teste-motor.md`](docs/teste-motor.md) e
[`docs/resultado-teste.md`](docs/resultado-teste.md).

## Como peça da Alice

A Alice instala e liga o navegador sozinha, como uma peça do catálogo assinado (etapa 7b da Alice): o release
(`.github/workflows/release.yml`) publica o código com o package-lock e o `peca.json`, que vai para o
`alice-conectores`. A Alice instala as dependências com o Node e o npm dela e escolhe as portas e a pasta:

| Variável                                                      | Para quê                                                                                                                                                          |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALICE_NAV_CONFIG`                                            | A pasta de config (tokens, `config.json`): os dados da peça.                                                                                                      |
| `ALICE_NAV_PERFIL`                                            | O perfil do Chrome da Alice, dentro dos dados da peça.                                                                                                            |
| `ALICE_NAV_PORTA`, `ALICE_NAV_CONTROLE`, `ALICE_NAV_MCP_HTTP` | As portas que a Alice escolheu (mandam sobre o `config.json`).                                                                                                    |
| `ALICE_NAV_CHROME`                                            | Opcional: o Chrome a usar. Sem ela, o navegador acha o Chrome de cada sistema (pastas de programas no Windows, Aplicativos no Mac, PATH no Linux).                |
| `ALICE_NAV_NAVEGADOR`                                         | `chrome` (padrão) ou `edge`: com `edge`, a Alice usa o Microsoft Edge deste computador, com um perfil só dela, quando você escolhe isso na tela "Falta o Chrome". |

Sem Chrome, o navegador sobe e responde `chrome_ausente` na hora de abrir uma página. `GET /estado` no canal de
controle diz se há um Chrome (ou o Edge escolhido) e se há um Edge, sem caminhos, e `POST /testar` abre o Chrome da
Alice e abre e fecha uma página em branco: é o teste do fim de "Ligar o navegador" na Alice.

## Testes

`npm test` roda os testes com o runner nativo do Node, cobrindo a política, o embrulho de conteúdo,
o gateway (com um motor falso, sem Chrome), os pedidos de confirmação e hand-off (eventos, prazo, `aguardar`,
login), o canal de controle, o comando do motor nos dois modos, o perfil sem senha, o transporte HTTP
(tokens, `Host`, `Origin`, sessões, loopback) e o servidor em stdio e HTTP. `teste/e2e.mjs` faz o caminho completo com o Chrome real.

No GitHub Actions, todo pull request checa os tipos e roda esses testes em Node 22 e 24, e confere as
mensagens de commit no padrão Conventional Commits. Veja [CONTRIBUTING.md](CONTRIBUTING.md).

## Estado

Funciona hoje: modo CDP com perfil próprio, modo extensão (com aprovação a cada conexão ou token), as 16
ações, a política, login nos sites dentro do perfil do agente, login digitado no app, o canal de controle com
eventos, o painel de modo, níveis e cor e os dois transportes. O Playwright MCP tem versão fixa (`package.json`).

Do lado da Alice, o núcleo e as telas que levam os pedidos para a fila do PC e do celular já estão na `main` do
[alice](https://github.com/FelipeStruchel/alice) (módulo `alice.navegador`).

Falta:

- testar num PC de verdade o modo perfil, o modo extensão com a extensão instalada e o login pelo app;
- testar com um segundo modelo, para provar a independência de fornecedor.

**Planejado** (etapa 7 da Alice, ainda não construído): o navegador vira uma peça que a Alice instala e liga
sozinha, que acha o Chrome e escolhe portas livres sem `config.json` editado à mão. Com a Alice rodando direto
no Windows, a ponte do WSL deixa de ser necessária.

## Licença

[PolyForm Noncommercial 1.0.0](LICENSE.md). O código é aberto para ler, estudar, modificar e usar sem fins comerciais. Uso comercial, inclusive vender o projeto ou um produto feito a partir dele, não é permitido sem autorização do autor.
