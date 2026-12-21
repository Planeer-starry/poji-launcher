import Database from 'better-sqlite3';
import type {
  AppStateDto,
  BriefTodo,
  ConversationDto,
  ConversationPatch,
  CoverageGap,
  IncomingQqMessage,
  IntervalUnit,
  Platform,
  ReportDto,
  ScheduleMode,
  TaskDto,
  TaskStatus,
  TodoDto,
  TodoStatus,
  TriggerKind,
  UnifiedMessage,
} from '../shared/types';
import { QQ_PLATFORM, WECOM_PLATFORM } from '../shared/types';

export interface StoreOptions {
  now?: () => number;
}

export interface TaskRunData {
  task: TaskDto;
  conversation: ConversationDto;
  messages: UnifiedMessage[];
}

export interface ModelSummaryItem {
  title: string;
  owner: string | null;
  dueAt: string | null;
  status: TodoStatus;
  evidenceMessageIds: string[];
}

export interface WecomRecord extends UnifiedMessage {
  archiveSeq: string;
}

export interface IngestResult {
  accepted: boolean;
  stored: boolean;
  duplicate: boolean;
  seq?: number;
  taskId?: number | null;
  ignoredDisabled?: boolean;
}

const UNFINISHED = "('queued','running','retry_wait','failed')";
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];

type Row = Record<string, unknown>;

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function nullableName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

function assertId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`INVALID_${name.toUpperCase()}`);
  }
  return value.trim().slice(0, 512);
}

function validateUnifiedMessage(input: UnifiedMessage): UnifiedMessage {
  if (input.platform !== QQ_PLATFORM && input.platform !== WECOM_PLATFORM) {
    throw new Error('INVALID_PLATFORM');
  }
  const sent = new Date(input.sentAt);
  if (!Number.isFinite(sent.getTime())) throw new Error('INVALID_SENT_AT');
  if (typeof input.text !== 'string' || !input.text.trim()) throw new Error('EMPTY_TEXT');
  return {
    platform: input.platform,
    accountId: assertId(input.accountId, 'accountId'),
    conversationId: assertId(input.conversationId, 'conversationId'),
    messageId: assertId(input.messageId, 'messageId'),
    senderId: assertId(input.senderId, 'senderId'),
    senderName: str(input.senderName).trim().slice(0, 200) || input.senderId.slice(0, 200),
    sentAt: sent.toISOString(),
    text: input.text.slice(0, 1_000_000),
  };
}

function validDailyTime(value: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return false;
  return Number(m[1]) >= 0 && Number(m[1]) <= 23 && Number(m[2]) >= 0 && Number(m[2]) <= 59;
}

export function nextDailyAt(dailyTime: string, after: number): number {
  const [h, m] = dailyTime.split(':').map(Number);
  const d = new Date(after);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= after) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function intervalMs(value: number, unit: IntervalUnit): number {
  return value * (unit === 'hours' ? 3_600_000 : 60_000);
}

export function computeNextDue(
  mode: ScheduleMode,
  dailyTime: string,
  intervalValue: number,
  intervalUnit: IntervalUnit,
  after: number,
): number {
  return mode === 'daily'
    ? nextDailyAt(dailyTime, after)
    : after + intervalMs(intervalValue, intervalUnit);
}

export class ChatTodoStore {
  public readonly db: Database.Database;
  private readonly now: () => number;

  constructor(dbPath: string, options: StoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('synchronous = FULL');
    this.db.pragma('busy_timeout = 5000');
    this.migrate();
  }

  close(): void {
    if (this.db.open) this.db.close();
  }

  private migrate(): void {
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)',
    );
    const appliedRows = this.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));
    if (applied.has(1)) return;
    const applyV1 = this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE conversations (
          pk INTEGER PRIMARY KEY AUTOINCREMENT,
          platform TEXT NOT NULL CHECK (platform IN ('qq_official','wecom_archive')),
          account_id TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          display_name TEXT,
          local_name TEXT,
          enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
          schedule_mode TEXT NOT NULL DEFAULT 'daily' CHECK (schedule_mode IN ('daily','interval')),
          daily_time TEXT NOT NULL DEFAULT '20:00',
          interval_value INTEGER NOT NULL DEFAULT 1 CHECK (interval_value > 0),
          interval_unit TEXT NOT NULL DEFAULT 'hours' CHECK (interval_unit IN ('minutes','hours')),
          threshold_enabled INTEGER NOT NULL DEFAULT 1 CHECK (threshold_enabled IN (0,1)),
          threshold_count INTEGER NOT NULL DEFAULT 50 CHECK (threshold_count > 0),
          last_summarized_seq INTEGER NOT NULL DEFAULT 0,
          next_due_at INTEGER,
          full_message_verified INTEGER NOT NULL DEFAULT 0 CHECK (full_message_verified IN (0,1)),
          last_message_at TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE (platform, account_id, conversation_id)
        );

        CREATE TABLE messages (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_pk INTEGER NOT NULL REFERENCES conversations(pk) ON DELETE CASCADE,
          platform TEXT NOT NULL,
          account_id TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          platform_message_id TEXT NOT NULL,
          sender_id TEXT NOT NULL,
          sender_name TEXT NOT NULL DEFAULT '',
          sent_at TEXT NOT NULL,
          text TEXT NOT NULL,
          received_at INTEGER NOT NULL,
          UNIQUE (platform, account_id, conversation_id, platform_message_id)
        );
        CREATE INDEX idx_messages_conversation_seq ON messages(conversation_pk, seq);
        CREATE INDEX idx_messages_conversation_sent ON messages(conversation_pk, sent_at, seq);

        CREATE TABLE summary_tasks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_pk INTEGER NOT NULL REFERENCES conversations(pk) ON DELETE CASCADE,
          start_seq INTEGER NOT NULL,
          end_seq INTEGER NOT NULL CHECK (end_seq >= start_seq),
          trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('scheduled','threshold','manual','recovery')),
          status TEXT NOT NULL CHECK (status IN ('queued','running','retry_wait','failed','succeeded')),
          attempt_count INTEGER NOT NULL DEFAULT 0,
          failure_count INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER,
          error_code TEXT,
          error_message TEXT,
          report_id INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          finished_at INTEGER
        );
        CREATE UNIQUE INDEX idx_one_unfinished_batch_per_conversation
          ON summary_tasks(conversation_pk) WHERE status IN ${UNFINISHED};
        CREATE INDEX idx_tasks_due ON summary_tasks(status, next_attempt_at);

        CREATE TABLE summary_reports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id INTEGER NOT NULL UNIQUE,
          conversation_pk INTEGER NOT NULL REFERENCES conversations(pk) ON DELETE CASCADE,
          start_seq INTEGER NOT NULL,
          end_seq INTEGER NOT NULL,
          generated_at INTEGER NOT NULL,
          model_id TEXT NOT NULL,
          chunk_count INTEGER NOT NULL,
          item_count INTEGER NOT NULL,
          coverage_gaps_json TEXT NOT NULL DEFAULT '[]'
        );

        CREATE TABLE todos (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          report_id INTEGER NOT NULL REFERENCES summary_reports(id) ON DELETE CASCADE,
          conversation_pk INTEGER NOT NULL REFERENCES conversations(pk) ON DELETE CASCADE,
          title TEXT NOT NULL,
          owner TEXT,
          due_at TEXT,
          status TEXT NOT NULL CHECK (status IN ('open','needs_confirmation')),
          evidence_message_ids_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX idx_todos_report ON todos(report_id);
        CREATE INDEX idx_todos_conversation ON todos(conversation_pk);

        CREATE TABLE collection_gaps (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_pk INTEGER NOT NULL REFERENCES conversations(pk) ON DELETE CASCADE,
          from_at INTEGER NOT NULL,
          to_at INTEGER NOT NULL,
          reason TEXT NOT NULL,
          included_in_report_id INTEGER,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX idx_gaps_conversation ON collection_gaps(conversation_pk, included_in_report_id);

        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (1, ?)').run(this.now());
    });
    applyV1();
  }

  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  private conversationRowByPk(pk: number): Row | undefined {
    return this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(pk) as Row | undefined;
  }

  private upsertConversation(txDb: Database.Database, input: {
    platform: Platform;
    accountId: string;
    conversationId: string;
    displayName?: string | null;
  }, now: number): Row {
    const existing = txDb
      .prepare('SELECT * FROM conversations WHERE platform = ? AND account_id = ? AND conversation_id = ?')
      .get(input.platform, input.accountId, input.conversationId) as Row | undefined;
    const display = nullableName(input.displayName);
    if (existing) {
      if (display && display !== existing.display_name) {
        txDb.prepare('UPDATE conversations SET display_name = ?, updated_at = ? WHERE pk = ?').run(display, now, existing.pk);
        return txDb.prepare('SELECT * FROM conversations WHERE pk = ?').get(existing.pk) as Row;
      }
      return existing;
    }
    const info = txDb
      .prepare(
        `INSERT INTO conversations(platform, account_id, conversation_id, display_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(input.platform, input.accountId, input.conversationId, display, now, now);
    return txDb.prepare('SELECT * FROM conversations WHERE pk = ?').get(Number(info.lastInsertRowid)) as Row;
  }

  private pendingCount(conversationPk: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.pk = m.conversation_pk
         WHERE m.conversation_pk = ? AND m.seq > c.last_summarized_seq AND length(trim(m.text)) > 0`,
      )
      .get(conversationPk) as { n: number };
    return Number(row.n);
  }

  private createOrReuseTaskInTx(
    txDb: Database.Database,
    conversationPk: number,
    trigger: TriggerKind,
    now: number,
    resetForManual: boolean,
  ): { taskId: number | null; reused: boolean; created: boolean } {
    const active = txDb
      .prepare(`SELECT * FROM summary_tasks WHERE conversation_pk = ? AND status IN ${UNFINISHED} LIMIT 1`)
      .get(conversationPk) as Row | undefined;
    if (active) {
      if (resetForManual && (active.status === 'failed' || active.status === 'retry_wait')) {
        txDb
          .prepare(
            `UPDATE summary_tasks SET status = 'queued', failure_count = 0, next_attempt_at = ?,
             error_code = NULL, error_message = NULL, updated_at = ? WHERE id = ?`,
          )
          .run(now, now, active.id);
      }
      return { taskId: Number(active.id), reused: true, created: false };
    }
    const conv = txDb.prepare('SELECT * FROM conversations WHERE pk = ?').get(conversationPk) as Row;
    const maxRow = txDb.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM messages WHERE conversation_pk = ?').get(conversationPk) as { max_seq: number };
    const endSeq = Number(maxRow.max_seq);
    const startSeq = Number(conv.last_summarized_seq);
    if (endSeq <= startSeq) return { taskId: null, reused: false, created: false };
    const info = txDb
      .prepare(
        `INSERT INTO summary_tasks(conversation_pk, start_seq, end_seq, trigger_kind, status, attempt_count,
          failure_count, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'queued', 0, 0, ?, ?, ?)`,
      )
      .run(conversationPk, startSeq, endSeq, trigger, now, now, now);
    return { taskId: Number(info.lastInsertRowid), reused: false, created: true };
  }

  createOrReuseTask(conversationPk: number, trigger: TriggerKind, now = this.now(), resetForManual = false): { taskId: number | null; reused: boolean; created: boolean } {
    const tx = this.db.transaction(() => this.createOrReuseTaskInTx(this.db, conversationPk, trigger, now, resetForManual));
    return tx();
  }

  receiveQqMessage(input: IncomingQqMessage, now = this.now()): IngestResult {
    const validated = validateUnifiedMessage(input) as IncomingQqMessage;
    const display = nullableName(input.displayName);
    const isMention = input.isMention === true;
    const tx = this.db.transaction((): IngestResult => {
      let conv = this.upsertConversation(this.db, {
        platform: QQ_PLATFORM,
        accountId: validated.accountId,
        conversationId: validated.conversationId,
        displayName: display,
      }, now);
      if (!Number(conv.enabled)) {
        // The privacy boundary is enforced here as well as in the bundled plugin: text for a
        // disabled group is never persisted, even if a stale client still sent it.
        return { accepted: true, stored: false, duplicate: false, ignoredDisabled: true };
      }
      const duplicate = this.db
        .prepare(
          `SELECT seq FROM messages WHERE platform = ? AND account_id = ? AND conversation_id = ? AND platform_message_id = ?`,
        )
        .get(validated.platform, validated.accountId, validated.conversationId, validated.messageId) as { seq: number } | undefined;
      if (duplicate) {
        return { accepted: true, stored: false, duplicate: true, seq: Number(duplicate.seq) };
      }
      const info = this.db
        .prepare(
          `INSERT INTO messages(conversation_pk, platform, account_id, conversation_id, platform_message_id,
            sender_id, sender_name, sent_at, text, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          conv.pk,
          validated.platform,
          validated.accountId,
          validated.conversationId,
          validated.messageId,
          validated.senderId,
          validated.senderName,
          validated.sentAt,
          validated.text,
          now,
        );
      const seq = Number(info.lastInsertRowid);
      const updates: string[] = [];
      const params: unknown[] = [];
      if (!isMention) {
        updates.push('full_message_verified = 1');
      }
      if (!conv.last_message_at || String(conv.last_message_at) < validated.sentAt) {
        updates.push('last_message_at = ?');
        params.push(validated.sentAt);
      }
      if (updates.length) {
        params.push(now, conv.pk);
        this.db.prepare(`UPDATE conversations SET ${updates.join(', ')}, updated_at = ? WHERE pk = ?`).run(...params);
      }
      conv = this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(conv.pk) as Row;
      let taskId: number | null = null;
      if (Number(conv.enabled) && Number(conv.threshold_enabled)) {
        const pending = Number(
          (this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_pk = ? AND seq > ?').get(conv.pk, conv.last_summarized_seq) as { n: number }).n,
        );
        if (pending >= Number(conv.threshold_count)) {
          taskId = this.createOrReuseTaskInTx(this.db, Number(conv.pk), 'threshold', now, false).taskId;
        }
      }
      return { accepted: true, stored: true, duplicate: false, seq, taskId };
    });
    return tx();
  }

  receiveQqMetadata(input: {
    accountId: string;
    conversationId: string;
    displayName?: string | null;
  }, now = this.now()): { accepted: boolean } {
    const accountId = assertId(input.accountId, 'accountId');
    const conversationId = assertId(input.conversationId, 'conversationId');
    const display = nullableName(input.displayName);
    const tx = this.db.transaction(() => {
      this.upsertConversation(this.db, {
        platform: QQ_PLATFORM,
        accountId,
        conversationId,
        displayName: display,
      }, now);
    });
    tx();
    return { accepted: true };
  }

  ingestWecomBatch(records: WecomRecord[], maxSeq: string, now = this.now()): { inserted: number; duplicates: number; skipped: number; syncSeq: string; newConversations: number } {
    if (!/^\d+$/.test(maxSeq)) throw new Error('INVALID_WECOM_SEQ');
    for (const r of records) {
      validateUnifiedMessage({ ...r, platform: WECOM_PLATFORM, accountId: 'wecom-archive-primary' });
      if (!/^\d+$/.test(String(r.archiveSeq))) throw new Error('INVALID_ARCHIVE_SEQ');
    }
    const accountId = 'wecom-archive-primary';
    const tx = this.db.transaction(() => {
      let inserted = 0;
      let duplicates = 0;
      let skipped = 0;
      let newConversations = 0;
      for (const record of records) {
        const before = this.db
          .prepare('SELECT pk FROM conversations WHERE platform = ? AND account_id = ? AND conversation_id = ?')
          .get(WECOM_PLATFORM, accountId, record.conversationId);
        const conv = this.upsertConversation(this.db, {
          platform: WECOM_PLATFORM,
          accountId,
          conversationId: record.conversationId,
        }, now);
        if (!before) newConversations += 1;
        if (!Number(conv.enabled)) {
          skipped += 1;
          continue;
        }
        const exists = this.db
          .prepare('SELECT seq FROM messages WHERE platform = ? AND account_id = ? AND conversation_id = ? AND platform_message_id = ?')
          .get(WECOM_PLATFORM, accountId, record.conversationId, record.messageId);
        if (exists) {
          duplicates += 1;
          continue;
        }
        this.db
          .prepare(
            `INSERT INTO messages(conversation_pk, platform, account_id, conversation_id, platform_message_id,
              sender_id, sender_name, sent_at, text, received_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            conv.pk,
            WECOM_PLATFORM,
            accountId,
            record.conversationId,
            record.messageId,
            record.senderId,
            record.senderName || record.senderId,
            new Date(record.sentAt).toISOString(),
            record.text,
            now,
          );
        inserted += 1;
        const updated = this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(conv.pk) as Row;
        if (!updated.last_message_at || String(updated.last_message_at) < new Date(record.sentAt).toISOString()) {
          this.db
            .prepare('UPDATE conversations SET last_message_at = ?, updated_at = ? WHERE pk = ?')
            .run(new Date(record.sentAt).toISOString(), now, conv.pk);
        }
        if (Number(updated.enabled) && Number(updated.threshold_enabled)) {
          const pending = Number(
            (this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_pk = ? AND seq > ?').get(conv.pk, updated.last_summarized_seq) as { n: number }).n,
          );
          if (pending >= Number(updated.threshold_count)) {
            this.createOrReuseTaskInTx(this.db, Number(conv.pk), 'threshold', now, false);
          }
        }
      }
      // Cursor is part of the same commit as the deduplicated messages. A failed transaction
      // leaves both the messages and this position untouched, so the next pull can retry.
      this.db.prepare('INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run('wecom_sync_seq', JSON.stringify(maxSeq));
      return { inserted, duplicates, skipped, syncSeq: maxSeq, newConversations };
    });
    return tx();
  }

  renameConversation(pk: number, localName: string, now = this.now()): boolean {
    const trimmed = localName.trim().slice(0, 80);
    const info = this.db
      .prepare('UPDATE conversations SET local_name = ?, updated_at = ? WHERE pk = ?')
      .run(trimmed || null, now, pk);
    return info.changes > 0;
  }

  updateConversation(pk: number, patch: ConversationPatch, now = this.now()): { ok: boolean; code?: string; changedTaskId?: number | null } {
    const conv = this.conversationRowByPk(pk);
    if (!conv) return { ok: false, code: 'NOT_FOUND' };
    if (patch.scheduleMode !== undefined && patch.scheduleMode !== 'daily' && patch.scheduleMode !== 'interval') {
      return { ok: false, code: 'INVALID_SCHEDULE' };
    }
    if (patch.dailyTime !== undefined && !validDailyTime(patch.dailyTime)) return { ok: false, code: 'INVALID_TIME' };
    if (patch.intervalUnit !== undefined && patch.intervalUnit !== 'minutes' && patch.intervalUnit !== 'hours') {
      return { ok: false, code: 'INVALID_INTERVAL_UNIT' };
    }
    if (patch.intervalValue !== undefined && (!Number.isInteger(patch.intervalValue) || patch.intervalValue < 1 || patch.intervalValue > 10_080)) {
      return { ok: false, code: 'INVALID_INTERVAL' };
    }
    if (patch.thresholdCount !== undefined && (!Number.isInteger(patch.thresholdCount) || patch.thresholdCount < 1 || patch.thresholdCount > 10_000)) {
      return { ok: false, code: 'INVALID_THRESHOLD' };
    }
    const tx = this.db.transaction(() => {
      const next: Row = { ...conv };
      let scheduleChanged = false;
      if (patch.enabled !== undefined && Boolean(patch.enabled) !== Boolean(conv.enabled)) {
        next.enabled = patch.enabled ? 1 : 0;
        scheduleChanged = true;
      }
      if (patch.scheduleMode !== undefined) { next.schedule_mode = patch.scheduleMode; scheduleChanged = true; }
      if (patch.dailyTime !== undefined) { next.daily_time = patch.dailyTime; scheduleChanged = true; }
      if (patch.intervalValue !== undefined) { next.interval_value = patch.intervalValue; scheduleChanged = true; }
      if (patch.intervalUnit !== undefined) { next.interval_unit = patch.intervalUnit; scheduleChanged = true; }
      if (patch.thresholdEnabled !== undefined) { next.threshold_enabled = patch.thresholdEnabled ? 1 : 0; }
      if (patch.thresholdCount !== undefined) { next.threshold_count = patch.thresholdCount; }
      if (!Number(next.enabled)) {
        next.next_due_at = null;
      } else if (scheduleChanged || next.next_due_at === null) {
        next.next_due_at = computeNextDue(
          next.schedule_mode as ScheduleMode,
          String(next.daily_time),
          Number(next.interval_value),
          next.interval_unit as IntervalUnit,
          now,
        );
      }
      this.db
        .prepare(
          `UPDATE conversations SET enabled = ?, schedule_mode = ?, daily_time = ?, interval_value = ?, interval_unit = ?,
            threshold_enabled = ?, threshold_count = ?, next_due_at = ?, updated_at = ? WHERE pk = ?`,
        )
        .run(
          next.enabled,
          next.schedule_mode,
          next.daily_time,
          next.interval_value,
          next.interval_unit,
          next.threshold_enabled,
          next.threshold_count,
          next.next_due_at,
          now,
          pk,
        );
      let changedTaskId: number | null = null;
      if (Number(next.enabled) && Number(next.threshold_enabled)) {
        const pending = this.pendingCount(pk);
        if (pending >= Number(next.threshold_count)) {
          changedTaskId = this.createOrReuseTaskInTx(this.db, pk, 'threshold', now, false).taskId;
        }
      }
      return changedTaskId;
    });
    const changedTaskId = tx();
    return { ok: true, changedTaskId: changedTaskId ?? undefined };
  }

  summarizeNow(pk: number, now = this.now()): { ok: boolean; code?: string; taskId?: number | null; created?: boolean; reused?: boolean; message?: string } {
    const tx = this.db.transaction(() => {
      const conv = this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(pk) as Row | undefined;
      if (!conv) return { ok: false, code: 'NOT_FOUND' };
      if (!Number(conv.enabled)) return { ok: false, code: 'GROUP_DISABLED', message: '请先启用这个群' };
      const pending = this.pendingCount(pk);
      const result = this.createOrReuseTaskInTx(this.db, pk, 'manual', now, true);
      if (result.taskId === null) {
        return { ok: false, code: 'NOTHING_NEW', message: pending === 0 ? '没有新增消息，本次跳过模型' : '当前没有可汇总的新消息' };
      }
      return { ok: true, taskId: result.taskId, created: result.created, reused: result.reused };
    });
    return tx();
  }

  retryTask(taskId: number, now = this.now()): { ok: boolean; code?: string } {
    const tx = this.db.transaction(() => {
      const task = this.db.prepare('SELECT * FROM summary_tasks WHERE id = ?').get(taskId) as Row | undefined;
      if (!task) return { ok: false, code: 'NOT_FOUND' };
      if (task.status === 'succeeded') return { ok: false, code: 'ALREADY_DONE' };
      if (task.status === 'failed' || task.status === 'retry_wait') {
        this.db
          .prepare(
            `UPDATE summary_tasks SET status = 'queued', failure_count = 0, next_attempt_at = ?, error_code = NULL,
             error_message = NULL, updated_at = ? WHERE id = ?`,
          )
          .run(now, now, taskId);
      }
      return { ok: true };
    });
    return tx();
  }

  runDueSchedules(now = this.now()): number {
    const tx = this.db.transaction(() => {
      const due = this.db
        .prepare('SELECT * FROM conversations WHERE enabled = 1 AND next_due_at IS NOT NULL AND next_due_at <= ?')
        .all(now) as Row[];
      let createdCount = 0;
      for (const conv of due) {
        const res = this.createOrReuseTaskInTx(this.db, Number(conv.pk), 'scheduled', now, false);
        if (res.created) createdCount += 1;
        const nextDue = computeNextDue(
          conv.schedule_mode as ScheduleMode,
          String(conv.daily_time),
          Number(conv.interval_value),
          conv.interval_unit as IntervalUnit,
          now,
        );
        this.db.prepare('UPDATE conversations SET next_due_at = ?, updated_at = ? WHERE pk = ?').run(nextDue, now, conv.pk);
      }
      return createdCount;
    });
    return tx();
  }

  claimNextTask(now = this.now()): number | null {
    const tx = this.db.transaction(() => {
      const task = this.db
        .prepare(
          `SELECT * FROM summary_tasks WHERE status = 'queued'
             OR (status = 'retry_wait' AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?)
           ORDER BY created_at ASC, id ASC LIMIT 1`,
        )
        .get(now) as Row | undefined;
      if (!task) return null;
      this.db
        .prepare(
          `UPDATE summary_tasks SET status = 'running', attempt_count = attempt_count + 1,
             next_attempt_at = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(now, task.id);
      return Number(task.id);
    });
    return tx();
  }

  recoverInterrupted(now = this.now()): number {
    const info = this.db
      .prepare(
        `UPDATE summary_tasks SET status = 'queued', next_attempt_at = ?, error_code = 'INTERRUPTED',
          error_message = '上次运行中断，已恢复原批次', updated_at = ? WHERE status = 'running'`,
      )
      .run(now, now);
    return info.changes;
  }

  requeueAfterShutdown(now = this.now()): number {
    // A clean exit may interrupt an in-flight model call. Re-arm that fixed batch immediately
    // for the next launch while keeping its boundary and retry budget.
    const info = this.db
      .prepare(
        `UPDATE summary_tasks SET status = 'queued', next_attempt_at = ?, error_code = NULL,
          error_message = NULL, updated_at = ? WHERE status IN ('running', 'retry_wait')`,
      )
      .run(now, now);
    return info.changes;
  }

  failTask(taskId: number, code: string, message: string, now = this.now()): { status: TaskStatus | null; nextAttemptAt: number | null; failureCount: number } {
    const tx = this.db.transaction(() => {
      const task = this.db.prepare('SELECT * FROM summary_tasks WHERE id = ?').get(taskId) as Row | undefined;
      if (!task || task.status !== 'running') return { status: null, nextAttemptAt: null, failureCount: 0 };
      const failureCount = Number(task.failure_count) + 1;
      let status: TaskStatus;
      let nextAttemptAt: number | null;
      if (failureCount <= RETRY_DELAYS_MS.length) {
        status = 'retry_wait';
        nextAttemptAt = now + RETRY_DELAYS_MS[failureCount - 1];
      } else {
        status = 'failed';
        nextAttemptAt = null;
      }
      this.db
        .prepare(
          `UPDATE summary_tasks SET status = ?, failure_count = ?, next_attempt_at = ?, error_code = ?,
             error_message = ?, updated_at = ? WHERE id = ?`,
        )
        .run(status, failureCount, nextAttemptAt, code.slice(0, 80), message.slice(0, 500), now, taskId);
      return { status, nextAttemptAt, failureCount };
    });
    return tx();
  }

  completeTask(taskId: number, items: ModelSummaryItem[], chunkCount: number, modelId: string, now = this.now()): ReportDto {
    const tx = this.db.transaction(() => {
      const task = this.db.prepare('SELECT * FROM summary_tasks WHERE id = ?').get(taskId) as Row | undefined;
      if (!task || task.status !== 'running') throw new Error('TASK_NOT_RUNNING');
      const conv = this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(task.conversation_pk) as Row;
      const startSeq = Number(task.start_seq);
      const endSeq = Number(task.end_seq);
      const messages = this.db
        .prepare('SELECT seq, platform_message_id FROM messages WHERE conversation_pk = ? AND seq > ? AND seq <= ?')
        .all(conv.pk, startSeq, endSeq) as Array<{ seq: number; platform_message_id: string }>;
      const allowed = new Map(messages.map((m) => [String(m.platform_message_id), Number(m.seq)]));
      for (const item of items) {
        if (!item.evidenceMessageIds.length) throw new Error('MISSING_EVIDENCE');
        for (const id of item.evidenceMessageIds) {
          if (!allowed.has(id)) throw new Error('EVIDENCE_NOT_IN_BATCH');
        }
      }
      const gaps = this.db
        .prepare('SELECT * FROM collection_gaps WHERE conversation_pk = ? AND included_in_report_id IS NULL ORDER BY id')
        .all(conv.pk) as Row[];
      const gapsJson = JSON.stringify(gaps.map((g) => ({ from: Number(g.from_at), to: Number(g.to_at), reason: String(g.reason) })));
      // Re-check the cursor and advance it atomically with the report, todos, and task state.
      if (Number(conv.last_summarized_seq) !== startSeq) throw new Error('CURSOR_CHANGED');
      const reportInfo = this.db
        .prepare(
          `INSERT INTO summary_reports(task_id, conversation_pk, start_seq, end_seq, generated_at, model_id, chunk_count, item_count, coverage_gaps_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(taskId, conv.pk, startSeq, endSeq, now, modelId, chunkCount, items.length, gapsJson);
      const reportId = Number(reportInfo.lastInsertRowid);
      const insertTodo = this.db.prepare(
        `INSERT INTO todos(report_id, conversation_pk, title, owner, due_at, status, evidence_message_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of items) {
        insertTodo.run(
          reportId,
          conv.pk,
          item.title,
          item.owner,
          item.dueAt,
          item.status,
          JSON.stringify(item.evidenceMessageIds),
          now,
        );
      }
      const cursorInfo = this.db
        .prepare('UPDATE conversations SET last_summarized_seq = ?, updated_at = ? WHERE pk = ? AND last_summarized_seq = ?')
        .run(endSeq, now, conv.pk, startSeq);
      if (cursorInfo.changes !== 1) throw new Error('CURSOR_CHANGED');
      this.db
        .prepare(
          `UPDATE summary_tasks SET status = 'succeeded', report_id = ?, finished_at = ?, next_attempt_at = NULL,
             error_code = NULL, error_message = NULL, failure_count = 0, updated_at = ? WHERE id = ?`,
        )
        .run(reportId, now, now, taskId);
      if (gaps.length) {
        this.db
          .prepare('UPDATE collection_gaps SET included_in_report_id = ? WHERE conversation_pk = ? AND included_in_report_id IS NULL')
          .run(reportId, conv.pk);
      }
      return { reportId, startSeq, endSeq };
    });
    const { reportId } = tx();
    const report = this.getReport(reportId);
    if (!report) throw new Error('REPORT_NOT_FOUND');
    return report;
  }

  getTask(taskId: number): TaskDto | null {
    const row = this.db.prepare('SELECT * FROM summary_tasks WHERE id = ?').get(taskId) as Row | undefined;
    return row ? this.mapTask(row) : null;
  }

  getTaskRunData(taskId: number): TaskRunData | null {
    const row = this.db.prepare('SELECT * FROM summary_tasks WHERE id = ?').get(taskId) as Row | undefined;
    if (!row) return null;
    const task = this.mapTask(row);
    const conversation = this.getConversation(Number(row.conversation_pk));
    if (!conversation) return null;
    const msgRows = this.db
      .prepare(
        `SELECT * FROM messages WHERE conversation_pk = ? AND seq > ? AND seq <= ? AND length(trim(text)) > 0
         ORDER BY sent_at ASC, seq ASC`,
      )
      .all(row.conversation_pk, row.start_seq, row.end_seq) as Row[];
    const messages = msgRows.map((m) => ({
      platform: String(m.platform) as Platform,
      accountId: String(m.account_id),
      conversationId: String(m.conversation_id),
      messageId: String(m.platform_message_id),
      senderId: String(m.sender_id),
      senderName: String(m.sender_name),
      sentAt: String(m.sent_at),
      text: String(m.text),
    }));
    return { task, conversation, messages };
  }

  addCoverageGap(conversationPk: number, fromAt: number, toAt: number, reason: string, now = this.now()): void {
    if (!(toAt > fromAt)) return;
    this.db
      .prepare('INSERT INTO collection_gaps(conversation_pk, from_at, to_at, reason, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(conversationPk, fromAt, toAt, reason.slice(0, 300), now);
  }

  recordDowntimeGaps(now = this.now()): number {
    let gaps = 0;
    const tx = this.db.transaction(() => {
      const previous = this.getSetting<number | null>('last_runtime_seen_at', null);
      if (previous && previous < now) {
        const convs = this.db.prepare("SELECT pk FROM conversations WHERE enabled = 1 AND platform = 'qq_official'").all() as Array<{ pk: number }>;
        for (const conv of convs) {
          this.addCoverageGap(conv.pk, previous, now, '应用离线期间 QQ 官方机器人不会补发群消息，期间内容可能缺失', now);
          gaps += 1;
        }
      }
      this.setSetting('last_runtime_seen_at', now);
    });
    tx();
    return gaps;
  }

  heartbeat(now = this.now()): void {
    this.setSetting('last_runtime_seen_at', now);
  }

  private mapTask(row: Row): TaskDto {
    const conv = this.db.prepare('SELECT pk, platform, display_name, local_name, conversation_id FROM conversations WHERE pk = ?').get(row.conversation_pk) as Row | undefined;
    const status = String(row.status) as TaskStatus;
    let displayStatus: string;
    switch (status) {
      case 'queued': displayStatus = '排队中'; break;
      case 'running': displayStatus = '汇总中'; break;
      case 'retry_wait': displayStatus = `等待自动重试（第 ${Number(row.failure_count)} 次失败）`; break;
      case 'failed': displayStatus = '重试'; break;
      default: displayStatus = '已完成';
    }
    return {
      id: Number(row.id),
      conversationPk: Number(row.conversation_pk),
      conversationLabel: conv ? String(conv.local_name || conv.display_name || '未命名群') : '未知群聊',
      platform: (conv ? String(conv.platform) : QQ_PLATFORM) as Platform,
      startSeq: Number(row.start_seq),
      endSeq: Number(row.end_seq),
      triggerKind: String(row.trigger_kind) as TriggerKind,
      status,
      attemptCount: Number(row.attempt_count),
      failureCount: Number(row.failure_count),
      nextAttemptAt: row.next_attempt_at === null ? null : Number(row.next_attempt_at),
      errorCode: row.error_code ? String(row.error_code) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      reportId: row.report_id === null ? null : Number(row.report_id),
      createdAt: Number(row.created_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
      displayStatus,
    };
  }

  listConversations(): ConversationDto[] {
    return this.getState().conversations;
  }

  getConversation(pk: number): ConversationDto | null {
    return this.getState().conversations.find((c) => c.id === pk) ?? null;
  }

  getReport(reportId: number): ReportDto | null {
    const row = this.db.prepare('SELECT * FROM summary_reports WHERE id = ?').get(reportId) as Row | undefined;
    if (!row) return null;
    const conv = this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(row.conversation_pk) as Row;
    const label = String(conv.local_name || conv.display_name || '未命名群');
    const todoRows = this.db.prepare('SELECT * FROM todos WHERE report_id = ? ORDER BY id ASC').all(reportId) as Row[];
    const items: TodoDto[] = [];
    for (const todo of todoRows) {
      const detailed = this.mapTodoRow(todo, conv, label);
      items.push(detailed);
    }
    return {
      id: Number(row.id),
      taskId: Number(row.task_id),
      conversationPk: Number(row.conversation_pk),
      conversationLabel: label,
      platform: String(conv.platform) as Platform,
      startSeq: Number(row.start_seq),
      endSeq: Number(row.end_seq),
      generatedAt: Number(row.generated_at),
      modelId: String(row.model_id),
      chunkCount: Number(row.chunk_count),
      itemCount: Number(row.item_count),
      coverageGaps: JSON.parse(String(row.coverage_gaps_json || '[]')) as CoverageGap[],
      items,
    };
  }

  getTodo(todoId: number): TodoDto | null {
    const row = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(todoId) as Row | undefined;
    if (!row) return null;
    const conv = this.db.prepare('SELECT * FROM conversations WHERE pk = ?').get(row.conversation_pk) as Row;
    return this.mapTodoRow(row, conv, String(conv.local_name || conv.display_name || '未命名群'));
  }

  private mapTodoRow(row: Row, conv: Row, label: string): TodoDto {
    let ids: string[] = [];
    try { ids = JSON.parse(String(row.evidence_message_ids_json)) as string[]; } catch { ids = []; }
    const evidence = ids.map((id) => {
      const m = this.db
        .prepare('SELECT seq, sender_name, sent_at, text FROM messages WHERE conversation_pk = ? AND platform_message_id = ?')
        .get(conv.pk, id) as Row | undefined;
      return m
        ? { messageId: id, senderName: String(m.sender_name), sentAt: String(m.sent_at), text: String(m.text), seq: Number(m.seq) }
        : null;
    }).filter((x): x is NonNullable<typeof x> => x !== null);
    return {
      id: Number(row.id),
      reportId: Number(row.report_id),
      conversationPk: Number(row.conversation_pk),
      conversationLabel: label,
      platform: String(conv.platform) as Platform,
      title: String(row.title),
      owner: row.owner === null ? null : String(row.owner),
      dueAt: row.due_at === null ? null : String(row.due_at),
      status: String(row.status) as TodoStatus,
      evidence,
      createdAt: Number(row.created_at),
    };
  }

  getState(): AppStateDto {
    const now = this.now();
    const convRows = this.db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_pk = c.pk AND m.seq > c.last_summarized_seq AND length(trim(m.text)) > 0) AS pending_count
         FROM conversations c ORDER BY (c.display_name IS NULL AND c.local_name IS NULL), COALESCE(c.local_name, c.display_name, c.conversation_id)`,
      )
      .all() as Row[];
    const allTasks = (this.db.prepare('SELECT * FROM summary_tasks ORDER BY id DESC LIMIT 200').all() as Row[]).map((r) => this.mapTask(r));
    const activeByConv = new Map<number, TaskDto>();
    for (const t of allTasks) {
      if (t.status !== 'succeeded' && !activeByConv.has(t.conversationPk)) activeByConv.set(t.conversationPk, t);
    }
    const conversations: ConversationDto[] = convRows.map((r) => {
      const pk = Number(r.pk);
      const gaps = this.db.prepare('SELECT * FROM collection_gaps WHERE conversation_pk = ? ORDER BY id DESC LIMIT 8').all(pk) as Row[];
      return {
        id: pk,
        platform: String(r.platform) as Platform,
        accountId: String(r.account_id),
        conversationId: String(r.conversation_id),
        displayName: r.display_name === null ? null : String(r.display_name),
        localName: r.local_name === null ? null : String(r.local_name),
        effectiveName: String(r.local_name || r.display_name || '未命名群'),
        enabled: Boolean(r.enabled),
        scheduleMode: String(r.schedule_mode) as ScheduleMode,
        dailyTime: String(r.daily_time),
        intervalValue: Number(r.interval_value),
        intervalUnit: String(r.interval_unit) as IntervalUnit,
        thresholdEnabled: Boolean(r.threshold_enabled),
        thresholdCount: Number(r.threshold_count),
        lastSummarizedSeq: Number(r.last_summarized_seq),
        pendingCount: Number(r.pending_count),
        nextDueAt: r.next_due_at === null ? null : Number(r.next_due_at),
        fullMessageVerified: Boolean(r.full_message_verified),
        lastMessageAt: r.last_message_at === null ? null : String(r.last_message_at),
        createdAt: Number(r.created_at),
        coverageGaps: gaps.map((g) => ({ from: Number(g.from_at), to: Number(g.to_at), reason: String(g.reason), includedInReportId: g.included_in_report_id === null ? null : Number(g.included_in_report_id) })),
        activeTask: activeByConv.get(pk) ?? null,
      };
    });
    const todoRows = this.db
      .prepare(
        `SELECT t.*, c.platform, c.display_name, c.local_name, c.conversation_id,
          (SELECT COUNT(*) FROM json_each(t.evidence_message_ids_json)) AS evidence_count
         FROM todos t JOIN conversations c ON c.pk = t.conversation_pk
         ORDER BY CASE t.status WHEN 'needs_confirmation' THEN 0 ELSE 1 END, t.id DESC`,
      )
      .all() as Row[];
    const todos: BriefTodo[] = todoRows.map((r) => ({
      id: Number(r.id),
      title: String(r.title),
      owner: r.owner === null ? null : String(r.owner),
      dueAt: r.due_at === null ? null : String(r.due_at),
      status: String(r.status) as TodoStatus,
      conversationLabel: String(r.local_name || r.display_name || '未命名群'),
      platform: String(r.platform) as Platform,
      evidenceCount: Number(r.evidence_count),
    }));
    const reportRows = this.db.prepare('SELECT id FROM summary_reports ORDER BY id DESC LIMIT 12').all() as Array<{ id: number }>;
    const recentReports = reportRows.map((r) => this.getReport(Number(r.id))).filter((r): r is ReportDto => r !== null);
    return {
      now,
      paused: false,
      onboardingComplete: false,
      model: { status: 'missing', bytesDownloaded: 0, totalBytes: 2497280256, progress: 0, error: null, version: '4.30.5', modelName: 'Qwen3-4B Q4_K_M', fileName: 'Qwen3-4B-Q4_K_M.gguf' },
      astrbot: { status: 'stopped', qqBound: false, accountId: null, error: null, restartCount: 0 },
      wecom: { status: 'not_configured', lastSyncAt: null, lastSyncSeq: null, message: '', personalWechat: 'unavailable' },
      qqBinding: { status: 'idle' },
      conversations,
      todos,
      tasks: allTasks,
      recentReports,
    };
  }

  // Exposed for integration tests that need to simulate a storage failure inside a transaction.
  runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }
}
