import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { Evento, Gateway } from './gateway.ts';
import type { Logins } from './logins.ts';

export type ExtrasControle = {
  logins?: Logins;
  modo?: () => string;
  /** Painel do app: lê e muda modo, níveis por site e o visual da extensão. */
  config?: { ler: () => unknown; mudar: (m: any) => { ok: true } | { erro: string } };
  /** Conectores: se há um Chrome (ou o Edge que você escolheu) para usar, sem caminhos. */
  chrome?: () => { achado: boolean; nome: string | null; edge: boolean };
  /** O teste do fim de "Ligar o navegador": abre e fecha uma página no Chrome da Alice. */
  testar?: () => Promise<{ ok: true } | { ok: false; erro: string }>;
};

const LIMITE_CORPO = 16 * 1024;
const BATIMENTO_MS = 15_000;

/**
 * Canal de controle só do núcleo da Alice: confirmar/negar ação pendente, devolver hand-off, parar,
 * entrar num site no perfil da Alice e acompanhar tudo por eventos. Fica em HTTP local separado,
 * com token próprio; não é ferramenta MCP, então o modelo não enxerga. Detalhes em docs/confirmacao-pelo-app.md.
 */
export function iniciarControle(g: Gateway, porta: number, token: string, extras: ExtrasControle = {}) {
  const esperado = Buffer.from(`Bearer ${token}`);
  const srv = http.createServer(async (req, res) => {
    const dado = Buffer.from(req.headers.authorization ?? '');
    if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) {
      res.writeHead(401).end();
      return;
    }
    // Só o núcleo, nunca uma página aberta no navegador (mesma regra do transporte HTTP do MCP).
    if (req.headers.origin) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    const [, rota, id, sub] = url.pathname.split('/');
    const quem = String(req.headers['x-quem'] ?? 'nucleo').slice(0, 60);
    const json = (c: number, v: unknown) => {
      res.writeHead(c, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(v));
    };
    try {
      if (req.method === 'GET') {
        if (rota === 'pendentes' && !id) return json(200, g.listarPendentes());
        if (rota === 'pendentes' && id && sub === 'imagem') {
          const img = g.imagemDoPedido(id);
          if (!img) return json(404, {});
          res.writeHead(200, { 'content-type': img.mimeType, 'cache-control': 'no-store' });
          return res.end(Buffer.from(img.data, 'base64'));
        }
        if (rota === 'eventos') return abrirEventos(g, req, res);
        if (rota === 'logins') return json(200, extras.logins?.listar() ?? []);
        if (rota === 'config' && extras.config) return json(200, extras.config.ler());
        if (rota === 'estado') {
          return json(200, {
            parado: g.estaParado(),
            modo: extras.modo?.() ?? 'cdp',
            pendentes: g.listarPendentes().length,
            ...(extras.chrome ? { chrome: extras.chrome() } : {}),
          });
        }
        return json(404, {});
      }
      if (req.method !== 'POST') return json(405, {});
      if (rota === 'confirmar' && id) return json(200, await g.confirmarPendente(id, quem));
      if (rota === 'negar' && id) return json(200, { ok: g.negarPendente(id, quem) });
      if (rota === 'devolvido' && id) return json(200, { ok: g.devolverHandoff(id, quem) });
      if (rota === 'janela' && id) return json(200, { ok: await g.vigiarJanela(id, quem) });
      if (rota === 'preencher' && id) {
        // Login digitado no app: o valor só passa por aqui de passagem, nunca é logado nem respondido.
        const corpo = await lerJson(req);
        const v = corpo?.valores;
        if (!v || typeof v !== 'object')
          return json(400, { erro: 'Mande {"valores": {"usuario"?, "senha"?, "codigo"?}}' });
        const r = await g.preencherLogin(id, v, corpo.enviar !== false, quem);
        return json(r.status === 'ok' ? 200 : 409, r);
      }
      if (rota === 'entrar') {
        const corpo = await lerJson(req);
        if (typeof corpo?.url !== 'string') return json(400, { erro: 'Mande {"url": "https://..."}' });
        const alvo = /^https?:\/\//i.test(corpo.url) ? corpo.url : `https://${corpo.url}`;
        return json(200, await g.entrar(alvo));
      }
      if (rota === 'config' && extras.config) {
        const r = extras.config.mudar(await lerJson(req));
        return json('erro' in r ? 400 : 200, 'erro' in r ? r : extras.config.ler());
      }
      if (rota === 'testar' && extras.testar) {
        const r = await extras.testar();
        return json(r.ok ? 200 : 409, r);
      }
      if (rota === 'parar') {
        g.parar();
        return json(200, { ok: true });
      }
      if (rota === 'retomar') {
        g.retomar();
        return json(200, { ok: true });
      }
      json(404, {});
    } catch (e: any) {
      json(500, { erro: String(e?.message ?? e) });
    }
  });
  return new Promise<http.Server>((ok, falha) => {
    srv.once('error', falha);
    srv.listen(porta, '127.0.0.1', () => ok(srv));
  });
}

/**
 * Server-Sent Events: um evento por linha `data:` em JSON (ver o tipo Evento em gateway.ts).
 * Ao conectar, chega um evento `pendentes` com a lista atual, para o núcleo não perder o que nasceu
 * enquanto ele estava fora. Um comentário a cada 15 s mantém a conexão viva.
 */
function abrirEventos(g: Gateway, req: http.IncomingMessage, res: http.ServerResponse) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  const enviar = (e: Evento | { tipo: 'pendentes'; pedidos: unknown }) => {
    res.write(`event: ${e.tipo}\ndata: ${JSON.stringify(e)}\n\n`);
  };
  enviar({ tipo: 'pendentes', pedidos: g.listarPendentes() });
  const sair = g.ouvir(enviar);
  const batida = setInterval(() => res.write(': ok\n\n'), BATIMENTO_MS);
  batida.unref();
  const fim = () => {
    clearInterval(batida);
    sair();
  };
  req.on('close', fim);
  res.on('error', fim);
}

function lerJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((ok, falha) => {
    let total = 0;
    const partes: Buffer[] = [];
    req.on('data', (b: Buffer) => {
      total += b.length;
      if (total > LIMITE_CORPO) {
        falha(new Error('corpo grande demais'));
        req.destroy();
        return;
      }
      partes.push(b);
    });
    req.on('end', () => {
      try {
        ok(partes.length ? JSON.parse(Buffer.concat(partes).toString('utf8')) : {});
      } catch {
        ok(undefined);
      }
    });
    req.on('error', falha);
  });
}
