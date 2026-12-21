import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { startWeb } from '../src/main/web';

test('local browser can call allowlisted actions after loading the renderer', async () => {
  const renderer = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-todo-web-'));
  await fs.writeFile(path.join(renderer, 'index.html'), "<head><meta content=\"connect-src 'none'\"></head>");
  const getTodo = vi.fn((id) => ({ id }));
  const server = await startWeb(renderer, { getTodo }, 0);
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const page = await fetch(origin);
    const html = await page.text();
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect(html).toContain("connect-src 'self'");
    const embedded = await fetch(`${origin}/poji`, { headers: { referer: 'http://127.0.0.1:8765/', 'sec-fetch-dest': 'iframe' } });
    expect(embedded.status).toBe(200);
    expect(embedded.headers.get('content-security-policy')).toBe('frame-ancestors http://127.0.0.1:8765');
    expect(await embedded.text()).toContain('name="chat-todo-poji-parent" content="http://127.0.0.1:8765"');
    expect((await fetch(`${origin}/poji`, { headers: { referer: 'https://example.invalid/', 'sec-fetch-dest': 'iframe' } })).status).toBe(403);
    expect((await fetch(`${origin}/poji`, { headers: { referer: 'http://127.0.0.1:8765/' } })).status).toBe(403);
    const token = html.match(/name="chat-todo-web-token" content="([a-f0-9]+)"/)?.[1];
    expect(token).toBeTruthy();
    const headers = { origin, 'content-type': 'application/json', 'x-chat-todo-token': token! };

    expect((await fetch(`${origin}/api/getTodo`, { method: 'POST', headers: { ...headers, origin: 'https://example.invalid' }, body: '[12]' })).status).toBe(403);
    expect((await fetch(`${origin}/api/getTodo`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '[12]' })).status).toBe(403);
    expect((await fetch(`${origin}/api/other`, { method: 'POST', headers, body: '[]' })).status).toBe(404);
    expect(getTodo).not.toHaveBeenCalled();

    const result = await fetch(`${origin}/api/getTodo`, { method: 'POST', headers, body: '[12]' });
    expect(await result.json()).toEqual({ id: 12 });
    expect(getTodo).toHaveBeenCalledExactlyOnceWith(12);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(path.join(renderer, 'index.html'));
    await fs.rmdir(renderer);
  }
});
