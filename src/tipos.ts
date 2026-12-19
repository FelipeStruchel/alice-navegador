export type Classe = 'leitura' | 'navegacao' | 'escrita' | 'controle';
export type Nivel = 'bloqueado' | 'leitura' | 'confirmar' | 'livre';

export const ACOES = {
  tabs_list: 'leitura',
  tab_open: 'navegacao',
  tab_close: 'navegacao',
  navigate: 'navegacao',
  snapshot: 'leitura',
  read_text: 'leitura',
  screenshot: 'leitura',
  click: 'escrita',
  type: 'escrita',
  fill_form: 'escrita',
  select_option: 'escrita',
  press_key: 'escrita',
  wait_for: 'leitura',
  handle_dialog: 'escrita',
  hand_off: 'controle',
  aguardar: 'controle',
} as const satisfies Record<string, Classe>;
export type NomeAcao = keyof typeof ACOES;

export type Decisao =
  { tipo: 'permitir' } | { tipo: 'confirmar'; motivo: string } | { tipo: 'negar'; erro: ErroTipo; motivo: string };

export type ErroTipo =
  | 'site_bloqueado'
  | 'site_somente_leitura'
  | 'campo_sensivel'
  | 'ref_velho'
  | 'aba_nao_permitida'
  | 'confirmacao_negada'
  | 'confirmacao_vencida'
  | 'pedido_desconhecido'
  | 'navegador_indisponivel'
  | 'somente_leitura_rotina';

/** Por que a Alice devolveu um passo ao Felipe. `login` grava o site na lista de logins do perfil dela. */
export const TIPOS_HANDOFF = ['login', 'senha', '2fa', 'captcha', 'pagamento', 'outro'] as const;
export type TipoHandoff = (typeof TIPOS_HANDOFF)[number];
