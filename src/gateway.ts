import { randomBytes, randomUUID } from 'node:crypto';
import { embrulhar } from './conteudo.ts';
import { acaoSensivel, type ConfigSites, campoSensivel, decidir, dominioDe, nivelDe } from './politica.ts';
import { ACOES, type ErroTipo, type NomeAcao, TIPOS_HANDOFF, type TipoHandoff } from './tipos.ts';

export type RespostaMotor = { texto: string; imagens: { data: string; mimeType: string }[]; erro: boolean };
export interface Motor {
  chamar(ferramenta: string, args: Record<string, unknown>): Promise<RespostaMotor>;
}

export type Resposta =
  | {
      status: 'ok';
      aba?: string;
      url?: string;
      dominio?: string | null;
      conteudo?: string;
      abas?: unknown;
      imagens?: RespostaMotor['imagens'];
      aviso?: string;
    }
  | { status: 'needs_confirmation'; id: string; site: string | null; elemento: string; efeito: string; motivo: string }
  | { status: 'aguardando_usuario'; id: string; motivo: string; aba?: string }
  | { status: 'erro'; erro: ErroTipo | 'erro_motor'; mensagem: string };

type Aba = {
  id: string;
  propria: boolean;
  url: string;
  titulo: string;
  refs: Map<string, string>;
  texto: Map<string, string>;
};
type Pendente = {
  id: string;
  acao: NomeAcao;
  args: Record<string, any>;
  aba: string;
  dominio: string | null;
  elemento: string;
  criado: number;
};

/**
 * O que o núcleo (e o app) recebe para pedir um sim ao Felipe ou avisar de um passo dele.
 * Não traz nada que não esteja na tela dele: site, elemento, o que será digitado, o motivo.
 */
export type Pedido = {
  id: string;
  tipo: 'confirmacao' | 'hand_off';
  acao: NomeAcao;
  aba: string;
  dominio: string | null;
  url: string;
  titulo: string;
  elemento: string;
  efeito: string;
  motivo: string;
  /** Texto que será digitado ou opções escolhidas (type, fill_form, select_option), cortado em 200 caracteres. */
  valores?: string[];
  handoff?: TipoHandoff;
  /** Login que o Felipe pode preencher pelo app: os campos que a Alice achou na página, numerados como na foto. */
  campos?: CampoLogin[];
  /** Botão que a Alice clica depois de preencher, se ele deixar. */
  enviar?: { numero: number; rotulo: string };
  criado: string;
  /** Só confirmações vencem; um hand-off espera o Felipe o tempo que for. */
  vence?: string;
  /** Enviar, comprar, postar ou excluir: no celular, o sim pede a digital. */
  sensivel?: boolean;
  temImagem: boolean;
};

export type Desfecho = 'confirmado' | 'negado' | 'vencido' | 'cancelado' | 'devolvido' | 'preenchido';

export type ChaveLogin = 'usuario' | 'senha' | 'codigo';
export type CampoLogin = { chave: ChaveLogin; numero: number; rotulo: string };

/** Resposta do preenchimento pelo app. Nunca traz o que foi digitado. */
export type RespostaPreencher =
  | { status: 'ok'; desfecho: 'entrou' | 'proximo_passo' | 'preenchido'; proximo?: Pedido }
  | {
      status: 'erro';
      erro: 'pedido_desconhecido' | 'dominio_mudou' | 'campos_mudaram' | 'valores_invalidos' | 'erro_motor' | 'parado';
      mensagem: string;
      dominioAtual?: string | null;
    };

export type Evento =
  | { tipo: 'pedido'; pedido: Pedido }
  | {
      tipo: 'resolvido';
      id: string;
      desfecho: Desfecho;
      quem?: string;
      motivo?: string;
      dominioAtual?: string | null;
    }
  | { tipo: 'login'; dominio: string }
  | { tipo: 'parado' }
  | { tipo: 'retomado' }
  | { tipo: 'navegador'; estado: 'conectando' | 'conectado' | 'desconectado'; motivo?: string };

type Espera = { pronto: Promise<Resposta>; resolver: (r: Resposta) => void; final?: Resposta };

export type OpcoesGateway = {
  motor: Motor;
  config: () => ConfigSites;
  log: (r: any) => void;
  abasIniciaisSaoDela: boolean;
  rotina?: boolean;
  limiteTexto?: number;
  /** Minutos até um pedido de confirmação vencer (padrão 10). */
  confirmacaoMin?: number;
  /** Chamado quando o Felipe devolve um hand-off de login: o site entra na lista de logins do perfil. */
  aoLogin?: (dominio: string) => void;
};

const LINHA_ABA = /^- (\d+): (\(current\) )?\[(.*?)\]\((.*)\)\s*$/;
const INTERATIVOS =
  /^(\s*)- (button|link|textbox|checkbox|radio|combobox|searchbox|slider|switch|menuitem|tab|option|spinbutton)\b/;

export class Gateway {
  private abas: Aba[] = [];
  private seq = 0;
  private pendentes = new Map<string, Pendente>();
  private handoffs = new Map<string, { aba: string; motivo: string; pedido: Pedido; marca?: string; passo?: number }>();
  /** O que o Felipe digitou num login, só em memória e por pouco tempo, para nunca voltar ao modelo. */
  private segredos: { valor: string; ate: number }[] = [];
  private pedidos = new Map<string, Pedido>();
  private vigias = new Map<string, ReturnType<typeof setInterval>>();
  private imagens = new Map<string, { data: string; mimeType: string }>();
  private esperas = new Map<string, Espera>();
  private ouvintes = new Set<(e: Evento) => void>();
  private parado = false;
  private iniciado = false;
  /** Texto lido por domínio, para barrar copiar de um site para outro sem pedido explícito. */
  private lidos = new Map<string, string[]>();
  private o: OpcoesGateway;
  constructor(o: OpcoesGateway) {
    this.o = o;
  }

  // ---------- controle (só o núcleo; nunca exposto como ferramenta MCP) ----------
  /** Assina os eventos (pedido novo, resolvido, parado...). Devolve a função que cancela a assinatura. */
  ouvir(f: (e: Evento) => void): () => void {
    this.ouvintes.add(f);
    return () => this.ouvintes.delete(f);
  }
  emitir(e: Evento) {
    for (const f of this.ouvintes) {
      try {
        f(e);
      } catch {
        /* um ouvinte com erro não derruba o gateway */
      }
    }
  }
  /** Pedidos em aberto: confirmações e hand-offs, do mais antigo ao mais novo. */
  listarPendentes(): Pedido[] {
    return [...this.pedidos.values()];
  }
  imagemDoPedido(id: string) {
    return this.imagens.get(id);
  }
  parar() {
    this.parado = true;
    for (const id of [...this.pendentes.keys()]) this.encerrar(id, 'cancelado', 'parar');
    this.o.log({ acao: 'parar', decisao: 'parado' });
    this.emitir({ tipo: 'parado' });
  }
  retomar() {
    this.parado = false;
    this.emitir({ tipo: 'retomado' });
  }
  estaParado() {
    return this.parado;
  }
  /** Nega uma confirmação, ou cancela um hand-off (o Felipe desistiu do passo). */
  negarPendente(id: string, quem: string) {
    const p = this.pendentes.get(id);
    if (p) {
      this.o.log({
        aba: p.aba,
        dominio: p.dominio ?? undefined,
        acao: p.acao,
        decisao: 'confirmacao_negada',
        quemConfirmou: quem,
      });
      this.encerrar(id, 'negado', quem);
      return true;
    }
    const h = this.handoffs.get(id);
    if (!h) return false;
    this.o.log({ aba: h.aba, acao: 'hand_off', decisao: 'cancelado', quemConfirmou: quem });
    this.encerrar(id, 'negado', quem);
    return true;
  }
  devolverHandoff(id: string, quem = 'nucleo') {
    const h = this.handoffs.get(id);
    if (!h) return false;
    const a = this.abas.find((x) => x.id === h.aba);
    if (a) {
      a.refs.clear();
      a.texto.clear();
    } // a página mudou: refs velhos
    this.o.log({ aba: h.aba, acao: 'hand_off', decisao: 'devolvido' });
    if (h.pedido.handoff === 'login' && h.pedido.dominio) {
      this.o.aoLogin?.(h.pedido.dominio);
      this.emitir({ tipo: 'login', dominio: h.pedido.dominio });
    }
    this.encerrar(id, 'devolvido', quem, {
      status: 'ok',
      aba: h.aba,
      aviso: 'O Felipe terminou o passo e devolveu a aba. Faça um snapshot novo antes de agir.',
    });
    return true;
  }
  /**
   * "Prefiro digitar na janela": traz a aba para a frente e fica olhando, a cada poucos segundos, se o
   * formulário de login sumiu. Sumiu = o Felipe entrou pela janela, e o pedido sai da fila sozinho.
   */
  async vigiarJanela(id: string, quem = 'janela', intervaloMs = 4000, limiteMs = 30 * 60_000) {
    const h = this.handoffs.get(id);
    if (!h || !TIPOS_PREENCHIVEIS.has(h.pedido.handoff ?? 'outro')) return false;
    const aba = this.abas.find((a) => a.id === h.aba);
    if (!aba) return false;
    await this.selecionar(aba).catch(() => {});
    if (this.vigias.has(id)) return true;
    const fim = Date.now() + limiteMs;
    let olhando = false;
    const t = setInterval(async () => {
      if (!this.handoffs.has(id) || Date.now() > fim) {
        clearInterval(t);
        this.vigias.delete(id);
        return;
      }
      if (olhando || this.parado) return;
      olhando = true;
      try {
        const atual = this.abas.find((a) => a.id === h.aba);
        if (atual && !(await this.temLogin(atual)) && this.handoffs.has(id)) {
          clearInterval(t);
          this.vigias.delete(id);
          this.devolverHandoff(id, quem);
        }
      } finally {
        olhando = false;
      }
    }, intervaloMs);
    t.unref();
    this.vigias.set(id, t);
    return true;
  }

  async confirmarPendente(id: string, quem: string): Promise<Resposta> {
    const p = this.pendentes.get(id);
    if (!p) return { status: 'erro', erro: 'confirmacao_negada', mensagem: 'Pedido inexistente ou expirado.' };
    if (this.parado) return { status: 'erro', erro: 'navegador_indisponivel', mensagem: 'Parado pelo botão Parar.' };
    this.pendentes.delete(id);
    let r: Resposta;
    try {
      await this.sincronizar();
      const aba = this.abas.find((a) => a.id === p.aba);
      if (!aba || dominioDe(aba.url) !== p.dominio) {
        r = {
          status: 'erro',
          erro: 'confirmacao_negada',
          mensagem: 'A aba ou o domínio mudou desde o pedido; refaça a ação.',
        };
        this.encerrar(id, 'cancelado', quem, r);
        return r;
      }
      this.o.log({
        aba: p.aba,
        dominio: p.dominio ?? undefined,
        acao: p.acao,
        decisao: 'confirmado',
        quemConfirmou: quem,
      });
      r = await this.executar(p.acao, p.args, p.aba, true);
    } catch (e: any) {
      r = { status: 'erro', erro: 'erro_motor', mensagem: String(e?.message ?? e) };
    }
    this.encerrar(id, 'confirmado', quem, r);
    return r;
  }

  /**
   * Abre uma aba no site para o Felipe entrar com a conta dele, dentro do perfil da Alice, e espera ele devolver.
   * Só pelo canal de controle: quem pede é o Felipe (pelo app ou pela linha de comando), não o modelo.
   */
  async entrar(url: string): Promise<Resposta> {
    if (this.parado) return { status: 'erro', erro: 'navegador_indisponivel', mensagem: 'Parado pelo botão Parar.' };
    const dominio = dominioDe(url);
    if (!dominio) return { status: 'erro', erro: 'site_bloqueado', mensagem: 'Endereço inválido.' };
    const aberta = await this.abrirAba(url);
    if (aberta.status !== 'ok' || !aberta.aba) return aberta;
    const aba = this.abas.find((a) => a.id === aberta.aba)!;
    return this.criarHandoff(aba, 'login', `Entrar em ${dominio} com a sua conta`, dominio);
  }

  /** Esquece abas, pedidos e hand-offs: o navegador foi trocado ou reconectado, e os ids antigos não valem. */
  reiniciar(motivo = 'O navegador reconectou') {
    for (const id of [...this.pedidos.keys()]) {
      this.encerrar(id, 'cancelado', 'gateway', {
        status: 'erro',
        erro: 'navegador_indisponivel',
        mensagem: `${motivo}; o pedido foi cancelado.`,
      });
    }
    this.abas = [];
    this.iniciado = false;
  }

  /**
   * O modelo espera o desfecho de um pedido (confirmação ou hand-off) sem poder decidir nada.
   * Volta o resultado da ação quando o Felipe confirma, o erro quando ele nega ou o pedido vence,
   * ou "aguardando_usuario" se o prazo da espera acabar antes.
   */
  async aguardar(id: string, segundos = 30): Promise<Resposta> {
    const e = this.esperas.get(String(id));
    if (!e) return { status: 'erro', erro: 'pedido_desconhecido', mensagem: `Não há pedido ${id}.` };
    if (e.final) return e.final;
    const ms = Math.min(Math.max(segundos, 1), 60) * 1000;
    let t: NodeJS.Timeout | undefined;
    const prazo = new Promise<Resposta>((ok) => {
      t = setTimeout(
        () =>
          ok({
            status: 'aguardando_usuario',
            id: String(id),
            motivo: 'O Felipe ainda não respondeu. Pode aguardar de novo.',
          }),
        ms,
      );
    });
    try {
      return await Promise.race([e.pronto, prazo]);
    } finally {
      clearTimeout(t);
    }
  }

  private abrirEspera(id: string) {
    let resolver!: (r: Resposta) => void;
    const pronto = new Promise<Resposta>((ok) => {
      resolver = ok;
    });
    this.esperas.set(id, { pronto, resolver });
  }

  /** Fecha um pedido: tira das listas, guarda o desfecho para quem aguarda e avisa o núcleo. */
  private encerrar(
    id: string,
    desfecho: Desfecho,
    quem?: string,
    resultado?: Resposta,
    extra: { motivo?: string; dominioAtual?: string | null } = {},
  ) {
    const tinha = this.pedidos.has(id);
    this.pendentes.delete(id);
    this.handoffs.delete(id);
    this.pedidos.delete(id);
    this.imagens.delete(id);
    const final: Resposta = resultado ?? {
      status: 'erro',
      erro: desfecho === 'vencido' ? 'confirmacao_vencida' : 'confirmacao_negada',
      mensagem:
        desfecho === 'vencido'
          ? 'O Felipe não respondeu a tempo; nada foi feito.'
          : desfecho === 'cancelado'
            ? 'Pedido cancelado; nada foi feito.'
            : 'O Felipe negou; nada foi feito.',
    };
    const e = this.esperas.get(id);
    if (e && !e.final) {
      e.final = final;
      e.resolver(final);
      setTimeout(() => this.esperas.delete(id), 30 * 60_000).unref();
    }
    if (tinha) this.emitir({ tipo: 'resolvido', id, desfecho, ...(quem ? { quem } : {}), ...extra });
  }

  private async registrarPedido(
    aba: Aba,
    base: Omit<Pedido, 'id' | 'aba' | 'dominio' | 'url' | 'titulo' | 'criado' | 'temImagem'>,
    id: string,
    dominio = dominioDe(aba.url),
    alvo?: string,
  ): Promise<Pedido> {
    const agora = Date.now();
    const img = await this.fotografar(aba, alvo);
    if (img) this.imagens.set(id, img);
    const pedido: Pedido = {
      id,
      aba: aba.id,
      dominio,
      url: aba.url,
      titulo: aba.titulo,
      criado: new Date(agora).toISOString(),
      temImagem: !!img,
      ...base,
    };
    if (base.tipo === 'confirmacao') {
      const min = this.o.confirmacaoMin ?? 10;
      pedido.vence = new Date(agora + min * 60_000).toISOString();
      setTimeout(() => {
        if (!this.pendentes.has(id)) return;
        this.o.log({ aba: aba.id, dominio: pedido.dominio ?? undefined, acao: pedido.acao, decisao: 'vencido' });
        this.encerrar(id, 'vencido', 'prazo');
      }, min * 60_000).unref();
    }
    this.pedidos.set(id, pedido);
    this.abrirEspera(id);
    return pedido;
  }

  /** Foto da aba para o Felipe ver no app o que vai ser feito. Melhor esforço: sem foto, segue sem. */
  private async fotografar(aba: Aba, alvo?: string) {
    try {
      await this.selecionar(aba);
      // Em amarelo, onde a Alice vai mexer: contorno só para a foto, tirado logo depois.
      const marcou =
        !!alvo &&
        !(
          await this.o.motor
            .chamar('browser_evaluate', { target: alvo, function: SCRIPT_DESTACAR })
            .catch(() => ({ erro: true }))
        ).erro;
      const r = await this.o.motor.chamar('browser_take_screenshot', { type: 'jpeg' });
      if (marcou) await this.o.motor.chamar('browser_evaluate', { function: SCRIPT_TIRAR_DESTAQUE }).catch(() => {});
      return r.erro ? undefined : r.imagens[0];
    } catch {
      return undefined;
    }
  }

  private async criarHandoff(
    aba: Aba,
    tipo: TipoHandoff,
    motivo: string,
    dominio?: string | null,
    passo = 1,
  ): Promise<Resposta> {
    const id = randomUUID();
    await this.selecionar(aba).catch(() => {}); // traz a aba para a frente: é nela que o Felipe vai mexer
    // Login, senha e código: a Alice procura os campos na página para o Felipe preencher pelo app.
    const achado = TIPOS_PREENCHIVEIS.has(tipo) ? await this.acharLogin(aba).catch(() => null) : null;
    const pedido = await this.registrarPedido(
      aba,
      {
        tipo: 'hand_off',
        acao: 'hand_off',
        elemento: '',
        efeito: motivo,
        motivo,
        handoff: tipo,
        ...(achado ? { campos: achado.campos, ...(achado.enviar ? { enviar: achado.enviar } : {}) } : {}),
      },
      id,
      dominio ?? dominioDe(aba.url),
    );
    if (achado)
      await this.o.motor.chamar('browser_evaluate', { function: scriptTirarSelos(achado.marca) }).catch(() => {});
    this.handoffs.set(id, { aba: aba.id, motivo, pedido, marca: achado?.marca, passo });
    this.emitir({ tipo: 'pedido', pedido });
    this.o.log({
      aba: aba.id,
      dominio: pedido.dominio ?? undefined,
      acao: 'hand_off',
      decisao: 'aguardando_usuario',
      motivo,
      ...(achado ? { campos: achado.campos.map((c) => c.chave) } : {}),
    });
    return { status: 'aguardando_usuario', id, motivo, aba: aba.id };
  }

  /**
   * Procura na página o formulário de login: campo de senha visível, o de usuário antes dele, ou um campo de
   * código; e o botão de enviar do mesmo formulário. Marca cada um com um atributo com uma marca aleatória deste
   * pedido, para preencher depois exatamente esses elementos. Não lê nenhum valor da página.
   */
  private async acharLogin(aba: Aba) {
    const marca = randomBytes(6).toString('hex');
    const r = await this.o.motor.chamar('browser_evaluate', { function: scriptAcharLogin(marca), format: 'string' });
    const m = /\{[\s\S]*\}/.exec(r.texto);
    if (r.erro || !m) return null;
    const v = JSON.parse(m[0]) as { campos?: { chave: ChaveLogin; rotulo: string }[]; enviar?: string | null };
    const campos = (v.campos ?? [])
      .filter((c) => CHAVES_LOGIN.includes(c.chave))
      .map((c, i) => ({
        chave: c.chave,
        numero: i + 1,
        rotulo: String(c.rotulo || ROTULO_PADRAO[c.chave]).slice(0, 60),
      }));
    if (!campos.length) return null;
    const enviar = v.enviar ? { numero: campos.length + 1, rotulo: String(v.enviar).slice(0, 40) } : undefined;
    return { marca, campos, enviar };
  }

  /**
   * O Felipe digitou no app o que vai em cada campo. O valor vai direto para a página, nunca para o modelo:
   * confere o domínio (anti-página falsa) e o tipo dos campos, preenche, clica em enviar se ele deixou e,
   * se o site pedir mais um passo (senha depois do e-mail, código depois da senha), abre um pedido novo.
   */
  async preencherLogin(
    id: string,
    valores: Partial<Record<ChaveLogin, string>>,
    enviar = true,
    quem = 'nucleo',
  ): Promise<RespostaPreencher> {
    const h = this.handoffs.get(id);
    if (!h || !h.pedido.campos || !h.marca)
      return { status: 'erro', erro: 'pedido_desconhecido', mensagem: 'Não há login esperando com esse id.' };
    if (this.parado) return { status: 'erro', erro: 'parado', mensagem: 'Parado pelo botão Parar.' };
    const chaves = h.pedido.campos.map((c) => c.chave);
    const dados = Object.entries(valores ?? {}).filter(([, v]) => typeof v === 'string' && v.length > 0) as [
      ChaveLogin,
      string,
    ][];
    if (!dados.length || dados.some(([k, v]) => !chaves.includes(k) || v.length > 512 || /[\r\n]/.test(v)))
      return { status: 'erro', erro: 'valores_invalidos', mensagem: 'Preencha só os campos do pedido.' };

    await this.sincronizar();
    const aba = this.abas.find((a) => a.id === h.aba);
    const atual = aba ? dominioDe(aba.url) : null;
    if (!aba || atual !== h.pedido.dominio || !aba.url.startsWith('https://')) {
      // Nada é preenchido: a aba saiu do site do pedido (redirecionamento ou página que imita o site).
      this.o.log({ aba: h.aba, dominio: atual ?? undefined, acao: 'preencher_login', decisao: 'dominio_mudou' });
      const erro = {
        status: 'erro' as const,
        erro: 'dominio_mudou' as const,
        mensagem: `A aba saiu de ${h.pedido.dominio}; nada foi preenchido.`,
        dominioAtual: atual,
      };
      this.encerrar(
        id,
        'cancelado',
        quem,
        { status: 'erro', erro: 'confirmacao_negada', mensagem: erro.mensagem },
        {
          motivo: 'dominio_mudou',
          dominioAtual: atual,
        },
      );
      return erro;
    }

    const sel = (k: string) => `[data-alice-${h.marca}="${k}"]`;
    // Os campos marcados continuam lá e com o tipo certo? Senha só vai para campo de senha.
    const conf = await this.o.motor.chamar('browser_evaluate', {
      function: `() => JSON.stringify([...document.querySelectorAll('[data-alice-${h.marca}]')].map((e) => [e.getAttribute('data-alice-${h.marca}'), e.type || '', e.isConnected]))`,
      format: 'string',
    });
    let tipos: Record<string, string> = {};
    try {
      const m = /\[[\s\S]*\]/.exec(conf.texto);
      tipos = Object.fromEntries((m ? (JSON.parse(m[0]) as [string, string, boolean][]) : []).map(([k, t]) => [k, t]));
    } catch {
      tipos = {};
    }
    const certo = (k: ChaveLogin) =>
      k === 'senha' ? tipos[k] === 'password' : ['text', 'email', 'tel', 'number', ''].includes(tipos[k] ?? 'x');
    if (conf.erro || dados.some(([k]) => !(k in tipos) || !certo(k))) {
      this.o.log({ aba: h.aba, dominio: atual, acao: 'preencher_login', decisao: 'campos_mudaram' });
      return { status: 'erro', erro: 'campos_mudaram', mensagem: 'A página mudou; peça um login novo.' };
    }

    const agora = Date.now();
    this.segredos = this.segredos.filter((s) => s.ate > agora);
    for (const [, v] of dados) if (v.length >= 4) this.segredos.push({ valor: v, ate: agora + 15 * 60_000 });

    await this.selecionar(aba);
    const r = await this.o.motor.chamar('browser_fill_form', {
      fields: dados.map(([k, v]) => ({ target: sel(k), name: ROTULO_PADRAO[k], type: 'textbox', value: v })),
    });
    // a resposta do motor nunca é repassada: pode repetir o que foi digitado
    if (r.erro) {
      this.o.log({ aba: h.aba, dominio: atual, acao: 'preencher_login', decisao: 'erro' });
      return { status: 'erro', erro: 'erro_motor', mensagem: 'Não consegui preencher a página.' };
    }
    const clicou =
      enviar &&
      !!h.pedido.enviar &&
      !!(await this.o.motor.chamar('browser_click', { target: sel('enviar') }).then(
        (x) => !x.erro,
        () => false,
      ));
    aba.refs.clear();
    aba.texto.clear();
    this.o.log({
      aba: h.aba,
      dominio: atual,
      acao: 'preencher_login',
      decisao: 'preenchido',
      campos: dados.map(([k]) => k),
      enviou: clicou,
      quemConfirmou: quem,
    });

    if (!clicou) {
      this.encerrar(id, 'preenchido', quem, {
        status: 'ok',
        aba: h.aba,
        aviso: 'O Felipe preencheu o login pelo app, sem enviar. Faça um snapshot novo antes de agir.',
      });
      return { status: 'ok', desfecho: 'preenchido' };
    }

    // O site pediu mais um passo? (senha depois do e-mail, código depois da senha)
    await this.o.motor.chamar('browser_wait_for', { time: 2 }).catch(() => {});
    await this.sincronizar().catch(() => {});
    const depois = this.abas.find((a) => a.id === h.aba);
    const temMais = depois && dominioDe(depois.url) === atual && (h.passo ?? 1) < 4 && (await this.temLogin(depois));
    if (depois && temMais) {
      const prox = await this.criarHandoff(depois, h.pedido.handoff ?? 'login', h.motivo, atual, (h.passo ?? 1) + 1);
      const novo = prox.status === 'aguardando_usuario' ? this.pedidos.get(prox.id) : undefined;
      if (novo) {
        this.encerrar(id, 'preenchido', quem, prox);
        return { status: 'ok', desfecho: 'proximo_passo', proximo: novo };
      }
    }
    if (atual && (h.pedido.handoff === 'login' || h.pedido.handoff === 'senha' || h.pedido.handoff === '2fa')) {
      this.o.aoLogin?.(atual);
      this.emitir({ tipo: 'login', dominio: atual });
    }
    this.encerrar(id, 'preenchido', quem, {
      status: 'ok',
      aba: h.aba,
      aviso: 'O Felipe entrou pelo app. Faça um snapshot novo antes de agir.',
    });
    return { status: 'ok', desfecho: 'entrou' };
  }

  /** A página tem um campo de login visível? Só olha tipos, sem marcar nada. */
  private async temLogin(aba: Aba): Promise<boolean> {
    await this.selecionar(aba).catch(() => {});
    const r = await this.o.motor
      .chamar('browser_evaluate', {
        function:
          "() => String([...document.querySelectorAll('input')].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (e.type === 'password' || e.autocomplete === 'one-time-code' || /otp|one-time|verifica|c[oó]digo|code|2fa|mfa|token/i.test([e.name, e.id, e.autocomplete, e.getAttribute('aria-label') || '', e.placeholder || ''].join(' '))); }))",
        format: 'string',
      })
      .catch(() => null);
    return !!r && !r.erro && /true/.test(r.texto);
  }

  /** Esconde o que o Felipe digitou num login em qualquer texto que volta ao modelo. */
  private mascarar(t: string): string {
    const agora = Date.now();
    let s = t;
    for (const x of this.segredos) if (x.ate > agora) s = s.split(x.valor).join('••••');
    return s;
  }

  // ---------- entrada: as 15 ações ----------
  async acao(acao: NomeAcao, args: Record<string, any> = {}): Promise<Resposta> {
    // aguardar só lê o desfecho de um pedido: não toca no navegador e vale até com o Parar ligado
    if (acao === 'aguardar') return this.aguardar(String(args.id ?? ''), Number(args.segundos ?? 30));
    if (this.parado) return { status: 'erro', erro: 'navegador_indisponivel', mensagem: 'Parado pelo botão Parar.' };
    try {
      return await this.executar(acao, args, args.aba, false);
    } catch (e: any) {
      this.o.log({ acao, decisao: 'erro', erro: String(e?.message ?? e) });
      const indisponivel =
        /ECONNREFUSED|closed|disconnected|not connected|navegador_indisponivel|did not connect|Extension not found/i.test(
          String(e?.message),
        );
      return {
        status: 'erro',
        erro: indisponivel ? 'navegador_indisponivel' : 'erro_motor',
        mensagem: this.mascarar(String(e?.message ?? e)),
      };
    }
  }

  private async executar(
    acao: NomeAcao,
    args: Record<string, any>,
    abaId: string | undefined,
    confirmado: boolean,
  ): Promise<Resposta> {
    await this.sincronizar();
    if (acao === 'tabs_list') {
      return {
        status: 'ok',
        abas: this.abas
          .filter((a) => a.propria)
          .map((a) => ({
            id: a.id,
            titulo: a.titulo ? embrulhar(this.mascarar(a.titulo), dominioDe(a.url), 300) : '',
            url: a.url,
            dominio: dominioDe(a.url),
            ...([...this.handoffs.values()].some((h) => h.aba === a.id) ? { aguardando_usuario: true } : {}),
          })),
      };
    }
    if (acao === 'tab_open') return this.abrirAba(args.url);
    if (acao === 'hand_off') {
      const aba = this.abaPropria(abaId);
      if ('status' in aba) return aba;
      const tipo = (TIPOS_HANDOFF as readonly string[]).includes(args.tipo) ? (args.tipo as TipoHandoff) : 'outro';
      return this.criarHandoff(aba, tipo, String(args.motivo ?? ''));
    }
    const aba = this.abaPropria(abaId);
    if ('status' in aba) return aba;
    if ([...this.handoffs.values()].some((h) => h.aba === aba.id)) {
      return { status: 'erro', erro: 'navegador_indisponivel', mensagem: 'Aba aguardando o Felipe (hand_off).' };
    }
    if (acao === 'tab_close') return this.fecharAba(aba);

    // destino da checagem: navegação olha a URL de destino; o resto, a URL atual da aba
    let urlAlvo = aba.url;
    if (acao === 'navigate' && args.url) urlAlvo = String(args.url);
    const acaoNav = acao === 'navigate' && !args.url; // voltar/recarregar ficam na lista de sites da aba

    // ref: só vale o do último snapshot desta aba, e só no formato eN (nunca seletor)
    let elemento = '';
    if (args.ref !== undefined || args.campos) {
      const refs: string[] = args.campos ? args.campos.map((c: any) => c.ref) : [args.ref];
      for (const r of refs) {
        if (!/^e\d+$/.test(String(r)) || !aba.refs.has(r)) {
          return {
            status: 'erro',
            erro: 'ref_velho',
            mensagem: `Ref ${r} não pertence ao último snapshot desta aba. Faça um novo snapshot.`,
          };
        }
      }
      elemento = refs.map((r) => aba.refs.get(r)).join('; ');
    }

    const d = decidir({ acao, url: urlAlvo, elemento, rotina: this.o.rotina }, this.o.config());
    if (d.tipo === 'negar') {
      this.o.log({ aba: aba.id, dominio: dominioDe(urlAlvo) ?? undefined, acao, decisao: d.erro, motivo: d.motivo });
      return { status: 'erro', erro: d.erro, mensagem: d.motivo };
    }

    // nunca digitar senha, cartão ou código; falha fechado se não conseguir inspecionar o campo
    if (acao === 'type' || acao === 'fill_form') {
      const refs: string[] = acao === 'type' ? [args.ref] : args.campos.map((c: any) => c.ref);
      for (const r of refs) {
        const motivo = await this.inspecionarCampo(aba, r);
        if (motivo) {
          this.o.log({
            aba: aba.id,
            dominio: dominioDe(aba.url) ?? undefined,
            acao,
            decisao: 'campo_sensivel',
            motivo,
          });
          return {
            status: 'erro',
            erro: 'campo_sensivel',
            mensagem: `Recusado: ${motivo}. Use hand_off para o Felipe fazer este passo.`,
          };
        }
      }
    }

    let precisaConfirmar = d.tipo === 'confirmar' ? d.motivo : null;
    if (!precisaConfirmar && (acao === 'type' || acao === 'fill_form')) {
      const textos: string[] = acao === 'type' ? [args.texto] : args.campos.map((c: any) => String(c.valor));
      const origem = textos.map((t) => this.copiadoDeOutroSite(t, dominioDe(aba.url))).find(Boolean);
      if (origem) precisaConfirmar = `O texto veio de ${origem}; copiar entre sites exige pedido explícito.`;
    }
    if (precisaConfirmar && !confirmado) {
      const id = randomUUID();
      const efeito = descreverEfeito(acao, elemento, args);
      const pedido = await this.registrarPedido(
        aba,
        {
          tipo: 'confirmacao',
          acao,
          elemento: elemento || acao,
          efeito,
          motivo: precisaConfirmar,
          ...(valoresDe(acao, args) ? { valores: valoresDe(acao, args) } : {}),
          sensivel: acaoSensivel(acao, elemento),
        },
        id,
        undefined,
        acao === 'fill_form' ? args.campos?.[0]?.ref : args.ref,
      );
      this.pendentes.set(id, {
        id,
        acao,
        args,
        aba: aba.id,
        dominio: pedido.dominio,
        elemento,
        criado: Date.now(),
      });
      this.emitir({ tipo: 'pedido', pedido });
      this.o.log({
        aba: aba.id,
        dominio: dominioDe(aba.url) ?? undefined,
        acao,
        decisao: 'pediu_confirmacao',
        motivo: precisaConfirmar,
      });
      return {
        status: 'needs_confirmation',
        id,
        site: dominioDe(aba.url),
        elemento: elemento || acao,
        efeito,
        motivo: precisaConfirmar,
      };
    }

    await this.selecionar(aba);
    const r = await this.rodarNoMotor(acao, args, aba, acaoNav);
    this.o.log({
      aba: aba.id,
      dominio: dominioDe(aba.url) ?? undefined,
      acao,
      decisao: confirmado ? 'permitido_confirmado' : 'permitido',
    });
    return r;
  }

  // ---------- abas ----------
  private abaPropria(id: string | undefined): Aba | Resposta {
    const a = this.abas.find((x) => x.id === id);
    if (!a || !a.propria)
      return {
        status: 'erro',
        erro: 'aba_nao_permitida',
        mensagem: `Aba ${id ?? '(sem id)'} não é do grupo da Alice.`,
      };
    return a;
  }
  private async sincronizar() {
    const r = await this.o.motor.chamar('browser_tabs', { action: 'list' });
    this.reconciliar(r.texto);
  }
  private reconciliar(texto: string) {
    const lista = texto
      .split('\n')
      .map((l) => LINHA_ABA.exec(l.trim()))
      .filter(Boolean)
      .map((m) => ({ titulo: m![3]!, url: m![4]! }));
    if (!lista.length) return;
    const antigas = this.abas;
    const novas: Aba[] = [];
    let p = 0;
    for (let i = 0; i < lista.length; i++) {
      const t = lista[i]!;
      // abas fechadas pela própria página: pula as antigas até achar a mesma URL (só quando a lista encolheu)
      if (antigas.length > lista.length) {
        const k = antigas.findIndex((v, j) => j >= p && v.url === t.url);
        if (k >= 0) p = k;
      }
      const velha = antigas[p++];
      if (velha) {
        if (velha.url !== t.url) velha.refs.clear();
        novas.push({ ...velha, url: t.url, titulo: t.titulo, refs: velha.refs });
      } else {
        novas.push({
          id: `t${++this.seq}`,
          propria: this.iniciado || this.o.abasIniciaisSaoDela,
          url: t.url,
          titulo: t.titulo,
          refs: new Map(),
          texto: new Map(),
        });
      }
    }
    this.iniciado = true;
    this.abas = novas;
  }
  private indice(aba: Aba) {
    return this.abas.indexOf(aba);
  }
  private async selecionar(aba: Aba) {
    await this.o.motor.chamar('browser_tabs', { action: 'select', index: this.indice(aba) });
  }

  private async abrirAba(url?: string): Promise<Resposta> {
    if (url) {
      const d = decidir({ acao: 'tab_open', url }, this.o.config());
      if (d.tipo === 'negar') {
        this.o.log({ acao: 'tab_open', dominio: dominioDe(url) ?? undefined, decisao: d.erro });
        return { status: 'erro', erro: d.erro, mensagem: d.motivo };
      }
    }
    const r = await this.o.motor.chamar('browser_tabs', { action: 'new' });
    this.reconciliar(r.texto);
    const nova = this.abas[this.abas.length - 1]!;
    nova.propria = true;
    this.o.log({ aba: nova.id, acao: 'tab_open', decisao: 'permitido' });
    if (url) return this.executar('navigate', { aba: nova.id, url }, nova.id, false);
    return { status: 'ok', aba: nova.id, url: nova.url, dominio: dominioDe(nova.url) };
  }
  private async fecharAba(aba: Aba): Promise<Resposta> {
    await this.o.motor.chamar('browser_tabs', { action: 'close', index: this.indice(aba) });
    this.o.log({ aba: aba.id, acao: 'tab_close', decisao: 'permitido' });
    this.abas = this.abas.filter((a) => a !== aba);
    return { status: 'ok' };
  }

  // ---------- motor ----------
  private async inspecionarCampo(aba: Aba, ref: string): Promise<string | null> {
    await this.selecionar(aba);
    const r = await this.o.motor.chamar('browser_evaluate', {
      target: ref,
      format: 'json',
      function: `(el) => { const l = (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute('aria-label') || el.placeholder || ''; return JSON.stringify({ tipo: el.type, autocomplete: el.autocomplete || el.getAttribute('autocomplete') || '', nome: el.name || '', id: el.id || '', rotulo: l }); }`,
    });
    const m = /\{[^{}]*\}/.exec(r.texto.replace(/\\"/g, '"'));
    if (r.erro || !m) return 'não consegui inspecionar o campo';
    try {
      return campoSensivel(JSON.parse(m[0]));
    } catch {
      return 'não consegui inspecionar o campo';
    }
  }

  private copiadoDeOutroSite(texto: string, dominio: string | null): string | null {
    if (!texto || texto.length < 12) return null;
    for (const [d, trechos] of this.lidos) if (d !== dominio && trechos.some((t) => t.includes(texto))) return d;
    return null;
  }
  private lembrar(dominio: string | null, texto: string) {
    if (!dominio) return;
    const l = this.lidos.get(dominio) ?? [];
    l.push(this.mascarar(texto).slice(0, 50000));
    this.lidos.set(dominio, l.slice(-5));
  }

  private async rodarNoMotor(
    acao: NomeAcao,
    a: Record<string, any>,
    aba: Aba,
    _voltarOuRecarregar: boolean,
  ): Promise<Resposta> {
    const m = this.o.motor;
    const lim = this.o.limiteTexto ?? 20000;
    let r: RespostaMotor;
    switch (acao) {
      case 'navigate':
        r = a.url
          ? await m.chamar('browser_navigate', { url: a.url })
          : a.acao === 'voltar'
            ? await m.chamar('browser_navigate_back', {})
            : await m.chamar('browser_navigate', { url: aba.url });
        aba.refs.clear();
        break;
      case 'snapshot': {
        r = await m.chamar('browser_snapshot', {});
        const yaml = /```yaml\n([\s\S]*?)```/.exec(r.texto)?.[1] ?? r.texto;
        aba.refs = this.indexarRefs(yaml);
        const filtrado = this.filtrarSnapshot(yaml, a);
        this.lembrar(dominioDe(aba.url), yaml);
        return this.depois(aba, filtrado, lim);
      }
      case 'read_text': {
        r = await m.chamar('browser_evaluate', { function: '() => document.body.innerText', format: 'string' });
        const txt = r.texto.replace(/^### Result\n/, '').split(/\n### /)[0]!;
        this.lembrar(dominioDe(aba.url), txt);
        return this.depois(aba, txt, lim);
      }
      case 'screenshot':
        r = await m.chamar('browser_take_screenshot', a.ref ? { target: a.ref, element: aba.refs.get(a.ref) } : {});
        return this.depois(aba, '', lim, r.imagens);
      case 'click':
        r = await m.chamar('browser_click', { target: a.ref, element: aba.refs.get(a.ref) });
        break;
      case 'type':
        r = await m.chamar('browser_type', { target: a.ref, text: a.texto, element: aba.refs.get(a.ref) });
        break;
      case 'fill_form':
        r = await m.chamar('browser_fill_form', {
          fields: a.campos.map((c: any) => ({
            target: c.ref,
            name: aba.refs.get(c.ref) ?? c.ref,
            type: c.tipo ?? 'textbox',
            value: String(c.valor),
          })),
        });
        break;
      case 'select_option':
        r = await m.chamar('browser_select_option', { target: a.ref, values: a.valores, element: aba.refs.get(a.ref) });
        break;
      case 'press_key':
        r = await m.chamar('browser_press_key', { key: a.tecla });
        break;
      case 'wait_for':
        r = await m.chamar('browser_wait_for', { time: a.segundos, text: a.texto_aparece, textGone: a.texto_some });
        break;
      case 'handle_dialog':
        r = await m.chamar('browser_handle_dialog', { accept: a.aceitar === true });
        break;
      default:
        return { status: 'erro', erro: 'erro_motor', mensagem: `Ação sem tradução: ${acao}` };
    }
    if (r.erro)
      return {
        status: 'erro',
        erro: 'erro_motor',
        mensagem: embrulhar(this.mascarar(r.texto), dominioDe(aba.url), 2000),
      };
    if (['click', 'type', 'fill_form', 'select_option', 'press_key', 'handle_dialog', 'wait_for'].includes(acao))
      aba.refs.clear(); // a página pode ter mudado
    return this.depois(aba, '', lim);
  }

  /** Relê as abas depois da ação; redirecionamento ou clique que cai em site bloqueado não devolve conteúdo. */
  private async depois(aba: Aba, conteudo: string, lim: number, imagens?: RespostaMotor['imagens']): Promise<Resposta> {
    await this.sincronizar();
    const atual = this.abas.find((a) => a.id === aba.id) ?? aba;
    const nivel = nivelDe(atual.url, this.o.config());
    if (nivel === 'bloqueado') {
      await this.o.motor.chamar('browser_navigate', { url: 'about:blank' }).catch(() => {});
      this.o.log({
        aba: aba.id,
        dominio: dominioDe(atual.url) ?? undefined,
        acao: 'pos_checagem',
        decisao: 'site_bloqueado',
      });
      return {
        status: 'erro',
        erro: 'site_bloqueado',
        mensagem: `A aba foi parar num domínio bloqueado (${dominioDe(atual.url) ?? atual.url}) e foi limpa.`,
      };
    }
    const dom = dominioDe(atual.url);
    return {
      status: 'ok',
      aba: aba.id,
      url: atual.url,
      dominio: dom,
      ...(conteudo ? { conteudo: embrulhar(this.mascarar(conteudo), dom, lim) } : {}),
      ...(imagens?.length ? { imagens } : {}),
    };
  }

  private indexarRefs(yaml: string) {
    const refs = new Map<string, string>();
    for (const l of yaml.split('\n')) {
      const ref = /\[ref=(e\d+)\]/.exec(l)?.[1];
      if (!ref) continue;
      refs.set(
        ref,
        l
          .replace(/\[ref=e\d+\]|\[[a-z]+(=[^\]]*)?\]/g, '')
          .replace(/^\s*-\s*/, '')
          .replace(/:\s*$/, '')
          .trim(),
      );
    }
    return refs;
  }
  private filtrarSnapshot(yaml: string, a: Record<string, any>) {
    let linhas = yaml.split('\n');
    if (a.ramo) {
      const i = linhas.findIndex((l) => l.includes(`[ref=${a.ramo}]`));
      if (i >= 0) {
        const ind = linhas[i]!.search(/\S/);
        let f = i + 1;
        while (f < linhas.length && (linhas[f]!.search(/\S/) > ind || !linhas[f]!.trim())) f++;
        linhas = linhas.slice(i, f);
      }
    }
    if (a.so_interativos) linhas = linhas.filter((l) => INTERATIVOS.test(l));
    if (a.filtro_texto) {
      const t = String(a.filtro_texto).toLowerCase();
      linhas = linhas.filter((l) => l.toLowerCase().includes(t));
    }
    return linhas.join('\n');
  }
}

const corta = (t: unknown) => {
  const s = String(t ?? '');
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
};

function valoresDe(acao: NomeAcao, a: Record<string, any>): string[] | undefined {
  if (acao === 'type') return [corta(a.texto)];
  if (acao === 'fill_form') return (a.campos ?? []).map((c: any) => corta(c.valor));
  if (acao === 'select_option') return (a.valores ?? []).map(corta);
  if (acao === 'press_key') return [corta(a.tecla)];
  return undefined;
}

/** Frase curta, em português, do que a ação vai fazer. Vai para o app; o modelo recebe a mesma. */
export function descreverEfeito(acao: NomeAcao, elemento: string, a: Record<string, any>): string {
  const alvo = elemento || 'a página';
  switch (acao) {
    case 'click':
      return `Clicar em ${alvo}`;
    case 'type':
      return `Digitar em ${alvo}`;
    case 'fill_form':
      return `Preencher ${(a.campos ?? []).length} campo(s): ${alvo}`;
    case 'select_option':
      return `Escolher opção em ${alvo}`;
    case 'press_key':
      return `Apertar ${corta(a.tecla)}`;
    case 'handle_dialog':
      return a.aceitar === true ? 'Aceitar o aviso da página' : 'Recusar o aviso da página';
    default:
      return `${acao} ${elemento}`.trim();
  }
}

const CHAVES_LOGIN: ChaveLogin[] = ['usuario', 'senha', 'codigo'];
const ROTULO_PADRAO: Record<string, string> = {
  usuario: 'Usuário',
  senha: 'Senha',
  codigo: 'Código',
  enviar: 'Entrar',
};
const TIPOS_PREENCHIVEIS = new Set<TipoHandoff>(['login', 'senha', '2fa']);

/** Script que roda na página: acha e marca os campos de login. Só lê tipos e rótulos, nunca valores. */
export function scriptAcharLogin(marca: string): string {
  if (!/^[0-9a-f]+$/.test(marca)) throw new Error('marca inválida');
  return `() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.disabled && !e.readOnly; };
  const rot = (e) => ((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('aria-label') || e.placeholder || '').trim();
  const dica = (e) => [e.name, e.id, e.autocomplete, rot(e)].join(' ');
  const ins = [...document.querySelectorAll('input')].filter(vis);
  const texto = (e) => ['text', 'email', 'tel', 'number', ''].includes(e.type);
  const senha = ins.find((e) => e.type === 'password');
  const ehCodigo = (e) => e.autocomplete === 'one-time-code' || (texto(e) && /otp|one-time|verifica|c[oó]digo|code|2fa|mfa|token/i.test(dica(e)));
  const ehUsuario = (e) => (e.type === 'email' || (texto(e) && /user|e-?mail|login|cpf|celular|phone|telefone|usu[aá]rio|conta/i.test(dica(e)))) && !ehCodigo(e);
  const achados = [];
  if (senha) {
    const antes = ins.filter((e) => texto(e) && !ehCodigo(e) && (e.compareDocumentPosition(senha) & Node.DOCUMENT_POSITION_FOLLOWING));
    const mesmo = antes.filter((e) => e.form && e.form === senha.form);
    const u = (mesmo.length ? mesmo : antes).pop();
    if (u) achados.push(['usuario', u]);
    achados.push(['senha', senha]);
  } else {
    const c = ins.find(ehCodigo);
    if (c) achados.push(['codigo', c]);
    else { const u = ins.find(ehUsuario); if (u) achados.push(['usuario', u]); }
  }
  const campos = [];
  for (const [k, e] of achados) { e.setAttribute('data-alice-${marca}', k); campos.push({ chave: k, rotulo: rot(e).slice(0, 60) }); }
  let enviar = null;
  const base = achados.length ? achados[achados.length - 1][1] : null;
  const form = base && base.form;
  if (form) {
    const b = [...form.querySelectorAll('button, input[type=submit]')].find((x) => vis(x) && (x.type === 'submit' || x.tagName === 'BUTTON' && !x.getAttribute('type')));
    if (b) { b.setAttribute('data-alice-${marca}', 'enviar'); enviar = (b.innerText || b.value || b.getAttribute('aria-label') || 'Entrar').trim().slice(0, 40); }
  }
  // Selos numerados por cima dos campos, só para a foto que vai ao app; saem logo depois (tirarSelos).
  const marcados = [...document.querySelectorAll('[data-alice-${marca}]')];
  marcados.forEach((e, i) => {
    const r = e.getBoundingClientRect();
    const caixa = document.createElement('div');
    caixa.setAttribute('data-alice-selo-${marca}', '');
    caixa.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #F2B544;border-radius:6px;box-sizing:border-box;' +
      'left:' + (r.left - 4) + 'px;top:' + (r.top - 4) + 'px;width:' + (r.width + 8) + 'px;height:' + (r.height + 8) + 'px';
    const n = document.createElement('div');
    n.textContent = String(i + 1);
    n.style.cssText = 'position:absolute;left:-12px;top:-12px;width:22px;height:22px;border-radius:50%;background:#3438D1;color:#fff;font:700 12px/22px sans-serif;text-align:center';
    caixa.appendChild(n);
    document.body.appendChild(caixa);
  });
  return JSON.stringify({ campos, enviar });
}`;
}

/** Contorno amarelo por cima do alvo, numa caixa à parte (não mexe no estilo do elemento). */
const SCRIPT_DESTACAR = `(el) => {
  const r = el.getBoundingClientRect();
  const c = document.createElement('div');
  c.setAttribute('data-alice-destaque', '');
  c.style.cssText = 'position:absolute;pointer-events:none;z-index:2147483647;border:3px solid #F2B544;border-radius:6px;box-sizing:border-box';
  c.style.left = r.left + window.scrollX - 6 + 'px';
  c.style.top = r.top + window.scrollY - 6 + 'px';
  c.style.width = r.width + 12 + 'px';
  c.style.height = r.height + 12 + 'px';
  document.body.appendChild(c);
  return 'ok';
}`;
const SCRIPT_TIRAR_DESTAQUE =
  "() => { document.querySelectorAll('[data-alice-destaque]').forEach((e) => e.remove()); return 'ok'; }";

export function scriptTirarSelos(marca: string): string {
  if (!/^[0-9a-f]+$/.test(marca)) throw new Error('marca inválida');
  return `() => { document.querySelectorAll('[data-alice-selo-${marca}]').forEach((e) => e.remove()); return 'ok'; }`;
}
