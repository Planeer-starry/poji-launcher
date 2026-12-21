import crypto from 'node:crypto';
import http from 'node:http';
import type { IncomingQqMessage } from '../shared/types';
import type { ChatTodoStore } from './store';

const MAX_BODY_BYTES = 4 * 1024 * 1024;

export class IngressServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private readonly expectedAuth: Buffer;

  constructor(
    private readonly token: string,
    private readonly store: ChatTodoStore,
    private readonly onChange: () => void = () => undefined,
  ) {
    this.expectedAuth = Buffer.from(`Bearer ${token}`, 'utf8');
  }

  get url(): string | null {
    return this.port ? `http://127.0.0.1:${this.port}` : null;
  }

  private authorized(header: string | undefined): boolean {
    if (typeof header !== 'string') return false;
    const actual = Buffer.from(header, 'utf8');
    if (actual.length !== this.expectedAuth.length) return false;
    return crypto.timingSafeEqual(actual, this.expectedAuth);
  }

  async start(): Promise<string> {
    if (this.server && this.port) return `http://127.0.0.1:${this.port}`;
    const server = http.createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
        if (!res.writableEnded) res.end(JSON.stringify({ ok: false, retryable: true }));
      });
    });
    server.requestTimeout = 20_000;
    server.headersTimeout = 10_000;
    server.keepAliveTimeout = 5_000;
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('INGRESS_LISTEN_FAILED');
    this.port = address.port;
    return `http://127.0.0.1:${this.port}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.port = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const send = (status: number, payload: unknown): void => {
      if (res.writableEnded) return;
      const body = JSON.stringify(payload);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
      res.end(body);
    };
    if (req.method !== 'POST' || req.url !== '/v1/messages') {
      req.resume();
      send(404, { ok: false });
      return;
    }
    if (!this.authorized(req.headers.authorization)) {
      req.resume();
      send(401, { ok: false });
      return;
    }
    const declared = Number(req.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      req.resume();
      send(413, { ok: false });
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    await new Promise<void>((resolve) => {
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_BODY_BYTES) {
          tooLarge = true;
        } else chunks.push(chunk);
      });
      req.on('end', () => resolve());
      req.on('error', () => resolve());
    });
    if (tooLarge) {
      send(413, { ok: false });
      return;
    }
    let body: Record<string, any>;
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad body');
      body = parsed;
    } catch {
      send(400, { ok: false });
      return;
    }
    try {
      if (body.kind === 'conversation_seen') {
        const c = body.conversation;
        if (!c || typeof c !== 'object' || c.platform !== 'qq_official') {
          send(400, { ok: false });
          return;
        }
        this.store.receiveQqMetadata({
          accountId: String(c.accountId ?? ''),
          conversationId: String(c.conversationId ?? ''),
          displayName: typeof c.displayName === 'string' ? c.displayName : null,
        });
        this.onChange();
        send(200, { ok: true });
        return;
      }
      if (body.kind === 'message') {
        const m = body.message;
        if (!m || typeof m !== 'object' || m.platform !== 'qq_official') {
          send(400, { ok: false });
          return;
        }
        const input: IncomingQqMessage = {
          platform: 'qq_official',
          accountId: String(m.accountId ?? ''),
          conversationId: String(m.conversationId ?? ''),
          messageId: String(m.messageId ?? ''),
          senderId: String(m.senderId ?? ''),
          senderName: String(m.senderName ?? ''),
          sentAt: String(m.sentAt ?? ''),
          text: typeof m.text === 'string' ? m.text : '',
          displayName: typeof m.displayName === 'string' ? m.displayName : null,
          isMention: m.isMention === true,
        };
        const result = this.store.receiveQqMessage(input);
        this.onChange();
        send(200, { ok: true, stored: result.stored, duplicate: result.duplicate });
        return;
      }
      send(400, { ok: false });
    } catch (error) {
      // Validation errors are permanent; storage errors are temporary and the plugin may retry.
      const message = error instanceof Error ? error.message : '';
      if (message.startsWith('INVALID_') || message === 'EMPTY_TEXT') {
        send(400, { ok: false });
      } else {
        send(503, { ok: false, retryable: true });
      }
    }
  }
}
