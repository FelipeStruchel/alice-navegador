# Login nos sites dentro do perfil da Alice

No modo padrão a Alice usa um Chrome com perfil próprio, vazio no começo. Para ela usar um site logado,
você entra com a sua conta **dentro do perfil dela**. Quem digita a senha é sempre você; o gateway nunca vê,
digita ou guarda senha.

## Como

Pela linha de comando (enquanto as telas do app não chegam):

```bash
node src/cli.ts entrar github.com
```

O gateway abre `https://github.com` numa aba da Alice e cria um hand-off do tipo `login`. Você entra com a
sua conta nessa janela e aperta Enter no terminal. O site vai para a lista de logins:

```bash
node src/cli.ts logins
```

O mesmo pelo canal de controle: `POST /entrar` com `{"url": "github.com"}`, depois `POST /devolvido/<id>`.

Quando a própria Alice esbarra numa tela de login, ela chama `hand_off` com `tipo: "login"`; o fluxo é o
mesmo, e o pedido aparece em `GET /pendentes` para o app.

## O que fica guardado

- **No perfil do Chrome da Alice:** só a sessão (cookies), como em qualquer navegador. Antes de cada abertura
  o gateway grava nas preferências do perfil que o Chrome **não salva senha, não oferece login automático e
  não preenche cartão nem endereço**.
- **Em `logins.json` na pasta de config (0600):** só o domínio e as datas (primeiro e último login).
  Nada de usuário, senha ou cookie.

## Limites

- Sites bloqueados (bancos, corretoras, carteiras, gerenciadores de senha) continuam bloqueados: não dá
  para abrir nem para fazer login.
- Quando a sessão expira, o site volta a pedir login e a Alice devolve o passo para você de novo.
- No modo extensão você já está logado no seu Chrome; `entrar` só abre a aba no grupo da Alice.
