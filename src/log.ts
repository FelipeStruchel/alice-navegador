import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Registro = {
  aba?: string;
  dominio?: string;
  acao: string;
  decisao: string;
  motivo?: string;
  quemConfirmou?: string;
  erro?: string;
};

/** Log local em JSON por linha: hora, aba, domínio, ação, decisão, quem confirmou. Nunca grava valores digitados. */
export function criarLog(arquivo: string) {
  mkdirSync(dirname(arquivo), { recursive: true });
  return (r: Registro) =>
    appendFileSync(arquivo, JSON.stringify({ hora: new Date().toISOString(), ...r }) + '\n', { mode: 0o600 });
}
