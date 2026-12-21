import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import type { AstrBotState, QqBindingState } from '../shared/types';
import { getFreePort } from './model';

export interface AstrBotManagerOptions {
  backendDir: string;
  pluginSourceDir: string;
  rootDir: string;
  spoolDir: string;
  policyPath: string;
  ingressUrl: string;
  ingressToken: string;
  getEnabledConversationIds: () => string[];
  getStoredAccountId: () => string | null;
  storeAccountId: (accountId: string | null) => void;
  onChange?: () => void;
}

interface PendingBinding {
  taskId: string;
  bindKey: string;
  qrUrl: string;
  intervalMs: number;
  startedAt: number;
}

type ConfigObject = Record<string, any>;

function safeParseConfig(file: string): ConfigObject | null {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function atomicWrite(file: string, content: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

export class AstrBotManager {
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private state: AstrBotState = { status: 'stopped', qqBound: false, accountId: null, error: null, restartCount: 0 };
  private startPromise: Promise<void> | null = null;
  private stopping = false;
  private pendingBinding: PendingBinding | null = null;
  private bindingPublic: QqBindingState = { status: 'idle' };
  private restartCount = 0;
  private readonly options: AstrBotManagerOptions;
  private readonly configPath: string;
  private readonly pythonPath: string;
  private readonly launcherPath: string;

  constructor(options: AstrBotManagerOptions) {
    this.options = options;
    this.configPath = path.join(options.rootDir, 'data', 'cmd_config.json');
    this.pythonPath = path.join(options.backendDir, 'python', 'python.exe');
    this.launcherPath = path.join(options.backendDir, 'launch_backend.py');
  }

  getState(): AstrBotState {
    return { ...this.state };
  }

  getBindingState(): QqBindingState {
    return { ...this.bindingPublic };
  }

  private setState(patch: Partial<AstrBotState>): void {
    this.state = { ...this.state, ...patch };
    try { this.options.onChange?.(); } catch { /* state observers are best-effort */ }
  }

  private setBinding(next: QqBindingState): void {
    this.bindingPublic = next;
    try { this.options.onChange?.(); } catch { /* ignored */ }
  }

  isRunning(): boolean {
    return this.state.status === 'running' && this.child !== null && this.child.exitCode === null && this.port !== null;
  }

  private makeJwt(): { token: string; username: string } {
    const cfg = safeParseConfig(this.configPath);
    const dashboard = cfg?.dashboard ?? {};
    const secret = String(dashboard.jwt_secret ?? '');
    const username = String(dashboard.username ?? 'astrbot');
    if (!secret) throw new Error('ASTRBOT_AUTH_NOT_READY');
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ username, iat: now, exp: now + 30 * 86400 })).toString('base64url');
    const signature = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
    return { token: `${header}.${payload}.${signature}`, username };
  }

  private apiBase(): string {
    if (!this.port) throw new Error('ASTRBOT_NOT_RUNNING');
    return `http://127.0.0.1:${this.port}`;
  }

  private async api(method: string, apiPath: string, body?: unknown, timeoutMs = 20_000): Promise<any> {
    const { token } = this.makeJwt();
    let res: Response;
    try {
      res = await fetch(`${this.apiBase()}${apiPath}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new Error('ASTRBOT_UNREACHABLE');
    }
    let json: any = null;
    try { json = await res.json(); } catch { /* handled below */ }
    if (!res.ok) {
      const detail = typeof json?.detail === 'string' ? json.detail : typeof json?.message === 'string' ? json.message : `HTTP ${res.status}`;
      throw new Error(`ASTRBOT_API_ERROR:${detail.slice(0, 160)}`);
    }
    if (json && typeof json === 'object' && 'status' in json) {
      if (json.status !== 'ok') throw new Error(`ASTRBOT_API_ERROR:${String(json.message || '请求失败').slice(0, 160)}`);
      return json.data;
    }
    return json;
  }

  private prepareRuntimeFiles(port: number): void {
    fs.mkdirSync(this.options.rootDir, { recursive: true });
    fs.mkdirSync(path.join(this.options.rootDir, 'data', 'plugins'), { recursive: true });
    const prebundledDist = path.join(this.options.backendDir, 'prebundled-dashboard', 'dist');
    const dataDist = path.join(this.options.rootDir, 'data', 'dist');
    if (fs.existsSync(prebundledDist) && !fs.existsSync(path.join(dataDist, 'index.html'))) {
      // Bundle the exact AstrBot v4.30.5 dashboard version so first start does not need
      // an extra background download before the QR flow is available.
      fs.rmSync(dataDist, { recursive: true, force: true });
      fs.cpSync(prebundledDist, dataDist, { recursive: true });
    }
    const pluginTarget = path.join(this.options.rootDir, 'data', 'plugins', 'chat_todo_ingress');
    fs.rmSync(pluginTarget, { recursive: true, force: true });
    fs.cpSync(this.options.pluginSourceDir, pluginTarget, { recursive: true });
    fs.mkdirSync(this.options.spoolDir, { recursive: true });

    const existing = safeParseConfig(this.configPath);
    const cfg: ConfigObject = existing ?? {};
    cfg.config_version = cfg.config_version ?? 6;
    cfg.platform_settings = {
      ...(cfg.platform_settings ?? {}),
      enable_id_white_list: false,
      id_whitelist: [],
      id_whitelist_log: false,
      ignore_bot_self_message: false,
    };
    cfg.provider_settings = { ...(cfg.provider_settings ?? {}), enable: false };
    cfg.provider = Array.isArray(cfg.provider) ? cfg.provider : [];
    cfg.platform = Array.isArray(cfg.platform) ? cfg.platform : [];
    cfg.wake_prefix = ['/__chat_todo_never_command__'];
    cfg.plugin_set = ['chat_todo_ingress'];
    cfg.disabled_plugins = Array.isArray(cfg.disabled_plugins) ? cfg.disabled_plugins.filter((x: unknown) => x !== 'chat_todo_ingress') : [];
    cfg.log_level = 'WARNING';
    cfg.log_file_enable = false;
    cfg.dashboard = {
      ...(cfg.dashboard ?? {}),
      enable: true,
      host: '127.0.0.1',
      port,
      username: cfg.dashboard?.username || 'chat-todo-local',
      jwt_secret: cfg.dashboard?.jwt_secret || crypto.randomBytes(48).toString('base64url'),
      onboarding_pending: false,
      password_change_required: false,
      trust_proxy_headers: false,
    };
    // The local AstrBot dashboard is only used by the main process for QQ's official QR flow.
    // It must stay on loopback and never expose a 0.0.0.0 listener.
    cfg.dashboard.host = '127.0.0.1';
    atomicWrite(this.configPath, JSON.stringify(cfg, null, 2));
    this.writePolicyFile();
  }

  writePolicyFile(): void {
    const cfg = safeParseConfig(this.configPath);
    const platforms: ConfigObject[] = Array.isArray(cfg?.platform) ? cfg!.platform : [];
    const qq = platforms.find((p) => p.type === 'qq_official' && p.appid);
    const accountId = this.state.accountId || (qq ? `qq_official_${String(qq.appid)}` : 'qq_official');
    const policy = {
      accountId,
      enabledConversationIds: this.options.getEnabledConversationIds().filter((x) => typeof x === 'string'),
    };
    fs.mkdirSync(path.dirname(this.options.policyPath), { recursive: true });
    atomicWrite(this.options.policyPath, JSON.stringify(policy));
  }

  private readBoundAccount(): { bound: boolean; accountId: string | null } {
    const cfg = safeParseConfig(this.configPath);
    const platforms: ConfigObject[] = Array.isArray(cfg?.platform) ? cfg!.platform : [];
    const qq = platforms.find((p) => p.type === 'qq_official' && p.enable !== false && p.appid);
    if (!qq) return { bound: false, accountId: null };
    const stored = this.options.getStoredAccountId();
    const configIds = new Set(platforms.map((p) => String(p.id)));
    const accountId = stored && configIds.has(stored) ? stored : String(qq.id || `qq_official_${String(qq.appid)}`);
    return { bound: true, accountId };
  }

  async start(): Promise<void> {
    if (this.isRunning()) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.doStart().finally(() => { this.startPromise = null; });
    return this.startPromise;
  }

  private async doStart(): Promise<void> {
    this.stopping = false;
    this.pendingBinding = null;
    this.setBinding({ status: 'idle' });
    this.setState({ status: 'starting', error: null });
    let child: ChildProcess | null = null;
    try {
      if (!fs.existsSync(this.pythonPath) || !fs.existsSync(this.launcherPath)) {
        throw new Error('ASTRBOT_RUNTIME_MISSING');
      }
      const port = await getFreePort();
      this.port = port;
      this.prepareRuntimeFiles(port);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ASTRBOT_ROOT: this.options.rootDir,
        ASTRBOT_DASHBOARD_HOST: '127.0.0.1',
        ASTRBOT_DASHBOARD_PORT: String(port),
        DASHBOARD_HOST: '127.0.0.1',
        DASHBOARD_PORT: String(port),
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONUNBUFFERED: '1',
        OPENBLAS_NUM_THREADS: '1',
        CHAT_TODO_INGRESS_URL: this.options.ingressUrl,
        CHAT_TODO_INGRESS_TOKEN: this.options.ingressToken,
        CHAT_TODO_POLICY_FILE: this.options.policyPath,
        CHAT_TODO_SPOOL_DIR: this.options.spoolDir,
      };
      delete env.SSLKEYLOGFILE;
      // stdio is ignored on purpose: AstrBot logs/errors could otherwise capture chat content.
      child = spawn(this.pythonPath, [this.launcherPath], {
        cwd: this.options.rootDir,
        env,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      this.child = child;
      child.once('exit', () => {
        if (this.child === child) {
          this.child = null;
          this.port = null;
          if (!this.stopping && this.state.status === 'running') {
            this.setBinding({ status: 'idle' });
            this.setState({ status: 'error', qqBound: false, error: 'QQ 接入服务意外退出' });
          }
        }
      });
      const deadline = Date.now() + 120_000;
      let ready = false;
      while (Date.now() < deadline && !this.stopping) {
        if (!this.child || this.child.exitCode !== null) throw new Error('ASTRBOT_EXITED');
        try {
          const { token } = this.makeJwt();
          const res = await fetch(`${this.apiBase()}/api/v1/bots`, {
            headers: { authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(2000),
          });
          if (res.ok) { ready = true; break; }
        } catch { /* still starting */ }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (this.stopping) return;
      if (!ready) throw new Error('ASTRBOT_START_TIMEOUT');
      const bound = this.readBoundAccount();
      if (bound.bound && bound.accountId) this.options.storeAccountId(bound.accountId);
      this.setState({
        status: 'running',
        qqBound: bound.bound,
        accountId: bound.accountId,
        error: null,
      });
      this.writePolicyFile();
    } catch (error) {
      const code = error instanceof Error ? error.message : 'ASTRBOT_START_FAILED';
      await this.killChild(child);
      this.child = null;
      this.port = null;
      if (!this.stopping) {
        const safe = code === 'ASTRBOT_START_TIMEOUT'
          ? 'QQ 接入服务启动超时'
          : code === 'ASTRBOT_RUNTIME_MISSING'
            ? '安装包缺少 QQ 接入运行时'
            : 'QQ 接入服务启动失败';
        this.setState({ status: 'error', qqBound: false, error: safe });
      }
    }
  }

  private async killChild(child: ChildProcess | null): Promise<void> {
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          } else child.kill('SIGKILL');
        } catch { /* ignore */ }
        resolve();
      }, 6000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      try { child.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.pendingBinding = null;
    this.setBinding({ status: 'idle' });
    if (this.startPromise) {
      // A start in flight observes stopping and cleans up itself; wait a short while then force.
      await Promise.race([this.startPromise.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 8000))]);
    }
    const child = this.child;
    this.child = null;
    this.port = null;
    await this.killChild(child);
    this.setState({ status: 'stopped', qqBound: false, accountId: null, error: null });
  }

  async restart(): Promise<void> {
    this.restartCount += 1;
    await this.stop();
    await this.start();
    this.state.restartCount = this.restartCount;
  }

  async startQqBinding(): Promise<QqBindingState> {
    if (!this.isRunning()) {
      const state: QqBindingState = { status: 'error', message: 'QQ 接入服务尚未就绪' };
      this.setBinding(state);
      return state;
    }
    try {
      const data = await this.api('POST', '/api/v1/bot-types/qq_official/registration', { action: 'start', platform_config: {} });
      const taskId = String(data?.task_id ?? data?.registration_code ?? '');
      const bindKey = String(data?.bind_key ?? '');
      const qrUrl = String(data?.qrcode ?? '');
      if (!taskId || !bindKey || !qrUrl) throw new Error('ASTRBOT_QR_RESPONSE_INVALID');
      const intervalMs = Math.max(1000, Number(data?.interval ?? 2) * 1000);
      this.pendingBinding = { taskId, bindKey, qrUrl, intervalMs, startedAt: Date.now() };
      const qrDataUrl = await QRCode.toDataURL(qrUrl, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
      const state: QqBindingState = { status: 'pending', qrDataUrl, pollIntervalMs: intervalMs, message: '请用手机 QQ 扫码并按提示完成机器人绑定' };
      this.setBinding(state);
      return state;
    } catch {
      const state: QqBindingState = { status: 'error', message: '暂时无法创建 QQ 扫码绑定，请检查网络后重试' };
      this.setBinding(state);
      return state;
    }
  }

  async pollQqBinding(): Promise<QqBindingState & { accountId?: string | null }> {
    const pending = this.pendingBinding;
    if (!pending) {
      const state = this.bindingPublic.status === 'created'
        ? this.bindingPublic
        : { status: 'error' as const, message: '二维码已失效，请重新获取' };
      if (!this.bindingPublic.qrDataUrl) this.setBinding(state);
      return { ...state };
    }
    if (Date.now() - pending.startedAt > 15 * 60_000) {
      this.pendingBinding = null;
      const state: QqBindingState = { status: 'expired', message: '二维码已过期，请重新获取' };
      this.setBinding(state);
      return state;
    }
    try {
      const data = await this.api('POST', '/api/v1/bot-types/qq_official/registration', {
        action: 'poll', platform_config: {}, task_id: pending.taskId, bind_key: pending.bindKey,
      });
      const status = String(data?.status ?? '');
      if (status === 'pending') {
        const state: QqBindingState = { ...this.bindingPublic, status: 'pending', message: '等待手机 QQ 确认绑定' };
        this.setBinding(state);
        return state;
      }
      if (status === 'expired') {
        this.pendingBinding = null;
        const state: QqBindingState = { status: 'expired', message: '二维码已过期，请重新获取' };
        this.setBinding(state);
        return state;
      }
      if (status !== 'created') {
        this.pendingBinding = null;
        const state: QqBindingState = { status: 'error', message: 'QQ 绑定未完成，请重新获取二维码' };
        this.setBinding(state);
        return state;
      }
      const appid = String(data?.appid ?? '').trim();
      const secret = String(data?.secret ?? '').trim();
      if (!appid || !secret) throw new Error('ASTRBOT_BINDING_INCOMPLETE');
      const accountId = await this.installQqBot(appid, secret);
      this.pendingBinding = null;
      const state: QqBindingState = { status: 'created', message: 'QQ 机器人已绑定，下一步请把它添加到群并开启全量消息' };
      this.setBinding(state);
      return { ...state, accountId };
    } catch (error) {
      const message = error instanceof Error && error.message.includes('ASTRBOT_API_ERROR')
        ? 'QQ 绑定确认失败，请稍后重试'
        : '等待 QQ 绑定结果时网络异常，请稍后重试';
      const state: QqBindingState = { ...this.bindingPublic, status: 'pending', message };
      // A transient poll failure keeps the QR challenge alive; a polling call can be retried.
      this.setBinding(state);
      return state;
    }
  }

  private async installQqBot(appid: string, secret: string): Promise<string> {
    const accountId = `qq_official_${appid}`;
    const botConfig = {
      id: accountId,
      type: 'qq_official',
      name: 'QQ 群聊',
      enable: true,
      appid,
      secret,
      enable_group_c2c: true,
      enable_guild_direct_message: false,
    };
    const cfgBefore = safeParseConfig(this.configPath);
    const existingPlatforms: ConfigObject[] = Array.isArray(cfgBefore?.platform) ? cfgBefore!.platform : [];
    const oldQq = existingPlatforms.filter((p) => p.type === 'qq_official');
    // Remove any previous QQ binding so two bots never receive the same group twice.
    for (const old of oldQq) {
      if (old.id === accountId) continue;
      try { await this.api('POST', '/api/config/platform/delete', { id: String(old.id) }); } catch { /* best-effort */ }
    }
    const same = oldQq.find((p) => p.id === accountId);
    if (same) {
      await this.api('POST', '/api/config/platform/update', { id: accountId, config: botConfig });
    } else {
      await this.api('POST', '/api/config/platform/new', botConfig);
    }
    const cfgAfter = safeParseConfig(this.configPath);
    const platforms: ConfigObject[] = Array.isArray(cfgAfter?.platform) ? cfgAfter!.platform : [];
    if (!platforms.some((p) => p.id === accountId && p.type === 'qq_official' && p.appid && p.enable !== false)) {
      throw new Error('ASTRBOT_BOT_NOT_SAVED');
    }
    this.options.storeAccountId(accountId);
    this.setState({ status: 'running', qqBound: true, accountId, error: null });
    this.writePolicyFile();
    return accountId;
  }
}
