import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SummaryEngine } from '../src/main/engine';
import type { ModelClient } from '../src/main/model';
import { ChatTodoStore, type WecomRecord } from '../src/main/store';

const stores: Array<{ store: ChatTodoStore; dir: string }> = [];

function makeStore(clock: { t: number }): ChatTodoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-todo-test-'));
  const store = new ChatTodoStore(path.join(dir, 'chat-todo.db'), { now: () => clock.t });
  stores.push({ store, dir });
  return store;
}

afterEach(() => {
  for (const { store, dir } of stores.splice(0)) {
    try { store.close(); } catch { /* closed by test */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* windows handle */ }
  }
  vi.useRealTimers();
});

function localTime(y: number, mo: number, d: number, h: number, mi = 0): number {
  return new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
}

function seedConversation(store: ChatTodoStore, clock: { t: number }, id = 'group-1'): number {
  store.receiveQqMessage({
    platform: 'qq_official', accountId: 'bot-a', conversationId: id, messageId: 'seed', senderId: 's0',
    senderName: 'seed', sentAt: new Date(clock.t).toISOString(), text: 'disabled seed should not persist', displayName: `Diag ${id}`,
  }, clock.t);
  return store.getState().conversations.find((c) => c.conversationId === id && c.accountId === 'bot-a')!.id;
}

function push(
  store: ChatTodoStore,
  clock: { t: number },
  n: number,
  start: number,
  options: { conversationId?: string; textPrefix?: string; isMention?: boolean } = {},
): { lastSeq: number; taskId: number | null | undefined } {
  let lastSeq = 0;
  let taskId: number | null | undefined = null;
  for (let i = 0; i < n; i += 1) {
    const index = start + i;
    const r = store.receiveQqMessage({
      platform: 'qq_official', accountId: 'bot-a', conversationId: options.conversationId ?? 'group-1',
      messageId: `m-${index}`, senderId: `u-${index % 5}`, senderName: `同事${index % 5}`,
      sentAt: new Date(clock.t + index * 1000).toISOString(), text: `${options.textPrefix ?? '消息'} ${index}`,
      displayName: `Diag ${options.conversationId ?? 'group-1'}`, isMention: options.isMention,
    }, clock.t);
    lastSeq = r.seq ?? lastSeq;
    if (r.taskId) taskId = r.taskId;
  }
  return { lastSeq, taskId };
}

function fakeModel(handler?: (call: number, messages: Array<{ messageId: string }>) => string) {
  const calls: Array<{ messageIds: string[]; label: string }> = [];
  const client: ModelClient = {
    async summarizeChunk(input) {
      calls.push({ messageIds: input.messages.map((m) => m.messageId), label: input.conversationLabel });
      const n = calls.length;
      if (handler) return { rawContent: handler(n, input.messages) };
      const ids = input.messages.map((m) => m.messageId);
      return {
        rawContent: JSON.stringify({
          items: [{ title: `整理 ${input.conversationLabel} 的事项`, owner: null, dueAt: null, status: 'needs_confirmation', evidenceMessageIds: [ids[0]] }],
        }),
      };
    },
  };
  return { client, calls };
}

describe('SQLite persistence and boundaries', () => {
  it('uses WAL, has the five data categories, deduplicates and keeps disabled-group text out', () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    expect(String(store.db.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal');
    const tables = (store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['conversations', 'messages', 'summary_tasks', 'summary_reports', 'todos']));
    const tablesAfterDisabled = store.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number };
    expect(tablesAfterDisabled.n).toBe(0);
    const id = seedConversation(store, clock);
    expect(store.updateConversation(id, { enabled: true, thresholdEnabled: false }).ok).toBe(true);
    const first = store.receiveQqMessage({
      platform: 'qq_official', accountId: 'bot-a', conversationId: 'group-1', messageId: 'same-id', senderId: 'u1',
      senderName: '小王', sentAt: new Date(clock.t).toISOString(), text: '周四前交预算表', isMention: false,
    }, clock.t);
    const duplicate = store.receiveQqMessage({
      platform: 'qq_official', accountId: 'bot-a', conversationId: 'group-1', messageId: 'same-id', senderId: 'u1',
      senderName: '小王', sentAt: new Date(clock.t).toISOString(), text: '周四前交预算表', isMention: false,
    }, clock.t);
    expect(first).toMatchObject({ stored: true, duplicate: false });
    expect(duplicate).toMatchObject({ stored: false, duplicate: true, seq: first.seq });
    expect(store.getConversation(id)?.pendingCount).toBe(1);
    expect(store.getConversation(id)?.fullMessageVerified).toBe(true);
    expect(store.renameConversation(id, '  财务小组  ')).toBe(true);
    expect(store.getConversation(id)?.effectiveName).toBe('财务小组');

    // Turning the group off drops incoming text at the persistence boundary, not just in the UI.
    expect(store.updateConversation(id, { enabled: false }, clock.t).ok).toBe(true);
    const ignored = store.receiveQqMessage({
      platform: 'qq_official', accountId: 'bot-a', conversationId: 'group-1', messageId: 'new-id', senderId: 'u1',
      senderName: '小王', sentAt: new Date(clock.t).toISOString(), text: '不应入库的正文',
    }, clock.t);
    expect(ignored).toMatchObject({ accepted: true, stored: false, ignoredDisabled: true });
    expect((store.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(1);
  });

  it('keeps the second conversation ID distinct from its display name', () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    seedConversation(store, clock, 'A-openid');
    seedConversation(store, clock, 'B-openid');
    const state = store.getState();
    expect(state.conversations).toHaveLength(2);
    expect(state.conversations.map((c) => c.conversationId).sort()).toEqual(['A-openid', 'B-openid']);
    expect(new Set(state.conversations.map((c) => c.id)).size).toBe(2);
  });
});

describe('summary boundaries and scheduler semantics', () => {
  it('acceptance: 50 at 15:00, then only the 12 new messages at 20:00', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, scheduleMode: 'daily', dailyTime: '20:00', thresholdEnabled: true, thresholdCount: 50 }, clock.t);
    const first = push(store, clock, 50, 1);
    expect(first.taskId).toBeTruthy();
    let task = store.getTask(first.taskId!)!;
    expect(task).toMatchObject({ startSeq: 0, endSeq: 50, triggerKind: 'threshold', status: 'queued' });

    const model = fakeModel();
    const engine = new SummaryEngine(store, () => model.client, () => undefined, 'fake-model', () => clock.t);
    engine.kick();
    await engine.drain();
    task = store.getTask(task.id)!;
    expect(task.status).toBe('succeeded');
    expect(model.calls[0].messageIds).toHaveLength(50);
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(50);
    expect(store.getReport(task.reportId!)?.items).toHaveLength(1);

    clock.t = localTime(2026, 12, 20, 19, 50);
    const twelve = push(store, clock, 12, 51);
    expect(twelve.taskId).toBeNull();
    clock.t = localTime(2026, 12, 20, 20);
    expect(store.runDueSchedules(clock.t)).toBe(1);
    const scheduled = store.getState().tasks.find((t) => t.id !== task.id)!;
    expect(scheduled).toMatchObject({ startSeq: 50, endSeq: 62, triggerKind: 'scheduled', status: 'queued' });
    engine.kick();
    await engine.drain();
    expect(model.calls).toHaveLength(2);
    expect(model.calls[1].messageIds).toEqual(Array.from({ length: 12 }, (_, i) => `m-${51 + i}`));
    expect(store.getReport(store.getTask(scheduled.id)!.reportId!)?.startSeq).toBe(50);
    expect(store.getReport(store.getTask(scheduled.id)!.reportId!)?.endSeq).toBe(62);
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(62);
    // No new messages: the next daily tick skips the model.
    clock.t = localTime(2026, 12, 21, 20);
    expect(store.runDueSchedules(clock.t)).toBe(0);
    expect(store.getState().tasks).toHaveLength(2);
  });

  it('scheduled, threshold and manual triggers arriving together share one unfinished batch', () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, {
      enabled: true, scheduleMode: 'interval', intervalValue: 1, intervalUnit: 'minutes', thresholdEnabled: true, thresholdCount: 50,
    }, clock.t);
    const pushed = push(store, clock, 50, 1);
    expect(pushed.taskId).toBeTruthy();
    clock.t = localTime(2026, 12, 20, 15, 1);
    expect(store.runDueSchedules(clock.t)).toBe(0);
    const manual = store.summarizeNow(pk, clock.t);
    expect(manual).toMatchObject({ ok: true, taskId: pushed.taskId, reused: true, created: false });
    const all = store.db.prepare('SELECT id, status FROM summary_tasks WHERE conversation_pk = ?').all(pk) as Array<{ id: number; status: string }>;
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(pushed.taskId);
    expect(all[0].status).toBe('queued');
    expect(store.getConversation(pk)?.nextDueAt).toBeGreaterThan(clock.t);
    // A second manual trigger while the batch is still pending is still the same task.
    expect(store.summarizeNow(pk, clock.t).taskId).toBe(pushed.taskId);
  });

  it('messages arriving during a run stay out of the running batch and form the next batch', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, thresholdEnabled: true, thresholdCount: 50 }, clock.t);
    const pushed = push(store, clock, 50, 1);
    const taskId = pushed.taskId!;
    expect(store.claimNextTask(clock.t)).toBe(taskId);
    clock.t += 20_000;
    push(store, clock, 1, 51);
    expect(store.getTask(taskId)).toMatchObject({ status: 'running', startSeq: 0, endSeq: 50 });
    const model = fakeModel();
    const engine = new SummaryEngine(store, () => model.client, () => undefined, 'fake', () => clock.t);
    await engine.runClaimedTask(taskId, model.client);
    expect(model.calls[0].messageIds).toHaveLength(50);
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(50);
    expect(store.getConversation(pk)?.pendingCount).toBe(1);
    // Now no unfinished batch exists, so manual summary fixes [50, 51].
    clock.t += 1000;
    const next = store.summarizeNow(pk, clock.t);
    expect(next).toMatchObject({ ok: true, created: true });
    expect(store.getTask(next.taskId!)).toMatchObject({ startSeq: 50, endSeq: 51 });
  });

  it('retries after 1, 5, 15 minutes, preserves the boundary, then exposes manual 重试', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, thresholdEnabled: false }, clock.t);
    push(store, clock, 1, 1);
    const taskId = store.summarizeNow(pk, clock.t).taskId!;
    let call = 0;
    const client: ModelClient = {
      async summarizeChunk() {
        call += 1;
        // The last call succeeds; the first four fail (initial + 3 automatic retries).
        return { rawContent: call < 5 ? 'not-json' : JSON.stringify({ items: [] }) };
      },
    };
    const engine = new SummaryEngine(store, () => client, () => undefined, 'fake', () => clock.t);
    engine.kick(); await engine.drain();
    let task = store.getTask(taskId)!;
    expect(task).toMatchObject({ status: 'retry_wait', failureCount: 1, nextAttemptAt: clock.t + 60_000, startSeq: 0, endSeq: 1 });
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(0);

    clock.t += 59_999;
    engine.kick(); await engine.drain();
    expect(store.getTask(taskId)?.status).toBe('retry_wait');
    expect(call).toBe(1);

    for (const [index, delay] of [60_000, 300_000, 900_000].entries()) {
      if (index === 0) clock.t += 1; else clock.t = store.getTask(taskId)!.nextAttemptAt!;
      engine.kick(); await engine.drain();
      task = store.getTask(taskId)!;
      if (index < 2) {
        expect(task.failureCount).toBe(index + 2);
        expect(task.nextAttemptAt).toBe(clock.t + [300_000, 900_000][index]);
      } else {
        expect(task.status).toBe('failed');
        expect(task.failureCount).toBe(4);
        expect(task.nextAttemptAt).toBeNull();
        expect(task.displayStatus).toBe('重试');
        expect(task.startSeq).toBe(0);
        expect(task.endSeq).toBe(1);
        expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(0);
      }
    }
    expect(call).toBe(4);
    expect(store.retryTask(taskId, clock.t)).toEqual({ ok: true });
    expect(store.getTask(taskId)).toMatchObject({ status: 'queued', failureCount: 0, startSeq: 0, endSeq: 1 });
    engine.kick(); await engine.drain();
    task = store.getTask(taskId)!;
    expect(task.status).toBe('succeeded');
    expect(call).toBe(5);
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(1);
  });

  it('exposes 等待模型 by leaving a queued batch unclaimed when no client is ready', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, thresholdEnabled: true, thresholdCount: 2 }, clock.t);
    const pushed = push(store, clock, 2, 1);
    const engine = new SummaryEngine(store, () => null, () => undefined, 'fake', () => clock.t);
    engine.kick(); await engine.drain();
    expect(store.getTask(pushed.taskId!)?.status).toBe('queued');
    expect(store.getConversation(pk)?.pendingCount).toBe(2);
    expect(store.getConversation(pk)?.activeTask?.status).toBe('queued');
  });

  it('rejects evidence IDs outside the batch and advances no cursor', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, thresholdEnabled: false }, clock.t);
    push(store, clock, 2, 1);
    const taskId = store.summarizeNow(pk, clock.t).taskId!;
    const model = fakeModel(() => JSON.stringify({ items: [{ title: 'x', owner: null, dueAt: null, status: 'open', evidenceMessageIds: ['not-in-this-batch'] }] }));
    const engine = new SummaryEngine(store, () => model.client, () => undefined, 'fake', () => clock.t);
    engine.kick(); await engine.drain();
    expect(store.getTask(taskId)).toMatchObject({ status: 'retry_wait', errorCode: 'EVIDENCE_NOT_IN_BATCH', startSeq: 0, endSeq: 2 });
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(0);
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM summary_reports').get()).toEqual({ n: 0 });
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM todos').get()).toEqual({ n: 0 });
  });

  it('commits report, todos, cursor and success atomically', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, thresholdEnabled: false }, clock.t);
    push(store, clock, 3, 1);
    const taskId = store.summarizeNow(pk, clock.t).taskId!;
    expect(store.claimNextTask(clock.t)).toBe(taskId);
    // Evidence is read back from the DB; only IDs are stored in todos.
    const before = store.getConversation(pk)!.lastSummarizedSeq;
    expect(() => store.completeTask(taskId, [{
      title: '伪造证据', owner: null, dueAt: null, status: 'open', evidenceMessageIds: ['m-1', 'does-not-exist'],
    }], 1, 'fake', clock.t)).toThrow('EVIDENCE_NOT_IN_BATCH');
    expect(store.getConversation(pk)!.lastSummarizedSeq).toBe(before);
    expect(store.getTask(taskId)?.status).toBe('running');
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM summary_reports').get()).toEqual({ n: 0 });
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM todos').get()).toEqual({ n: 0 });
    const report = store.completeTask(taskId, [{
      title: '交预算表', owner: '小王', dueAt: '2026-12-24T10:00:00.000Z', status: 'open', evidenceMessageIds: ['m-2'],
    }], 1, 'fake', clock.t);
    expect(report.itemCount).toBe(1);
    expect(report.items[0].evidence[0].text).toBe('消息 2');
    expect(store.getConversation(pk)!.lastSummarizedSeq).toBe(3);
    expect(store.getTask(taskId)?.status).toBe('succeeded');
    const stored = store.db.prepare('SELECT evidence_message_ids_json FROM todos').get() as { evidence_message_ids_json: string };
    expect(JSON.parse(stored.evidence_message_ids_json)).toEqual(['m-2']);
    expect(store.getTodo(report.items[0].id)?.evidence[0].text).toBe('消息 2');
  });

  it('skips model on dues with no new messages and advances the schedule without a task', () => {
    const clock = { t: localTime(2026, 12, 20, 19) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, scheduleMode: 'daily', dailyTime: '20:00', thresholdEnabled: false }, clock.t);
    clock.t = localTime(2026, 12, 20, 20);
    expect(store.runDueSchedules(clock.t)).toBe(0);
    expect(store.getState().tasks).toHaveLength(0);
    expect(store.getConversation(pk)?.nextDueAt).toBe(localTime(2026, 12, 21, 20));
  });

  it('recovers an interrupted batch, catches up the most recent missed schedule once, and keeps the fixed boundary', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-todo-restart-'));
    const dbPath = path.join(dir, 'chat-todo.db');
    let store = new ChatTodoStore(dbPath, { now: () => clock.t });
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, scheduleMode: 'interval', intervalValue: 1, intervalUnit: 'minutes', thresholdEnabled: false }, clock.t);
    push(store, clock, 2, 1);
    const taskId = store.summarizeNow(pk, clock.t).taskId!;
    expect(store.claimNextTask(clock.t)).toBe(taskId);
    expect(store.getTask(taskId)?.status).toBe('running');
    store.close();
    clock.t = localTime(2026, 12, 20, 15, 10);
    store = new ChatTodoStore(dbPath, { now: () => clock.t });
    expect(store.recoverInterrupted(clock.t)).toBe(1);
    expect(store.getTask(taskId)).toMatchObject({ status: 'queued', startSeq: 0, endSeq: 2, triggerKind: 'manual' });
    // Only one catch-up task exists although nine interval occurrences were missed.
    expect(store.runDueSchedules(clock.t)).toBe(0);
    const count = store.db.prepare('SELECT COUNT(*) AS n FROM summary_tasks').get() as { n: number };
    expect(count.n).toBe(1);
    const model = fakeModel();
    const engine = new SummaryEngine(store, () => model.client, () => undefined, 'fake', () => clock.t);
    engine.kick(); await engine.drain();
    expect(store.getTask(taskId)?.status).toBe('succeeded');
    expect(model.calls[0].messageIds).toEqual(['m-1', 'm-2']);
    expect(store.getConversation(pk)?.lastSummarizedSeq).toBe(2);
    expect(store.getConversation(pk)?.nextDueAt).toBe(clock.t + 60_000);
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('catches up an overdue scheduled batch after restart if no task was running', async () => {
    const clock = { t: localTime(2026, 12, 20, 19) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    store.updateConversation(pk, { enabled: true, scheduleMode: 'interval', intervalValue: 15, intervalUnit: 'minutes', thresholdEnabled: false }, clock.t);
    push(store, clock, 2, 1);
    clock.t = localTime(2026, 12, 20, 20, 30);
    expect(store.runDueSchedules(clock.t)).toBe(1);
    const tasks = store.getState().tasks;
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ startSeq: 0, endSeq: 2, triggerKind: 'scheduled' });
    expect(store.getConversation(pk)?.nextDueAt).toBe(clock.t + 15 * 60_000);
    expect(store.runDueSchedules(clock.t)).toBe(0);
  });

  it('records a coverage gap for enabled QQ groups across downtime / pause and folds it into the next report', async () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const pk = seedConversation(store, clock);
    const other = seedConversation(store, clock, 'group-off');
    store.updateConversation(pk, { enabled: true, thresholdEnabled: false }, clock.t);
    store.heartbeat(clock.t);
    clock.t += 5 * 60_000;
    expect(store.recordDowntimeGaps(clock.t)).toBe(1);
    const conv = store.getConversation(pk)!;
    expect(conv.coverageGaps).toHaveLength(1);
    expect(conv.coverageGaps[0]).toMatchObject({ from: localTime(2026, 12, 20, 15), to: clock.t });
    expect(store.getConversation(other)?.coverageGaps).toHaveLength(0);
    push(store, clock, 1, 1);
    const taskId = store.summarizeNow(pk, clock.t).taskId!;
    const model = fakeModel();
    const engine = new SummaryEngine(store, () => model.client, () => undefined, 'fake', () => clock.t);
    engine.kick(); await engine.drain();
    const report = store.getReport(store.getTask(taskId)!.reportId!)!;
    expect(report.coverageGaps).toHaveLength(1);
    expect(store.getConversation(pk)?.coverageGaps[0].includedInReportId).toBe(report.id);
  });
});

describe('WeCom archive boundary', () => {
  it('persists archive messages and the sync position together, deduplicates, and skips disabled groups', () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    const records: WecomRecord[] = [
      { platform: 'wecom_archive', accountId: 'wecom-archive-primary', conversationId: 'wr-room-a', messageId: 'wecom-1', senderId: 'alice', senderName: 'alice', sentAt: new Date(clock.t).toISOString(), text: '周五交报告', archiveSeq: '100' },
      { platform: 'wecom_archive', accountId: 'wecom-archive-primary', conversationId: 'wr-room-b', messageId: 'wecom-2', senderId: 'bob', senderName: 'bob', sentAt: new Date(clock.t + 1000).toISOString(), text: '仅管理员可见测试', archiveSeq: '101' },
    ];
    const first = store.ingestWecomBatch(records, '101', clock.t);
    expect(first).toMatchObject({ inserted: 0, skipped: 2, syncSeq: '101', newConversations: 2 });
    expect(store.getSetting('wecom_sync_seq', '0')).toBe('101');
    const roomA = store.getState().conversations.find((c) => c.conversationId === 'wr-room-a')!;
    expect(roomA.platform).toBe('wecom_archive');
    expect(roomA.displayName).toBeNull();
    expect(roomA.effectiveName).toBe('未命名群');
    store.renameConversation(roomA.id, '项目群（本地名）', clock.t);
    store.updateConversation(roomA.id, { enabled: true, thresholdEnabled: false }, clock.t);
    const second = store.ingestWecomBatch([
      records[0],
      { ...records[0], messageId: 'wecom-3', text: '重复以外的另一条', archiveSeq: '102' },
      records[1],
    ], '102', clock.t + 5000);
    // room-a was already enabled: wecom-1 is new for this store, wecom-3 is new; room-b is skipped.
    expect(second).toMatchObject({ inserted: 2, skipped: 1, syncSeq: '102' });
    expect(store.getConversation(roomA.id)?.effectiveName).toBe('项目群（本地名）');
    expect(store.getConversation(roomA.id)?.pendingCount).toBe(2);
    const third = store.ingestWecomBatch([records[0], { ...records[0], messageId: 'wecom-3' }], '103', clock.t + 6000);
    expect(third).toMatchObject({ inserted: 0, duplicates: 2, syncSeq: '103' });
    expect(store.getConversation(roomA.id)?.pendingCount).toBe(2);
    // Invalid input rolls back before the cursor can move.
    expect(() => store.ingestWecomBatch([{ ...records[0], sentAt: 'not-a-date' }], '104', clock.t + 7000)).toThrow();
    expect(store.getSetting('wecom_sync_seq', '0')).toBe('103');
  });

  it('rolls back messages when the cursor update fails inside the transaction', () => {
    const clock = { t: localTime(2026, 12, 20, 15) };
    const store = makeStore(clock);
    store.ingestWecomBatch([], '1', clock.t);
    const room = store.getState().conversations.length;
    // Make the cursor write fail after valid rows were inserted inside the transaction.
    store.db.exec("CREATE TRIGGER fail_sync BEFORE UPDATE ON app_settings WHEN NEW.key = 'wecom_sync_seq' BEGIN SELECT RAISE(ABORT, 'simulated sync failure'); END;");
    expect(() => store.ingestWecomBatch([
      { platform: 'wecom_archive', accountId: 'wecom-archive-primary', conversationId: 'wr-room', messageId: 'm1', senderId: 'a', senderName: 'a', sentAt: new Date(clock.t).toISOString(), text: 'hello', archiveSeq: '2' },
    ], '2', clock.t)).toThrow();
    expect(store.getSetting('wecom_sync_seq', '0')).toBe('1');
    expect(store.getState().conversations).toHaveLength(room);
    expect((store.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(0);
  });
});
