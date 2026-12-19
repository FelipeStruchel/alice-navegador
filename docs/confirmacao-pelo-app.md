# Confirmação pelo app: o contrato entre o gateway e o núcleo da Alice

Quando uma ação precisa do seu sim (ou de um passo seu), o gateway não decide sozinho e o modelo não tem
como aprovar. O pedido vai para o **núcleo da Alice**, que o põe na fila de aprovação do app; a sua resposta
volta pelo canal de controle. Este arquivo é o que o núcleo precisa para ligar as duas pontas.

```mermaid
sequenceDiagram
    participant M as Modelo
    participant G as Gateway (navegador)
    participant N as Núcleo da Alice
    participant A as App (PC ou celular)
    M->>G: click / type / fill_form ...
    G-->>M: needs_confirmation {id}
    G-)N: evento "pedido" (SSE /eventos)
    N-)A: item na fila de aprovação
    M->>G: aguardar {id}
    A->>N: Aprovar
    N->>G: POST /confirmar/{id}
    G->>G: confere aba e domínio, executa
    G-->>M: resultado da ação
    G-)N: evento "resolvido" {confirmado}
```

## Canal de controle

HTTP em `127.0.0.1:7421` (`controle` no config), com `Authorization: Bearer <admin.token>`. Recusa qualquer
pedido com `Origin` (página de navegador). O token de controle é diferente do token do MCP: quem fala MCP
só pede; confirmar é só do núcleo. Mande `X-Quem: app-pc` ou `app-celular` para o log saber quem respondeu.

| Rota                           | O que faz                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `GET /eventos`                 | Server-Sent Events. Abre com `pendentes` (lista atual) e segue com os eventos abaixo. Comentário a cada 15 s. |
| `GET /pendentes`               | Pedidos abertos (confirmações e passos seus), do mais antigo ao mais novo.                                    |
| `GET /pendentes/{id}/imagem`   | Foto da aba no momento do pedido (JPEG). 404 se não houver ou se já resolveu.                                 |
| `POST /confirmar/{id}`         | Faz a ação. Antes, confere se a aba ainda está no mesmo domínio; se mudou, cancela. Devolve o resultado.      |
| `POST /negar/{id}`             | Recusa a confirmação, ou cancela um passo seu. Nada é feito.                                                  |
| `POST /devolvido/{id}`         | Você terminou o passo (login, 2FA, CAPTCHA...). Se era login, o site entra na lista de logins.                |
| `POST /janela/{id}`            | "Prefiro digitar na janela": traz a aba para a frente e devolve o login sozinho quando o formulário some.     |
| `POST /entrar`                 | `{"url": "github.com"}`: abre o site numa aba da Alice e cria um passo de login.                              |
| `GET /logins`                  | Sites em que você entrou no perfil da Alice (só domínio e datas).                                             |
| `GET /estado`                  | `{parado, modo, pendentes}`.                                                                                  |
| `POST /parar`, `POST /retomar` | Botão Parar. Parar cancela as confirmações abertas.                                                           |

## O pedido

```json
{
  "id": "6f1c…",
  "tipo": "confirmacao",
  "acao": "type",
  "aba": "t3",
  "dominio": "github.com",
  "url": "https://github.com/FelipeStruchel/alice/issues/new",
  "titulo": "New issue",
  "elemento": "textbox \"Title\"",
  "efeito": "Digitar em textbox \"Title\"",
  "motivo": "Site exige confirmação para escrever.",
  "valores": ["Ícone do app no celular"],
  "criado": "2026-12-19T15:02:11.000Z",
  "vence": "2026-12-19T15:12:11.000Z",
  "temImagem": true
}
```

- `tipo`: `confirmacao` (a Alice quer fazer algo e precisa do sim) ou `hand_off` (um passo é seu).
- `valores`: o que será digitado ou escolhido (`type`, `fill_form`, `select_option`, `press_key`), cortado
  em 200 caracteres. Nunca é senha, cartão ou código: esses campos são recusados antes.
- `handoff` (só em `hand_off`): `login`, `senha`, `2fa`, `captcha`, `pagamento` ou `outro`.
- `campos` e `enviar` (só em `hand_off` de `login`, `senha` ou `2fa`, quando o navegador acha o formulário):
  `[{"chave": "usuario", "numero": 1, "rotulo": "E-mail"}, {"chave": "senha", "numero": 2, "rotulo": "Senha"}]`
  e `{"numero": 3, "rotulo": "Continuar"}`. Os números são os mesmos dos selos na foto da aba.
- `sensivel` (só em `confirmacao`): enviar, comprar, postar, excluir, tecla ou diálogo. No celular, o sim pede
  a digital.
- A foto de uma confirmação sai com o alvo contornado em amarelo (o contorno some da página logo depois).
- `vence`: só confirmações vencem (`confirmacaoMin` no config, padrão 10 minutos). Passos seus esperam.
- Título, URL e elemento vêm da página: no app, mostre como texto, nunca como HTML.

## Login pelo app

Num passo de login com `campos`, o app mostra um formulário com esses campos e a frase "Sua senha vai para
<dominio>". O que você digita vai cifrado do app ao nó do PC, e do núcleo para `POST /preencher/{id}`. O
núcleo não grava esse corpo em lugar nenhum (log, SQLite, memória, conversa).

O gateway, nesta ordem:

1. Confere se a aba ainda está no **mesmo domínio** do pedido e em `https`. Se não estiver, não preenche nada,
   cancela o pedido (`resolvido` com `desfecho: cancelado`, `motivo: dominio_mudou`, `dominioAtual`) e responde
   409 `dominio_mudou`. É a proteção contra página que imita o site.
2. Confere os campos marcados: a senha só vai para um campo `type=password`. Se a página mudou, 409
   `campos_mudaram` e o pedido continua (você pode digitar na janela).
3. Preenche só os campos marcados e, se `enviar` não for `false`, clica no botão marcado. O motor roda com
   `--codegen none`, para não repetir o que foi digitado, e a resposta dele nunca é repassada.
4. Se o site pedir mais um passo (senha depois do e-mail, código depois da senha), abre um pedido novo e
   responde `{"status": "ok", "desfecho": "proximo_passo", "proximo": <pedido>}`. Se não, `"entrou"` e o site
   vai para a lista de logins.

Por 15 minutos, o que você digitou é trocado por `••••` em tudo o que volta ao modelo (texto, snapshot, título,
erro), caso o site repita na tela. Fica só na memória do processo; nunca em disco.

## Eventos

Cada evento é uma linha `data:` com JSON, e o nome do evento repete o `tipo`.

| `tipo`               | Campos                                                                                 | O núcleo faz                                                            |
| -------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `pendentes`          | `pedidos`                                                                              | Sincroniza a fila (chega ao conectar e reconectar).                     |
| `pedido`             | `pedido`                                                                               | Cria o item na fila e avisa (push no celular).                          |
| `resolvido`          | `id`, `desfecho` (`confirmado`, `negado`, `vencido`, `cancelado`, `devolvido`), `quem` | Tira o item da fila; se outro aparelho respondeu, os dois ficam iguais. |
| `login`              | `dominio`                                                                              | Atualiza a lista de sites logados.                                      |
| `parado`, `retomado` |                                                                                        | Mostra o estado do botão Parar.                                         |
| `navegador`          | `estado` (`conectando`, `conectado`, `desconectado`), `motivo`                         | `conectando` no modo extensão sem token = aprovar a conexão no Chrome.  |

`cancelado` acontece quando a aba muda de domínio antes do sim, quando você aperta Parar ou quando o
navegador reconecta. Nos três casos nada foi feito.

## O lado do modelo

O modelo recebe `needs_confirmation` (ou `aguardando_usuario` num `hand_off`) com o `id` e chama
`aguardar {id}`. A espera dura até 60 s por chamada e volta `aguardando_usuario` se você ainda não respondeu;
quando você responde, volta o resultado da ação, ou um erro (`confirmacao_negada`, `confirmacao_vencida`).
`aguardar` só lê o desfecho: não há ferramenta MCP que aprove.

## O que falta do lado da Alice (etapa 5)

1. Um cliente do `/eventos` no núcleo (com reconexão e ressincronia por `pendentes`), que traduz pedido em
   item da fila de aprovação e o desfecho em remoção.
2. Os botões da fila chamando `/confirmar`, `/negar` e `/devolvido` com o `X-Quem` do aparelho.
3. As telas: o cartão de ação do navegador e o cartão de passo seu na fila, e o painel do navegador
   (modo, sites logados, Entrar num site, Parar). Desenho para aprovar antes de construir.
