import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelDownloader } from '../src/main/model-download';
import {
  ModelFailure,
  chunkMessages,
  estimateTokens,
  mergeChunkItems,
  parseAndValidateModelOutput,
} from '../src/main/model';
import type { UnifiedMessage } from '../src/shared/types';

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function message(i: number, text = `消息 ${i}`): UnifiedMessage {
  return {
    platform: 'qq_official', accountId: 'bot', conversationId: 'group', messageId: `id-${i}`,
    senderId: `u-${i}`, senderName: `成员${i}`, sentAt: new Date(1_800_000_000_000 + i * 1000).toISOString(), text,
  };
}

describe('model output validation', () => {
  it('accepts the constrained object and normalizes empty optional values to null', () => {
    const items = parseAndValidateModelOutput(JSON.stringify({
      items: [{ title: '  提交预算表 ', owner: '', dueAt: '', status: 'needs_confirmation', evidenceMessageIds: ['a', 'a'] }],
    }), ['a', 'b']);
    expect(items).toEqual([{ title: '提交预算表', owner: null, dueAt: null, status: 'needs_confirmation', evidenceMessageIds: ['a'] }]);
  });

  it.each([
    ['not-json', 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ tasks: [] }), 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ items: [{ title: '', owner: null, dueAt: null, status: 'open', evidenceMessageIds: ['a'] }] }), 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ items: [{ title: 'x', owner: 3, dueAt: null, status: 'open', evidenceMessageIds: ['a'] }] }), 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ items: [{ title: 'x', owner: null, dueAt: 'not time', status: 'open', evidenceMessageIds: ['a'] }] }), 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ items: [{ title: 'x', owner: null, dueAt: null, status: 'done', evidenceMessageIds: ['a'] }] }), 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ items: [{ title: 'x', owner: null, dueAt: null, status: 'open', evidenceMessageIds: [] }] }), 'MODEL_OUTPUT_INVALID'],
    [JSON.stringify({ items: [{ title: 'x', owner: null, dueAt: null, status: 'open', evidenceMessageIds: ['invented'] }] }), 'EVIDENCE_NOT_IN_BATCH'],
    [JSON.stringify({ items: [{ title: 'x', owner: null, dueAt: null, status: 'open', evidenceMessageIds: ['a', 'b'] }] }), 'EVIDENCE_NOT_IN_BATCH'],
  ])('rejects invalid output: %s', (raw, code) => {
    let error: unknown;
    try { parseAndValidateModelOutput(raw, ['a']); } catch (err) { error = err; }
    expect(error).toBeInstanceOf(ModelFailure);
    expect((error as ModelFailure).code).toBe(code);
  });

  it('merges chunk results without losing evidence and deduplicates by normalized title', () => {
    const merged = mergeChunkItems([
      [{ title: '交报告', owner: null, dueAt: null, status: 'open', evidenceMessageIds: ['a'] }],
      [{ title: '交报告', owner: '小王', dueAt: '2026-12-24T00:00:00.000Z', status: 'open', evidenceMessageIds: ['b', 'a'] }],
      [{ title: '订会议室', owner: null, dueAt: null, status: 'needs_confirmation', evidenceMessageIds: ['c'] }],
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({
      title: '交报告', owner: '小王', dueAt: '2026-12-24T00:00:00.000Z', status: 'open', evidenceMessageIds: ['a', 'b'],
    });
    expect(merged[1].evidenceMessageIds).toEqual(['c']);
  });
});

describe('message-boundary chunking', () => {
  it('conservatively estimates Chinese and ASCII tokens', () => {
    expect(estimateTokens('你好')).toBe(3);
    expect(estimateTokens('abcdefgh')).toBe(3);
  });

  it('preserves chronological order and never splits a message', () => {
    const msgs = Array.from({ length: 12 }, (_, i) => message(i, '需要讨论的事项'.repeat(10)));
    const chunks = chunkMessages(msgs, 180);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.flat().map((m) => m.messageId)).toEqual(msgs.map((m) => m.messageId));
    for (const chunk of chunks) expect(chunk.length).toBeGreaterThan(0);
  });

  it('fails the clear way when one message cannot fit any chunk', () => {
    expect(() => chunkMessages([message(0, '很长的内容'.repeat(200))], 100)).toThrow(ModelFailure);
    try { chunkMessages([message(0, '很长的内容'.repeat(200))], 100); } catch (err) { expect((err as ModelFailure).code).toBe('MESSAGE_TOO_LONG'); }
  });
});

describe('model downloader', () => {
  it('downloads a fixed byte range to a partial file, verifies SHA-256, and publishes a ready state', async () => {
    const payload = crypto.randomBytes(96 * 1024);
    const expectedSha256 = crypto.createHash('sha256').update(payload).digest('hex');
    let requests = 0;
    let rangeHeader = '';
    const server = http.createServer((req, res) => {
      requests += 1;
      rangeHeader = req.headers.range ?? '';
      const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
      if (m) {
        const start = Number(m[1]);
        const end = Math.min(Number(m[2]), payload.length - 1);
        const slice = payload.subarray(start, end + 1);
        res.writeHead(206, { 'content-range': `bytes ${start}-${end}/${payload.length}`, 'content-length': slice.length, 'content-type': 'application/octet-stream' });
        res.end(slice);
      } else {
        res.writeHead(200, { 'content-length': payload.length, 'content-type': 'application/octet-stream' });
        res.end(payload);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-todo-dl-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'model.gguf');
    const part = `${target}.part`;
    fs.writeFileSync(part, payload.subarray(0, 12345)); // simulate a previous interrupted download
    const states: string[] = [];
    const downloader = new ModelDownloader({
      targetPath: target, urls: [`http://127.0.0.1:${address.port}/model`], expectedBytes: payload.length, expectedSha256,
      onChange: (s) => states.push(s.status), idleTimeoutMs: 10_000, maxConsecutiveFailures: 1,
    });
    downloader.start();
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && downloader.getState().status !== 'ready' && downloader.getState().status !== 'error') {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(downloader.getState().status).toBe('ready');
    expect(rangeHeader).toBe(`bytes=12345-${payload.length - 1}`);
    expect(requests).toBe(1);
    expect(fs.readFileSync(target).equals(payload)).toBe(true);
    expect(fs.existsSync(part)).toBe(false);
    expect(JSON.parse(fs.readFileSync(`${target}.verified.json`, 'utf8')).sha256).toBe(expectedSha256);
    expect(states).toContain('downloading');
    server.close();
  });

  it('does not mark a file ready when the checksum does not match', async () => {
    const payload = Buffer.from('fixed model bytes');
    const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-length': payload.length }); res.end(payload); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-todo-dl-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'model.gguf');
    let sawBadVerify = false;
    const downloader = new ModelDownloader({
      targetPath: target, urls: [`http://127.0.0.1:${address.port}/model`], expectedBytes: payload.length,
      expectedSha256: '0'.repeat(64), maxConsecutiveFailures: 1, idleTimeoutMs: 5000,
      onChange: (s) => { if (s.status === 'error' && s.error?.includes('校验失败')) sawBadVerify = true; },
    });
    downloader.start();
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && downloader.getState().status !== 'error') await new Promise((resolve) => setTimeout(resolve, 20));
    expect(downloader.getState().status).toBe('error');
    expect(sawBadVerify).toBe(true);
    expect(fs.existsSync(target)).toBe(false);
    server.close();
  });
});
