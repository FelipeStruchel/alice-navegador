import { randomUUID } from 'node:crypto';
import { embrulhar } from './conteudo.ts';
import { type ConfigSites, campoSensivel, decidir, dominioDe, nivelDe } from './politica.ts';
import { ACOES, type ErroTipo, type NomeAcao } from './tipos.ts';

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
  | { status: 'aguardando_usuario'; id: string; motivo: string }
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

export type OpcoesGateway = {
  motor: Motor;
  config: () => ConfigSites;
  log: (r: any) => void;
  abasIniciaisSaoDela: boolean;
  rotina?: boolean;
  limiteTexto?: number;
};

const LINHA_ABA = /^- (\d+): (\(current\) )?\[(.*?)\]\((.*)\)\s*$/;
const INTERATIVOS =
  /^(\s*)- (button|link|textbox|checkbox|radio|combobox|searchbox|slider|switch|menuitem|tab|option|spinbutton)\b/;

export class Gateway {
  private abas: Aba[] = [];
  private seq = 0;
  private pendentes = new Map<string, Pendente>();
  private handoffs = new Map<string, { aba: string; motivo: string }>();
  private parado = false;
  private iniciado = false;
  /** Texto lido por domínio, para barrar copiar de um site para outro sem pedido explícito. */
  private lidos = new Map<string, string[]>();
  private o: OpcoesGateway;
  constructor(o: OpcoesGateway) {
    this.o = o;
  }

  // ---------- controle (só o núcleo; nunca exposto como ferramenta MCP) ----------
  listarPendentes() {
    return [...this.pendentes.values()].map(({ id, acao, dominio, elemento }) => ({ id, acao, dominio, elemento }));
  }
  parar() {
    this.parado = true;
    this.pendentes.clear();
    this.o.log({ acao: 'parar', decisao: 'parado' });
  }
  retomar() {
    this.parado = false;
  }
  negarPendente(id: string, quem: string) {
    const p = this.pendentes.get(id);
    if (!p) return false;
    this.pendentes.delete(id);
    this.o.log({
      aba: p.aba,
      dominio: p.dominio ?? undefined,
      acao: p.acao,
      decisao: 'confirmacao_negada',
      quemConfirmou: quem,
    });
    return true;
  }
  devolverHandoff(id: string) {
    const h = this.handoffs.get(id);
    if (!h) return false;
    this.handoffs.delete(id);
    const a = this.abas.find((x) => x.id === h.aba);
    if (a) {
      a.refs.clear();
      a.texto.clear();
    } // a página mudou: refs velhos
    this.o.log({ aba: h.aba, acao: 'hand_off', decisao: 'devolvido' });
    return true;
  }
  async confirmarPendente(id: string, quem: string): Promise<Resposta> {
    const p = this.pendentes.get(id);
    if (!p) return { status: 'erro', erro: 'confirmacao_negada', mensagem: 'Pedido inexistente ou expirado.' };
    this.pendentes.delete(id);
    await this.sincronizar();
    const aba = this.abas.find((a) => a.id === p.aba);
    if (!aba || dominioDe(aba.url) !== p.dominio) {
      return {
        status: 'erro',
        erro: 'confirmacao_negada',
        mensagem: 'A aba ou o domínio mudou desde o pedido; refaça a ação.',
      };
    }
    this.o.log({
      aba: p.aba,
      dominio: p.dominio ?? undefined,
      acao: p.acao,
      decisao: 'confirmado',
      quemConfirmou: quem,
    });
    return this.executar(p.acao, p.args, p.aba, true);
  }

  // ---------- entrada: as 15 ações ----------
  async acao(acao: NomeAcao, args: Record<string, any> = {}): Promise<Resposta> {
    if (this.parado) return { status: 'erro', erro: 'navegador_indisponivel', mensagem: 'Parado pelo botão Parar.' };
    try {
      return await this.executar(acao, args, args.aba, false);
    } catch (e: any) {
      this.o.log({ acao, decisao: 'erro', erro: String(e?.message ?? e) });
      const indisponivel = /ECONNREFUSED|closed|disconnected|not connected|navegador_indisponivel/i.test(
        String(e?.message),
      );
      return {
        status: 'erro',
        erro: indisponivel ? 'navegador_indisponivel' : 'erro_motor',
        mensagem: String(e?.message ?? e),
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
            titulo: a.titulo ? embrulhar(a.titulo, dominioDe(a.url), 300) : '',
            url: a.url,
            dominio: dominioDe(a.url),
          })),
      };
    }
    if (acao === 'tab_open') return this.abrirAba(args.url);
    if (acao === 'hand_off') {
      const aba = this.abaPropria(abaId);
      if ('status' in aba) return aba;
      const id = randomUUID();
      this.handoffs.set(id, { aba: aba.id, motivo: args.motivo });
      this.o.log({
        aba: aba.id,
        dominio: dominioDe(aba.url) ?? undefined,
        acao,
        decisao: 'aguardando_usuario',
        motivo: args.motivo,
      });
      return { status: 'aguardando_usuario', id, motivo: String(args.motivo) };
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
      this.pendentes.set(id, {
        id,
        acao,
        args,
        aba: aba.id,
        dominio: dominioDe(aba.url),
        elemento,
        criado: Date.now(),
      });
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
        efeito: `${acao} ${elemento}`.trim(),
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
    l.push(texto.slice(0, 50000));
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
    if (r.erro) return { status: 'erro', erro: 'erro_motor', mensagem: embrulhar(r.texto, dominioDe(aba.url), 2000) };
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
      ...(conteudo ? { conteudo: embrulhar(conteudo, dom, lim) } : {}),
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
