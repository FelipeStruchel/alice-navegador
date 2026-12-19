import { randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

export type OpcoesHttp = {
  /** Fábrica de servidor MCP: uma instância por sessão, todas sobre o mesmo Gateway. */
  criar: () => McpServer;
  porta: number;
  /** Token do transporte MCP. Precisa ser diferente do token do canal de controle. */
  token: string;
  /** Token do canal de controle, só para garantir que os dois não são iguais. */
  tokenControle?: string;
  maxSessoes?: number;
  maxCorpo?: number;
};

export type ServidorHttp = { porta: number; fechar: () => Promise<void> };

const TOKEN_MINIMO = 32;

/**
 * MCP por Streamable HTTP, só em 127.0.0.1, com token próprio (Authorization: Bearer).
 * O token do canal de controle não abre este transporte, e este não abre o controle:
 * o modelo usa as 15 ações aqui; confirmar/negar/parar continua só no canal do núcleo.
 * Pedidos de navegador (com Origin) e com Host diferente de 127.0.0.1/localhost são recusados (DNS rebinding).
 */
export async function iniciarHttp(o: OpcoesHttp): Promise<ServidorHttp> {
  if (o.token.length < TOKEN_MINIMO)
    throw new Error(`token do MCP HTTP precisa ter ao menos ${TOKEN_MINIMO} caracteres`);
  if (o.tokenControle !== undefined && o.token === o.tokenControle) {
    throw new Error('o token do MCP HTTP não pode ser igual ao token do canal de controle');
  }
  const esperado = Buffer.from(`Bearer ${o.token}`);
  const maxSessoes = o.maxSessoes ?? 16;
  const maxCorpo = o.maxCorpo ?? 1024 * 1024;
  const sessoes = new Map<string, { transporte: StreamableHTTPServerTransport; servidor: McpServer }>();
  let porta = o.porta;

  const autorizado = (req: http.IncomingMessage) => {
    const dado = Buffer.from(req.headers.authorization ?? '');
    return dado.length === esperado.length && timingSafeEqual(dado, esperado);
  };
  const hostOk = (req: http.IncomingMessage) => {
    const h = String(req.headers.host ?? '').toLowerCase();
    return h === `127.0.0.1:${porta}` || h === `localhost:${porta}`;
  };
  const erro = (res: http.ServerResponse, codigo: number, mensagem: string) => {
    res
      .writeHead(codigo, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: mensagem }, id: null }));
  };
  const lerCorpo = (req: http.IncomingMessage) =>
    new Promise<unknown>((ok, falha) => {
      const partes: Buffer[] = [];
      let total = 0;
      req.on('data', (p: Buffer) => {
        total += p.length;
        if (total > maxCorpo) {
          falha(Object.assign(new Error('corpo grande demais'), { codigo: 413 }));
          req.destroy();
          return;
        }
        partes.push(p);
      });
      req.on('end', () => {
        try {
          ok(total ? JSON.parse(Buffer.concat(partes).toString('utf8')) : undefined);
        } catch {
          falha(Object.assign(new Error('JSON inválido'), { codigo: 400 }));
        }
      });
      req.on('error', falha);
    });

  const srv = http.createServer(async (req, res) => {
    try {
      // Ordem: Host e Origin antes do token, para que uma página web nunca chegue a testar tokens.
      if (!hostOk(req)) return erro(res, 403, 'Host não permitido');
      if (req.headers.origin !== undefined) return erro(res, 403, 'Origin não permitido');
      if (!autorizado(req)) return erro(res, 401, 'não autorizado');
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname !== '/mcp') return erro(res, 404, 'use /mcp');

      const id = req.headers['mcp-session-id'];
      const sessao = typeof id === 'string' ? sessoes.get(id) : undefined;

      if (req.method === 'POST') {
        const corpo = await lerCorpo(req);
        if (sessao) return await sessao.transporte.handleRequest(req, res, corpo);
        if (id !== undefined) return erro(res, 404, 'sessão inexistente');
        if (!isInitializeRequest(corpo)) return erro(res, 400, 'sem sessão: o primeiro pedido precisa ser initialize');
        if (sessoes.size >= maxSessoes) return erro(res, 503, 'sessões demais abertas');
        const servidor = o.criar();
        const transporte = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            sessoes.set(sid, { transporte, servidor });
          },
        });
        transporte.onclose = () => {
          if (transporte.sessionId) sessoes.delete(transporte.sessionId);
        };
        await servidor.connect(transporte);
        return await transporte.handleRequest(req, res, corpo);
      }
      if (req.method === 'GET' || req.method === 'DELETE') {
        if (!sessao) return erro(res, id === undefined ? 400 : 404, 'sessão ausente ou inexistente');
        return await sessao.transporte.handleRequest(req, res);
      }
      res.setHeader('allow', 'GET, POST, DELETE');
      return erro(res, 405, 'método não permitido');
    } catch (e: any) {
      if (!res.headersSent) erro(res, e?.codigo ?? 500, String(e?.message ?? e));
      else res.end();
    }
  });

  await new Promise<void>((ok, falha) => {
    srv.once('error', falha);
    srv.listen(o.porta, '127.0.0.1', () => ok());
  });
  porta = (srv.address() as AddressInfo).port;
  return {
    porta,
    async fechar() {
      await Promise.all([...sessoes.values()].map(({ servidor }) => servidor.close().catch(() => {})));
      sessoes.clear();
      srv.closeAllConnections();
      await new Promise<void>((ok) => srv.close(() => ok()));
    },
  };
}
