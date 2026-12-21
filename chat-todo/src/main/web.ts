import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';

export const CHAT_TODO_WEB_PORT = 8766;
const MAX_REQUEST_BYTES = 8192;

type Action = (...args: unknown[]) => unknown;
export type WebActions = Record<string, Action>;

function send(response: ServerResponse, status: number, body: string | Buffer, type = 'text/plain; charset=utf-8', frameParent?: string): void {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(frameParent ? { 'Content-Security-Policy': `frame-ancestors ${frameParent}` } : { 'X-Frame-Options': 'DENY' }),
    'Referrer-Policy': 'no-referrer',
  });
  response.end(body);
}

async function readArgs(request: IncomingMessage): Promise<unknown[]> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_REQUEST_BYTES) throw new Error('Request too large');
    chunks.push(bytes);
  }
  const args: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!Array.isArray(args) || args.length > 2) throw new Error('Invalid arguments');
  return args;
}

export async function startWeb(rendererDir: string, actions: WebActions, port = CHAT_TODO_WEB_PORT, isReady = () => true): Promise<Server> {
  const token = randomBytes(32).toString('hex');
  const pojiPort = Number(process.env.CHAT_TODO_POJI_PORT ?? 8765);
  const pojiOrigins = Number.isInteger(pojiPort) && pojiPort > 0 && pojiPort <= 65535
    ? [`http://127.0.0.1:${pojiPort}`, `http://localhost:${pojiPort}`] : [];
  const index = (await fs.readFile(path.join(rendererDir, 'index.html'), 'utf8'))
    .replace("connect-src 'none'", "connect-src 'self'")
    .replace('</head>', `  <meta name="chat-todo-web-token" content="${token}">\n  </head>`);
  const jsonType = 'application/json; charset=utf-8';
  const server = createServer({ requestTimeout: 15_000 }, (request, response) => {
    void (async () => {
      const address = server.address();
      const host = typeof address === 'object' && address ? `127.0.0.1:${address.port}` : '';
      if (request.headers.host !== host) return send(response, 403, 'Forbidden');
      const url = request.url ?? '';

      if (request.method === 'GET' && url === '/health') {
        return send(response, isReady() ? 200 : 503, '{"app":"chat-todo"}', jsonType);
      }
      if (request.method === 'GET' && url === '/') {
        return send(response, 200, index, 'text/html; charset=utf-8');
      }
      if (request.method === 'GET' && url === '/poji') {
        const parent = URL.parse(request.headers.referer ?? '')?.origin;
        if (request.headers['sec-fetch-dest'] !== 'iframe' || !parent || !pojiOrigins.includes(parent)) {
          return send(response, 403, 'Forbidden');
        }
        const embeddedIndex = index.replace('</head>', `  <meta name="chat-todo-poji-parent" content="${parent}">\n  </head>`);
        return send(response, 200, embeddedIndex, 'text/html; charset=utf-8', parent);
      }
      const asset = /^\/assets\/([A-Za-z0-9_.-]+\.(js|css))$/.exec(url);
      if (request.method === 'GET' && asset) {
        const file = await fs.readFile(path.join(rendererDir, 'assets', asset[1])).catch(() => null);
        if (!file) return send(response, 404, 'Not found');
        return send(response, 200, file, asset[2] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8');
      }

      const route = /^\/api\/([A-Za-z]+)$/.exec(url);
      if (request.method !== 'POST' || !route || !Object.hasOwn(actions, route[1])) {
        return send(response, 404, 'Not found');
      }
      if (request.headers.origin !== `http://${host}` || request.headers['x-chat-todo-token'] !== token) {
        return send(response, 403, 'Forbidden');
      }
      if (request.headers['content-type'] !== 'application/json') {
        return send(response, 415, 'Expected JSON');
      }
      const args = await readArgs(request).catch(() => null);
      if (!args) {
        response.setHeader('Connection', 'close');
        return send(response, 400, 'Invalid request');
      }
      const result = await actions[route[1]](...args);
      return send(response, 200, JSON.stringify(result), jsonType);
    })().catch(() => {
      if (!response.headersSent) send(response, 500, 'Local service error');
      else response.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return server;
}
