import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Preferências que o perfil da Alice sempre tem: o Chrome não oferece salvar senha nem preencher cartão
 * ou endereço. O Felipe faz o login nos sites dentro do perfil dela (hand_off), o Chrome guarda só a sessão
 * (cookies) e nenhuma senha fica salva no perfil.
 */
export const PREFERENCIAS_SEM_SENHA = {
  credentials_enable_service: false,
  credentials_enable_autosignin: false,
  profile: { password_manager_enabled: false },
  autofill: { profile_enabled: false, credit_card_enabled: false },
} as const;

type Objeto = Record<string, unknown>;
const ehObjeto = (v: unknown): v is Objeto => !!v && typeof v === 'object' && !Array.isArray(v);

function mesclar(base: unknown, extra: Objeto): Objeto {
  const saida: Objeto = { ...(ehObjeto(base) ? base : {}) };
  for (const [k, v] of Object.entries(extra)) saida[k] = ehObjeto(v) ? mesclar(saida[k], v) : v;
  return saida;
}

/**
 * Grava as preferências em `<perfil>/Default/Preferences` antes de o Chrome abrir.
 * Só deve rodar com o Chrome do perfil fechado (o Chrome reescreve o arquivo ao sair).
 * Mantém o resto do arquivo. Se o arquivo estiver corrompido, não mexe e avisa.
 */
export function prepararPerfil(pastaPerfil: string): 'criado' | 'atualizado' | 'ja_estava' | 'ilegivel' {
  const pasta = join(pastaPerfil, 'Default');
  const arquivo = join(pasta, 'Preferences');
  let atual: unknown = {};
  let existia = false;
  if (existsSync(arquivo)) {
    existia = true;
    try {
      atual = JSON.parse(readFileSync(arquivo, 'utf8'));
    } catch {
      return 'ilegivel';
    }
  }
  const novo = mesclar(atual, PREFERENCIAS_SEM_SENHA);
  if (existia && JSON.stringify(novo) === JSON.stringify(atual)) return 'ja_estava';
  mkdirSync(pasta, { recursive: true });
  writeFileSync(arquivo, JSON.stringify(novo));
  return existia ? 'atualizado' : 'criado';
}
