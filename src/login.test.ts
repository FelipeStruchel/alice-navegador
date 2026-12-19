import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { Gateway, type Motor, type RespostaMotor, scriptAcharLogin, scriptTirarSelos } from './gateway.ts';

const ok = (texto = ''): RespostaMotor => ({ texto, imagens: [], erro: false });

// ---------- o script que roda na página, num DOM de verdade (jsdom) ----------
function pagina(html: string) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only' });
  const w = dom.window as any;
  // jsdom não faz layout: todo elemento sem hidden ganha tamanho; innerText vira textContent
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    const oculto = this.hidden || this.closest('[hidden]') || this.style.display === 'none';
    return oculto ? { left: 0, top: 0, width: 0, height: 0 } : { left: 10, top: 20, width: 200, height: 30 };
  };
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', {
    get() {
      return this.textContent;
    },
  });
  const rodar = (script: string) => w.eval(`(${script})()`) as string;
  return { w, doc: w.document as Document, rodar };
}

test('página de login: acha usuário, senha e o botão, marca e numera para a foto', () => {
  const { doc, rodar } = pagina(`
    <input type="search" placeholder="Buscar">
    <form><label for="u">E-mail ou celular</label><input id="u" name="email" type="email">
    <input type="password" hidden name="velha">
    <label for="s">Senha</label><input id="s" name="password" type="password">
    <button>Continuar</button></form>`);
  const r = JSON.parse(rodar(scriptAcharLogin('abc123')));
  assert.deepEqual(r.campos, [
    { chave: 'usuario', rotulo: 'E-mail ou celular' },
    { chave: 'senha', rotulo: 'Senha' },
  ]);
  assert.equal(r.enviar, 'Continuar');
  assert.equal(doc.querySelector('[data-alice-abc123="senha"]')?.id, 's', 'nunca o campo de senha escondido');
  assert.equal(doc.querySelector('[data-alice-abc123="usuario"]')?.id, 'u', 'nem a busca do topo');
  assert.equal(doc.querySelector('[data-alice-abc123="enviar"]')?.textContent, 'Continuar');
  assert.equal(doc.querySelectorAll('[data-alice-selo-abc123]').length, 3);
  rodar(scriptTirarSelos('abc123'));
  assert.equal(doc.querySelectorAll('[data-alice-selo-abc123]').length, 0);
});

test('código de verificação e primeiro passo só com e-mail', () => {
  const a = pagina(
    `<form><input name="otpCode" autocomplete="one-time-code" aria-label="Código"><button type="submit">Verificar</button></form>`,
  );
  assert.deepEqual(JSON.parse(a.rodar(scriptAcharLogin('f0'))).campos, [{ chave: 'codigo', rotulo: 'Código' }]);
  const b = pagina(`<form><input type="email" aria-label="E-mail"><button>Próxima</button></form>`);
  const rb = JSON.parse(b.rodar(scriptAcharLogin('f1')));
  assert.deepEqual(rb.campos, [{ chave: 'usuario', rotulo: 'E-mail' }]);
  assert.equal(rb.enviar, 'Próxima');
  const c = pagina(`<input type="search" placeholder="Buscar produtos"><p>Olá</p>`);
  assert.deepEqual(JSON.parse(c.rodar(scriptAcharLogin('f2'))).campos, []);
});

test('marca da página só aceita hex: nada de injetar código pelo nome', () => {
  assert.throws(() => scriptAcharLogin('x"]; alert(1); //'));
  assert.throws(() => scriptTirarSelos('</script>'));
});

// ---------- o gateway, com um motor falso ----------
type Tela = 'email' | 'senha' | 'codigo' | 'conta';
function motorLogin(inicio: Tela = 'senha') {
  const estado: { url: string; tela: Tela; senhaTipo: string; marca?: string } = {
    url: 'https://www.loja.com/entrar',
    tela: inicio,
    senhaTipo: 'password',
  };
  const chamadas: { f: string; a: any }[] = [];
  const motor: Motor = {
    async chamar(f, a: any) {
      chamadas.push({ f, a });
      if (f === 'browser_tabs') return ok(`- 0: (current) [Loja](${estado.url})`);
      if (f === 'browser_take_screenshot')
        return { texto: '', imagens: [{ data: 'eA==', mimeType: 'image/jpeg' }], erro: false };
      if (f === 'browser_evaluate' && a.function.includes('achados')) {
        const marca = /data-alice-([0-9a-f]+)/.exec(a.function)![1];
        estado.marca = marca;
        const campos =
          estado.tela === 'senha'
            ? [
                { chave: 'usuario', rotulo: 'E-mail' },
                { chave: 'senha', rotulo: 'Senha' },
              ]
            : estado.tela === 'codigo'
              ? [{ chave: 'codigo', rotulo: 'Código' }]
              : estado.tela === 'email'
                ? [{ chave: 'usuario', rotulo: 'E-mail' }]
                : [];
        return ok(`### Result\n${JSON.stringify({ campos, enviar: campos.length ? 'Entrar' : null })}`);
      }
      if (f === 'browser_evaluate' && a.function.includes('isConnected')) {
        const tipos =
          estado.tela === 'senha'
            ? [
                ['usuario', 'email', true],
                ['senha', estado.senhaTipo, true],
                ['enviar', 'submit', true],
              ]
            : estado.tela === 'codigo'
              ? [
                  ['codigo', 'text', true],
                  ['enviar', 'submit', true],
                ]
              : [
                  ['usuario', 'email', true],
                  ['enviar', 'submit', true],
                ];
        return ok(`### Result\n${JSON.stringify(tipos)}`);
      }
      if (f === 'browser_evaluate' && a.function.includes('String([...document')) {
        return ok(`### Result\n${estado.tela === 'conta' ? 'false' : 'true'}`);
      }
      if (f === 'browser_evaluate' && a.function.includes('document.body.innerText'))
        return ok('### Result\nOlá! A senha que você usou foi segredo-123 (o site repete por descuido)');
      if (f === 'browser_fill_form') return ok('preenchido');
      if (f === 'browser_click') {
        estado.tela = estado.tela === 'email' ? 'senha' : estado.tela === 'senha' ? 'codigo' : 'conta';
        return ok();
      }
      return ok();
    },
  };
  return { motor, chamadas, estado };
}

function gw(motor: Motor) {
  const logs: any[] = [];
  const logins: string[] = [];
  const g = new Gateway({
    motor,
    config: () => ({ sites: {} }),
    log: (r) => logs.push(r),
    abasIniciaisSaoDela: true,
    aoLogin: (d) => logins.push(d),
  });
  const eventos: any[] = [];
  g.ouvir((e) => eventos.push(e));
  return { g, logs, logins, eventos };
}

test('login pelo app: senha, depois código, e a sessão entra; nada do que foi digitado volta', async () => {
  const { motor, chamadas, estado } = motorLogin('senha');
  const { g, logs, logins, eventos } = gw(motor);
  const h: any = await g.acao('hand_off', { aba: 't1', motivo: 'entrar na loja', tipo: 'login' });
  const [p] = g.listarPendentes();
  assert.deepEqual(p!.campos, [
    { chave: 'usuario', numero: 1, rotulo: 'E-mail' },
    { chave: 'senha', numero: 2, rotulo: 'Senha' },
  ]);
  assert.deepEqual(p!.enviar, { numero: 3, rotulo: 'Entrar' });
  assert.equal(p!.temImagem, true);
  const iFoto = chamadas.findIndex((c) => c.f === 'browser_take_screenshot');
  const iSelos = chamadas.findIndex((c) => c.f === 'browser_evaluate' && c.a.function.includes('.remove()'));
  assert.ok(iFoto >= 0 && iSelos > iFoto, 'foto com os selos, depois os selos saem');

  const espera = g.acao('aguardar', { id: h.id });
  const r1 = await g.preencherLogin(h.id, { usuario: 'felipe@exemplo.com', senha: 'segredo-123' }, true, 'app');
  assert.equal(r1.status, 'ok');
  assert.equal((r1 as any).desfecho, 'proximo_passo');
  const prox = (r1 as any).proximo;
  assert.deepEqual(prox.campos, [{ chave: 'codigo', numero: 1, rotulo: 'Código' }]);
  // o modelo recebe o id do passo novo, não o que foi digitado
  const e1: any = await espera;
  assert.equal(e1.status, 'aguardando_usuario');
  assert.equal(e1.id, prox.id);

  const fill = chamadas.find((c) => c.f === 'browser_fill_form')!;
  assert.deepEqual(
    fill.a.fields.map((x: any) => x.target),
    [
      `[data-alice-${/data-alice-([0-9a-f]+)="usuario"/.exec(fill.a.fields[0].target)![1]}="usuario"]`,
      fill.a.fields[1].target,
    ],
  );
  assert.match(fill.a.fields[1].target, /="senha"\]$/);

  const r2 = await g.preencherLogin(prox.id, { codigo: '482913' }, true, 'app');
  assert.deepEqual(r2, { status: 'ok', desfecho: 'entrou' });
  assert.equal(estado.tela, 'conta');
  assert.deepEqual(logins, ['www.loja.com']);
  assert.ok(eventos.some((e) => e.tipo === 'resolvido' && e.desfecho === 'preenchido'));

  // o que volta ao modelo é mascarado, e nada digitado vai para o log ou para os eventos
  const t: any = await g.acao('read_text', { aba: 't1' });
  assert.ok(!t.conteudo.includes('segredo-123'));
  assert.match(t.conteudo, /••••/);
  const tudo = JSON.stringify(logs) + JSON.stringify(eventos);
  for (const v of ['segredo-123', 'felipe@exemplo.com', '482913']) assert.ok(!tudo.includes(v), `${v} vazou`);
});

test('aba saiu do site do pedido: não preenche nada e cancela (anti página falsa)', async () => {
  const { motor, chamadas, estado } = motorLogin('senha');
  const { g, eventos } = gw(motor);
  const h: any = await g.acao('hand_off', { aba: 't1', motivo: 'entrar', tipo: 'login' });
  estado.url = 'https://loja-conta-segura.net/entrar';
  const r: any = await g.preencherLogin(h.id, { senha: 'segredo-123' });
  assert.equal(r.erro, 'dominio_mudou');
  assert.equal(r.dominioAtual, 'loja-conta-segura.net');
  assert.ok(!chamadas.some((c) => c.f === 'browser_fill_form'));
  const fim = eventos.find((e) => e.tipo === 'resolvido');
  assert.deepEqual(
    [fim.desfecho, fim.motivo, fim.dominioAtual],
    ['cancelado', 'dominio_mudou', 'loja-conta-segura.net'],
  );
  assert.equal(g.listarPendentes().length, 0);
  assert.equal(((await g.acao('aguardar', { id: h.id })) as any).status, 'erro');
});

test('senha só vai para campo de senha; campos fora do pedido são recusados', async () => {
  const { motor, chamadas, estado } = motorLogin('senha');
  const { g } = gw(motor);
  const h: any = await g.acao('hand_off', { aba: 't1', motivo: 'entrar', tipo: 'login' });
  assert.equal(((await g.preencherLogin(h.id, { codigo: '123456' })) as any).erro, 'valores_invalidos');
  assert.equal(((await g.preencherLogin(h.id, {})) as any).erro, 'valores_invalidos');
  assert.equal(((await g.preencherLogin(h.id, { senha: 'a\nb' })) as any).erro, 'valores_invalidos');
  estado.senhaTipo = 'text'; // a página trocou o campo: senha apareceria na tela
  assert.equal(((await g.preencherLogin(h.id, { senha: 'segredo-123' })) as any).erro, 'campos_mudaram');
  assert.ok(!chamadas.some((c) => c.f === 'browser_fill_form'));
  assert.equal(g.listarPendentes().length, 1, 'o pedido continua: ele pode digitar na janela');
});

test('sem enviar: preenche e para; primeiro passo só com e-mail leva ao da senha', async () => {
  const a = motorLogin('senha');
  const ga = gw(a.motor);
  const h: any = await ga.g.acao('hand_off', { aba: 't1', motivo: 'entrar', tipo: 'login' });
  assert.deepEqual(await ga.g.preencherLogin(h.id, { usuario: 'felipe@exemplo.com' }, false), {
    status: 'ok',
    desfecho: 'preenchido',
  });
  assert.ok(!a.chamadas.some((c) => c.f === 'browser_click'));

  const b = motorLogin('email');
  const gb = gw(b.motor);
  const hb: any = await gb.g.entrar('https://www.loja.com/entrar');
  assert.deepEqual(
    gb.g.listarPendentes()[0]!.campos!.map((c) => c.chave),
    ['usuario'],
  );
  const r: any = await gb.g.preencherLogin(hb.id, { usuario: 'felipe@exemplo.com' });
  assert.equal(r.desfecho, 'proximo_passo');
  assert.deepEqual(
    r.proximo.campos.map((c: any) => c.chave),
    ['usuario', 'senha'],
  );
});

test('hand-off que não é login (captcha) não procura campos', async () => {
  const { motor, chamadas } = motorLogin('senha');
  const { g } = gw(motor);
  await g.acao('hand_off', { aba: 't1', motivo: 'resolver o desafio', tipo: 'captcha' });
  assert.equal(g.listarPendentes()[0]!.campos, undefined);
  assert.ok(!chamadas.some((c) => c.f === 'browser_evaluate' && c.a.function.includes('achados')));
});

test('prefiro digitar na janela: quando o formulário some, o pedido sai da fila sozinho', async () => {
  const { motor, estado } = motorLogin('senha');
  const { g, eventos, logins } = gw(motor);
  const h: any = await g.acao('hand_off', { aba: 't1', motivo: 'entrar', tipo: 'login' });
  assert.equal(await g.vigiarJanela(h.id, 'app-pc', 10), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(g.listarPendentes().length, 1, 'formulário ainda na tela: continua esperando');
  estado.tela = 'conta'; // ele entrou digitando na janela da Alice
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(g.listarPendentes().length, 0);
  const fim = eventos.find((e) => e.tipo === 'resolvido');
  assert.deepEqual([fim.desfecho, fim.quem], ['devolvido', 'app-pc']);
  assert.deepEqual(logins, ['www.loja.com']);
  const c: any = await g.acao('hand_off', { aba: 't1', motivo: 'resolver', tipo: 'captcha' });
  assert.equal(await g.vigiarJanela(c.id), false, 'desafio de imagem não tem formulário para vigiar');
});
