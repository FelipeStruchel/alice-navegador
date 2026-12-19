import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { Gateway } from './gateway.ts';

/**
 * Canal de controle só do núcleo da Alice: confirmar/negar ação pendente, devolver hand-off, parar.
 * Fica em HTTP local separado, com token próprio; não é ferramenta MCP, então o modelo não enxerga.
 */
export function iniciarControle(g: Gateway, porta: number, token: string): Promise<http.Server> {
  const esperado = Buffer.from(`Bearer ${token}`);
  const srv = http.createServer(async (req, res) => {
    const dado = Buffer.from(req.headers.authorization ?? '');
    if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) {
      res.writeHead(401).end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    const [, rota, id] = url.pathname.split('/');
    const quem = String(req.headers['x-quem'] ?? 'nucleo');
    const json = (c: number, v: unknown) => {
      res.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    };
    try {
      if (req.method === 'GET' && rota === 'pendentes') return json(200, g.listarPendentes());
      if (req.method !== 'POST') return json(405, {});
      if (rota === 'confirmar' && id) return json(200, await g.confirmarPendente(id, quem));
      if (rota === 'negar' && id) return json(200, { ok: g.negarPendente(id, quem) });
      if (rota === 'devolvido' && id) return json(200, { ok: g.devolverHandoff(id) });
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
  return new Promise((ok, falha) => {
    srv.once('error', falha);
    srv.listen(porta, '127.0.0.1', () => ok(srv));
  });
}
