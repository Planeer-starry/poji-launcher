import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActionAck,
  AppStateDto,
  ConversationPatch,
  QqBindingState,
  ReportDto,
  TodoDto,
} from '../shared/types';
import { QQ_PLATFORM, WECOM_PLATFORM } from '../shared/types';
import { AstrBotManager } from './astrbot';
import { SummaryEngine } from './engine';
import { IngressServer } from './ingress';
import { LocalLlamaServer, type ModelClient } from './model';
import { ModelDownloader, modelPathIn } from './model-download';
import { ChatTodoStore } from './store';
import { WecomArchiveRunner } from './wecom';

export interface ServicePaths {
  dataDir: string;
  backendDir: string;
  llamaDir: string;
  pluginSourceDir: string;
  wecomSdkDir: string;
  wecomHelperScript: string;
  wecomAdminConfig: string;
}

export type SafeLogFn = (code: string, safeDetail?: string) => void;

export class AppService {
  public readonly store: ChatTodoStore;
  private readonly paths: ServicePaths;
  private readonly log: SafeLogFn;
  private readonly onChange: () => void;
  private readonly modelDownloader: ModelDownloader;
  private readonly modelServer: LocalLlamaServer;
  private readonly engine: SummaryEngine;
  private astrBot: AstrBotManager | null = null;
  private ingress: IngressServer | null = null;
  private wecom: WecomArchiveRunner | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ingressToken = '';
  private paused = false;
  private pausedAt: number | null = null;
  private shuttingDown = false;
  private started = false;
  private modelStarting = false;
  private modelRetryAfter = 0;
  private lastWecomAttempt = 0;
  private lastTickBroadcast = 0;

  constructor(paths: ServicePaths, log: SafeLogFn = () => undefined, onChange: () => void = () => undefined) {
    this.paths = paths;
    this.log = log;
    this.onChange = onChange;
    fs.mkdirSync(paths.dataDir, { recursive: true });
    fs.mkdirSync(path.join(paths.dataDir, 'models'), { recursive: true });
    this.store = new ChatTodoStore(path.join(paths.dataDir, 'chat-todo.db'));
    this.modelDownloader = new ModelDownloader({
      targetPath: modelPathIn(paths.dataDir),
      onChange: () => {
        if (this.modelDownloader.isReady()) void this.ensureModelStarted();
        this.onChange();
      },
    });
    this.modelServer = new LocalLlamaServer({ llamaDir: paths.llamaDir, modelPath: modelPathIn(paths.dataDir) });
    this.engine = new SummaryEngine(this.store, () => this.client(), () => this.onChange());
  }

  private client(): ModelClient | null {
    if (this.paused || this.shuttingDown) return null;
    if (!this.modelDownloader.isReady() || !this.modelServer.isRunning()) return null;
    return this.modelServer;
  }

  private isModelAvailable(): boolean {
    return !this.paused && this.modelDownloader.isReady() && this.modelServer.isRunning();
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const now = Date.now();
    this.store.recoverInterrupted(now);
    this.store.recordDowntimeGaps(now);
    const savedToken = this.store.getSetting<string | null>('ingress_token', null);
    this.ingressToken = savedToken && /^[a-f0-9]{64}$/.test(savedToken) ? savedToken : crypto.randomBytes(32).toString('hex');
    if (savedToken !== this.ingressToken) this.store.setSetting('ingress_token', this.ingressToken);

    const spoolDir = path.join(this.paths.dataDir, 'astrbot-ingress-spool');
    const policyPath = path.join(this.paths.dataDir, 'astrbot', 'ingress-policy.json');
    this.ingress = new IngressServer(this.ingressToken, this.store, () => {
      this.engine.kick();
      this.onChange();
    });
    const ingressUrl = await this.ingress.start();
    this.astrBot = new AstrBotManager({
      backendDir: this.paths.backendDir,
      pluginSourceDir: this.paths.pluginSourceDir,
      rootDir: path.join(this.paths.dataDir, 'astrbot'),
      spoolDir,
      policyPath,
      ingressUrl,
      ingressToken: this.ingressToken,
      getEnabledConversationIds: () =>
        this.store.getState().conversations.filter((c) => c.platform === QQ_PLATFORM && c.enabled && c.accountId === (this.astrBot?.getState().accountId ?? 'qq_official')).map((c) => c.conversationId),
      getStoredAccountId: () => this.store.getSetting<string | null>('qq_account_id', null),
      storeAccountId: (accountId) => this.store.setSetting('qq_account_id', accountId),
      onChange: () => this.onChange(),
    });
    this.wecom = new WecomArchiveRunner({
      helperScript: this.paths.wecomHelperScript,
      pythonPath: path.join(this.paths.backendDir, 'python', 'python.exe'),
      sdkDir: this.paths.wecomSdkDir,
      configPath: this.paths.wecomAdminConfig,
      store: this.store,
      onChange: () => this.onChange(),
    });
    this.timer = setInterval(() => { void this.tick(); }, 1000);
    this.log('service.started');
    void this.astrBot.start();
    if (this.modelDownloader.isReady()) void this.ensureModelStarted();
    void this.tick();
  }

  async ensureModelStarted(): Promise<void> {
    if (this.shuttingDown || this.paused) return;
    if (!this.modelDownloader.isReady() || this.modelServer.isRunning() || this.modelStarting) return;
    if (Date.now() < this.modelRetryAfter) return;
    this.modelStarting = true;
    try {
      await this.modelServer.start();
      this.log('model.started');
    } catch {
      this.modelRetryAfter = Date.now() + 10_000;
      this.log('model.start_failed');
    } finally {
      this.modelStarting = false;
      this.engine.kick();
      this.onChange();
    }
  }

  private async tick(): Promise<void> {
    if (this.shuttingDown) return;
    const now = Date.now();
    try {
      this.store.heartbeat(now);
      if (this.paused) return;
      this.store.runDueSchedules(now);
      if (this.modelDownloader.isReady() && !this.modelServer.isRunning() && !this.modelStarting) void this.ensureModelStarted();
      this.engine.kick();
      if (this.wecom && now - this.lastWecomAttempt >= 15_000) {
        this.lastWecomAttempt = now;
        const state = this.wecom.getState();
        if (state.status !== 'not_configured') void this.wecom.pullOnce(now);
      }
      // Low-frequency refresh keeps countdowns and externally arriving groups visible.
      if (now - this.lastTickBroadcast >= 3000) {
        this.lastTickBroadcast = now;
        this.onChange();
      }
    } catch {
      this.log('scheduler.tick_failed');
    }
  }

  getState(): AppStateDto {
    const base = this.store.getState();
    base.now = Date.now();
    base.paused = this.paused;
    base.onboardingComplete = this.store.getSetting<boolean>('onboarding_complete', false);
    base.model = this.modelDownloader.getState();
    base.astrbot = this.astrBot?.getState() ?? base.astrbot;
    base.astrbot.restartCount = base.astrbot.restartCount ?? 0;
    base.wecom = this.wecom?.getState() ?? base.wecom;
    base.qqBinding = this.astrBot?.getBindingState() ?? { status: 'idle' };
    const available = this.isModelAvailable();
    const taskMap = new Map<number, typeof base.tasks[number]>();
    base.tasks = base.tasks.map((task) => {
      const mapped = task.status === 'queued' && !available ? { ...task, displayStatus: '等待模型' } : task;
      taskMap.set(mapped.id, mapped);
      return mapped;
    });
    base.conversations = base.conversations.map((conv) => ({
      ...conv,
      activeTask: conv.activeTask ? taskMap.get(conv.activeTask.id) ?? (conv.activeTask.status === 'queued' && !available ? { ...conv.activeTask, displayStatus: '等待模型' } : conv.activeTask) : null,
    }));
    return base;
  }

  async renameConversation(pk: number, localName: string): Promise<ActionAck> {
    if (!Number.isInteger(pk)) return { ok: false, code: 'INVALID_INPUT' };
    const ok = this.store.renameConversation(pk, String(localName ?? ''));
    this.onChange();
    return ok ? { ok: true } : { ok: false, code: 'NOT_FOUND' };
  }

  async updateConversation(pk: number, patch: ConversationPatch): Promise<ActionAck> {
    if (!Number.isInteger(pk) || !patch || typeof patch !== 'object') return { ok: false, code: 'INVALID_INPUT' };
    const allowed: ConversationPatch = {};
    if (typeof patch.enabled === 'boolean') allowed.enabled = patch.enabled;
    if (patch.scheduleMode === 'daily' || patch.scheduleMode === 'interval') allowed.scheduleMode = patch.scheduleMode;
    if (typeof patch.dailyTime === 'string') allowed.dailyTime = patch.dailyTime;
    if (typeof patch.intervalValue === 'number') allowed.intervalValue = patch.intervalValue;
    if (patch.intervalUnit === 'minutes' || patch.intervalUnit === 'hours') allowed.intervalUnit = patch.intervalUnit;
    if (typeof patch.thresholdEnabled === 'boolean') allowed.thresholdEnabled = patch.thresholdEnabled;
    if (typeof patch.thresholdCount === 'number') allowed.thresholdCount = patch.thresholdCount;
    const result = this.store.updateConversation(pk, allowed, Date.now());
    if (!result.ok) return { ok: false, code: result.code ?? 'UPDATE_FAILED' };
    if (this.astrBot) this.astrBot.writePolicyFile();
    this.engine.kick();
    if (allowed.enabled) {
      const conv = this.store.getConversation(pk);
      if (conv?.platform === WECOM_PLATFORM && this.wecom && this.wecom.getState().status !== 'not_configured') {
        void this.wecom.pullOnce(Date.now());
      }
    }
    this.onChange();
    return { ok: true };
  }

  async summarizeNow(pk: number): Promise<ActionAck> {
    if (!Number.isInteger(pk)) return { ok: false, code: 'INVALID_INPUT' };
    const result = this.store.summarizeNow(pk, Date.now());
    if (result.ok) this.engine.kick();
    this.onChange();
    return { ok: Boolean(result.ok), code: result.code, message: result.message };
  }

  async retryTask(taskId: number): Promise<ActionAck> {
    if (!Number.isInteger(taskId)) return { ok: false, code: 'INVALID_INPUT' };
    const result = this.store.retryTask(taskId, Date.now());
    if (result.ok) this.engine.kick();
    this.onChange();
    return { ok: result.ok, code: result.code };
  }

  getTodo(todoId: number): TodoDto | null {
    if (!Number.isInteger(todoId)) return null;
    return this.store.getTodo(todoId);
  }

  getReport(reportId: number): ReportDto | null {
    if (!Number.isInteger(reportId)) return null;
    return this.store.getReport(reportId);
  }

  async downloadModel(): Promise<ActionAck> {
    const state = this.modelDownloader.getState();
    if (state.status === 'ready') return { ok: true, code: 'ALREADY_READY' };
    this.modelDownloader.start();
    return { ok: true };
  }

  async retryModel(): Promise<ActionAck> {
    const state = this.modelDownloader.getState();
    if (state.status === 'ready') return { ok: true, code: 'ALREADY_READY' };
    if (state.status === 'error') this.modelDownloader.retry();
    else this.modelDownloader.start();
    return { ok: true };
  }

  async restartAstrbot(): Promise<ActionAck> {
    if (!this.astrBot) return { ok: false, code: 'NOT_STARTED' };
    if (this.paused) return { ok: false, code: 'PAUSED', message: '应用已暂停，请先从托盘继续' };
    await this.astrBot.restart();
    const state = this.astrBot.getState();
    this.onChange();
    return { ok: state.status === 'running', code: state.status === 'running' ? undefined : 'ASTRBOT_RESTART_FAILED', message: state.error ?? undefined };
  }

  async startQqBinding(): Promise<QqBindingState> {
    if (!this.astrBot) return { status: 'error', message: 'QQ 接入服务尚未就绪' };
    if (this.paused) return { status: 'error', message: '应用已暂停，请先从托盘继续' };
    if (!this.astrBot.isRunning()) await this.astrBot.start();
    return this.astrBot.startQqBinding();
  }

  async pollQqBinding(): Promise<QqBindingState & { accountId?: string | null }> {
    if (!this.astrBot) return { status: 'error', message: 'QQ 接入服务尚未就绪' };
    return this.astrBot.pollQqBinding();
  }

  async completeQqSetup(): Promise<ActionAck> {
    const state = this.getState();
    if (!state.astrbot.qqBound) return { ok: false, code: 'QQ_NOT_BOUND', message: '请先完成 QQ 扫码绑定' };
    const enabled = state.conversations.filter((c) => c.platform === QQ_PLATFORM && c.enabled);
    if (!enabled.length) return { ok: false, code: 'NO_GROUP_SELECTED', message: '请至少勾选一个群' };
    this.store.setSetting('onboarding_complete', true);
    this.onChange();
    return { ok: true };
  }

  async dismissOnboarding(): Promise<ActionAck> {
    this.store.setSetting('onboarding_complete', true);
    this.onChange();
    return { ok: true };
  }

  async pause(): Promise<void> {
    if (this.paused || this.shuttingDown) return;
    this.paused = true;
    this.pausedAt = Date.now();
    this.log('service.paused');
    await this.astrBot?.stop();
    this.onChange();
  }

  async resume(): Promise<void> {
    if (!this.paused || this.shuttingDown) return;
    const now = Date.now();
    const from = this.pausedAt ?? now;
    for (const conv of this.store.getState().conversations) {
      if (conv.platform === QQ_PLATFORM && conv.enabled && conv.accountId === (this.astrBot?.getState().accountId ?? 'qq_official')) {
        this.store.addCoverageGap(conv.id, from, now, '暂停接收期间 QQ 官方机器人不会补发群消息，期间内容可能缺失', now);
      }
    }
    this.paused = false;
    this.pausedAt = null;
    this.log('service.resumed');
    void this.astrBot?.start();
    if (this.modelDownloader.isReady()) void this.ensureModelStarted();
    this.engine.kick();
    this.onChange();
  }

  isPaused(): boolean {
    return this.paused;
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try { this.engine.stop(); } catch { /* ignore */ }
    await Promise.allSettled([
      this.astrBot?.stop() ?? Promise.resolve(),
      this.modelServer.stop(),
    ]);
    await this.engine.drain().catch(() => undefined);
    this.modelDownloader.abort();
    try { this.store.requeueAfterShutdown(Date.now()); } catch { /* closing */ }
    try { await this.ingress?.close(); } catch { /* closing */ }
    try { this.store.heartbeat(Date.now()); } catch { /* closing */ }
    try { this.store.close(); } catch { /* closing */ }
    this.log('service.stopped');
  }
}
