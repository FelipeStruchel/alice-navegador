import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Sites em que o Felipe já entrou dentro do perfil da Alice. Guarda só o domínio e as datas:
 * nada de usuário, senha ou cookie. A sessão em si fica no perfil do Chrome dela.
 */
export type Login = { dominio: string; desde: string; ultimo: string };

export class Logins {
  private arquivo: string;
  constructor(arquivo: string) {
    this.arquivo = arquivo;
  }
  listar(): Login[] {
    if (!existsSync(this.arquivo)) return [];
    try {
      const v = JSON.parse(readFileSync(this.arquivo, 'utf8'));
      return Array.isArray(v) ? v.filter((x) => typeof x?.dominio === 'string') : [];
    } catch {
      return [];
    }
  }
  registrar(dominio: string, agora = new Date()): Login {
    const lista = this.listar();
    const quando = agora.toISOString();
    let item = lista.find((l) => l.dominio === dominio);
    if (item) item.ultimo = quando;
    else {
      item = { dominio, desde: quando, ultimo: quando };
      lista.push(item);
    }
    lista.sort((a, b) => a.dominio.localeCompare(b.dominio));
    mkdirSync(dirname(this.arquivo), { recursive: true, mode: 0o700 });
    const tmp = `${this.arquivo}.tmp`;
    writeFileSync(tmp, JSON.stringify(lista, null, 2), { mode: 0o600 });
    renameSync(tmp, this.arquivo);
    return item;
  }
}
