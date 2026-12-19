# Contribuindo

Toda mudança entra por pull request para a `main`. O GitHub Actions roda os testes e confere as
mensagens de commit do PR; o merge só deve acontecer com tudo verde.

## Mensagens de commit

Seguimos [Conventional Commits](https://www.conventionalcommits.org/pt-br/v1.0.0/):

```
tipo(escopo): o que mudou
```

- **tipo:** `feat` (funcionalidade), `fix` (correção), `docs`, `test`, `refactor`, `perf`,
  `style`, `build`, `ci`, `chore` ou `revert`.
- **escopo:** opcional, a parte do projeto que mudou, em minúsculas.
- **descrição:** curta, em minúsculas no começo, sem ponto final, até 100 caracteres no cabeçalho.

Exemplos:

```
feat(memoria): busca por significado
fix(cofre): não registrar o valor do segredo no log
ci: lint de commits nos pull requests
```

Só os commits do PR são conferidos; os merge commits ficam de fora. Para conferir antes de abrir o
PR:

```bash
npx --yes -p @commitlint/cli@21.3.0 -p @commitlint/config-conventional@21.3.0 commitlint --from origin/main --to HEAD
```

## Lint e formatação

O [Biome](https://biomejs.dev/) confere o código e a formatação. Antes de abrir o PR:

```bash
npm run lint:fix
```

`any` e `!` aparecem como aviso no código (não reprovam o PR) e são liberados nos testes; o
motivo está em `biome.jsonc`.
