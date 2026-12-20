import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { WecomState } from '../shared/types';
import type { ChatTodoStore, WecomRecord } from './store';

export interface WecomRunnerOptions {
  helperScript: string;
  pythonPath: string;
  sdkDir: string;
  configPath: string;
  store: ChatTodoStore;
  onChange?: () => void;
}

export class WecomArchiveRunner {
  private state: WecomState;
  private pulling = false;

  constructor(private readonly options: WecomRunnerOptions) {
    this.state = this.baseState();
  }

  private configured(): boolean {
    try { return fs.statSync(this.options.configPath).isFile(); } catch { return false; }
  }

  private baseState(): WecomState {
    const configured = this.configured();
    const seq = this.options.store.getSetting<string | null>('wecom_sync_seq', null);
    const at = this.options.store.getSetting<number | null>('wecom_last_sync_at', null);
    return {
      status: configured ? 'ready' : 'not_configured',
      lastSyncAt: at,
      lastSyncSeq: seq,
      message: configured
        ? '企业管理员已配置会话内容存档；普通个人微信群暂不可用'
        : '需要企业管理员配置会话内容存档；普通个人微信群暂不可用',
      personalWechat: 'unavailable',
    };
  }

  refreshFromStore(): void {
    const prev = this.state;
    this.state = this.baseState();
    if (prev.status === 'error' && this.configured()) {
      this.state = { ...this.state, status: 'error', message: prev.message };
    }
    this.notify();
  }

  getState(): WecomState {
    return { ...this.state };
  }

  private notify(): void {
    try { this.options.onChange?.(); } catch { /* observers are best-effort */ }
  }

  private runHelper(seq: string): Promise<{ ok: boolean; maxSeq?: string; records?: unknown[]; error?: string }> {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawn(this.options.pythonPath, [
        this.options.helperScript,
        '--config', this.options.configPath,
        '--seq', seq,
        '--limit', '200',
        '--sdk-dir', this.options.sdkDir,
      ], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      });
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        resolve({ ok: false, error: '企业微信会话存档拉取超时' });
      }, 90_000);
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < 64 * 1024 * 1024) stdout += chunk.toString('utf8');
      });
      // Error text is intentionally not logged or displayed; the helper emits a sanitized JSON message.
      child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 4096) stderr += chunk.toString('utf8'); });
      child.once('error', () => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve({ ok: false, error: '无法启动企业微信会话存档桥' });
      });
      child.once('exit', () => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
        if (!line) { resolve({ ok: false, error: '企业微信会话存档桥未返回结果' }); return; }
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          if (parsed.ok === true) {
            resolve({ ok: true, maxSeq: String(parsed.maxSeq ?? seq), records: Array.isArray(parsed.records) ? parsed.records : [] });
          } else {
            resolve({ ok: false, error: typeof parsed.error === 'string' ? parsed.error.slice(0, 200) : '企业微信会话存档拉取失败' });
          }
        } catch {
          resolve({ ok: false, error: '企业微信会话存档桥返回了无法解析的结果' });
        }
      });
    });
  }

  async pullOnce(now = Date.now()): Promise<void> {
    if (this.pulling) return;
    if (!this.configured()) {
      this.state = this.baseState();
      this.notify();
      return;
    }
    this.pulling = true;
    this.state = { ...this.state, status: 'pulling', message: '正在拉取企业微信会话存档…' };
    this.notify();
    try {
      const seq = this.options.store.getSetting<string>('wecom_sync_seq', '0');
      const result = await this.runHelper(seq);
      if (!result.ok) {
        this.state = { ...this.baseState(), status: 'error', message: result.error || '企业微信会话存档拉取失败，进度未确认' };
        this.notify();
        return;
      }
      if (!/^\d+$/.test(String(result.maxSeq))) throw new Error('INVALID_WECOM_SEQ');
      const records: WecomRecord[] = [];
      for (const raw of result.records ?? []) {
        const r = raw as Record<string, unknown>;
        if (typeof r.text !== 'string' || !r.text.trim()) continue;
        records.push({
          platform: 'wecom_archive',
          accountId: 'wecom-archive-primary',
          conversationId: String(r.conversationId ?? ''),
          messageId: String(r.messageId ?? ''),
          senderId: String(r.senderId ?? ''),
          senderName: typeof r.senderName === 'string' && r.senderName.trim() ? r.senderName : String(r.senderId ?? ''),
          sentAt: String(r.sentAt ?? ''),
          text: r.text,
          archiveSeq: String(r.archiveSeq ?? ''),
        });
      }
      // ingestWecomBatch commits deduplicated messages and the new sync position together.
      // Only after that transaction returns do we expose the new cursor and acknowledge success.
      this.options.store.ingestWecomBatch(records, String(result.maxSeq), now);
      this.options.store.setSetting('wecom_last_sync_at', now);
      this.state = {
        status: 'ready', lastSyncAt: now, lastSyncSeq: String(result.maxSeq),
        message: '企业管理员已配置会话内容存档；普通个人微信群暂不可用', personalWechat: 'unavailable',
      };
    } catch {
      this.state = { ...this.baseState(), status: 'error', message: '存档消息落库失败，同步进度未确认，将在下个周期重试' };
    } finally {
      this.pulling = false;
      this.notify();
    }
  }
}
