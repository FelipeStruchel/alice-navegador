import { ACOES, type Decisao, type Nivel, type NomeAcao } from './tipos.ts';

// Domínios que começam bloqueados: bancos, corretoras, carteiras, gerenciadores de senha.
export const BLOQUEADOS_PADRAO = [
  'nubank.com.br',
  'itau.com.br',
  'bradesco.com.br',
  'santander.com.br',
  'bb.com.br',
  'caixa.gov.br',
  'inter.co',
  'c6bank.com.br',
  'btgpactual.com',
  'xpi.com.br',
  'clear.com.br',
  'rico.com.vc',
  'binance.com',
  'coinbase.com',
  'mercadobitcoin.com.br',
  'metamask.io',
  '1password.com',
  'bitwarden.com',
  'lastpass.com',
  'dashlane.com',
  'keepersecurity.com',
  'paypal.com',
];

export type ConfigSites = { sites: Record<string, Nivel>; padrao?: Nivel };

export function dominioDe(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

function casa(host: string, padrao: string) {
  return host === padrao || host.endsWith(`.${padrao}`);
}

/** Nível de um domínio. Fora da lista: só leitura. Esquema não-web (chrome://, file:) é bloqueado. */
export function nivelDe(url: string, cfg: ConfigSites): Nivel {
  const host = dominioDe(url);
  if (!host) return url === 'about:blank' ? 'leitura' : 'bloqueado';
  // o padrão mais específico (mais longo) vence; bloqueio padrão vale se o Felipe não listou o domínio
  let melhor: { len: number; nivel: Nivel } | null = null;
  for (const [p, nivel] of Object.entries(cfg.sites)) {
    if (casa(host, p) && (!melhor || p.length > melhor.len)) melhor = { len: p.length, nivel };
  }
  if (melhor) return melhor.nivel;
  if (BLOQUEADOS_PADRAO.some((p) => casa(host, p))) return 'bloqueado';
  return cfg.padrao ?? 'leitura';
}

const ACAO_SENSIVEL =
  /\b(enviar|submit|send|comprar|buy|purchase|pagar|pay|checkout|finalizar|postar|post|publicar|publish|tweet|excluir|apagar|deletar|delete|remove|remover|confirmar pedido|place order)\b/i;

/** Clicar em enviar, comprar, postar ou excluir (e afins): no app, o sim pelo celular pede a digital. */
export function acaoSensivel(acao: NomeAcao, elemento?: string): boolean {
  if (acao === 'press_key' || acao === 'handle_dialog') return true;
  return !!elemento && ACAO_SENSIVEL.test(elemento);
}

export type Contexto = {
  acao: NomeAcao;
  /** URL da aba no momento da ação (ou destino, para navegação). */
  url: string;
  /** Papel e nome do elemento alvo, quando houver. */
  elemento?: string;
  rotina?: boolean; // sem ninguém para confirmar: só leitura
};

export function decidir(ctx: Contexto, cfg: ConfigSites): Decisao {
  const classe = ACOES[ctx.acao];
  if (classe === 'controle') return { tipo: 'permitir' };
  const nivel = nivelDe(ctx.url, cfg);
  if (nivel === 'bloqueado') {
    return { tipo: 'negar', erro: 'site_bloqueado', motivo: `Domínio bloqueado: ${dominioDe(ctx.url) ?? ctx.url}` };
  }
  if (classe === 'leitura' || classe === 'navegacao') return { tipo: 'permitir' };
  // escrita
  if (ctx.rotina) return { tipo: 'negar', erro: 'somente_leitura_rotina', motivo: 'Rotinas agendadas só podem ler.' };
  if (nivel === 'leitura') {
    return { tipo: 'negar', erro: 'site_somente_leitura', motivo: `Site em modo só leitura: ${dominioDe(ctx.url)}` };
  }
  if (nivel === 'confirmar') return { tipo: 'confirmar', motivo: 'Site exige confirmação para escrever.' };
  if (ctx.elemento && ACAO_SENSIVEL.test(ctx.elemento)) {
    return { tipo: 'confirmar', motivo: 'Envio, compra, postagem ou exclusão sempre pede confirmação.' };
  }
  if (ctx.acao === 'press_key' || ctx.acao === 'handle_dialog') {
    return { tipo: 'confirmar', motivo: 'Tecla/diálogo pode enviar ou confirmar algo.' };
  }
  return { tipo: 'permitir' };
}

export type AtributosCampo = { tipo?: string; autocomplete?: string; nome?: string; id?: string; rotulo?: string };
const RE_CARTAO = /(card|cartao|cartão|cc-|cvv|cvc|security.?code|numero.?do.?cartao|expir)/i;
const RE_CODIGO = /(otp|one-time|verification|verificacao|verificação|2fa|mfa|token|codigo.?de.?seguranca|código.?de)/i;

/** Campos que a Alice nunca digita. Retorna o motivo, ou null se o campo é comum. */
export function campoSensivel(a: AtributosCampo): string | null {
  const ac = (a.autocomplete ?? '').toLowerCase();
  if ((a.tipo ?? '').toLowerCase() === 'password' || ac.includes('password')) return 'campo de senha';
  if (ac.startsWith('cc-') || RE_CARTAO.test([a.nome, a.id, a.rotulo].join(' '))) return 'campo de cartão';
  if (ac === 'one-time-code' || RE_CODIGO.test([a.nome, a.id, a.rotulo].join(' ')))
    return 'campo de código de verificação';
  return null;
}

/** Bancos, corretoras, carteiras e cofres de senha ficam bloqueados: nem a lista do Felipe libera pelo app. */
export function sempreBloqueado(dominio: string): boolean {
  return BLOQUEADOS_PADRAO.some((p) => casa(dominio, p));
}
