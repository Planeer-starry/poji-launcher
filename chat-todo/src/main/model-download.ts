import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ModelState } from '../shared/types';
import {
  MODEL_FILE,
  MODEL_FILE_BYTES,
  MODEL_REPO,
  MODEL_REVISION,
  MODEL_SHA256,
} from '../shared/types';

export interface ModelDownloadOptions {
  targetPath: string;
  urls?: string[];
  expectedBytes?: number;
  expectedSha256?: string;
  onChange?: (state: ModelState) => void;
  maxConsecutiveFailures?: number;
  idleTimeoutMs?: number;
}

const DEFAULT_REVISION_URL = (host: string): string =>
  `https://${host}/${MODEL_REPO}/resolve/${MODEL_REVISION}/${MODEL_FILE}`;

export class ModelDownloader {
  public readonly targetPath: string;
  private readonly partPath: string;
  private readonly markerPath: string;
  private readonly urls: string[];
  private readonly expectedBytes: number;
  private readonly expectedSha256: string;
  private readonly onChange?: (state: ModelState) => void;
  private readonly maxConsecutiveFailures: number;
  private readonly idleTimeoutMs: number;
  private state: ModelState;
  private running = false;
  private aborted = false;
  private controller: AbortController | null = null;
  private lastProgressEmit = 0;

  constructor(options: ModelDownloadOptions) {
    this.targetPath = options.targetPath;
    this.partPath = `${options.targetPath}.part`;
    this.markerPath = `${options.targetPath}.verified.json`;
    this.urls = options.urls ?? [DEFAULT_REVISION_URL('huggingface.co'), DEFAULT_REVISION_URL('hf-mirror.com')];
    this.expectedBytes = options.expectedBytes ?? MODEL_FILE_BYTES;
    this.expectedSha256 = options.expectedSha256 ?? MODEL_SHA256;
    this.onChange = options.onChange;
    this.maxConsecutiveFailures = options.maxConsecutiveFailures ?? 8;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 45_000;
    this.state = this.makeState('missing');
    this.initialize();
  }

  private makeState(status: ModelState['status'], extra: Partial<ModelState> = {}): ModelState {
    return {
      status,
      bytesDownloaded: 0,
      totalBytes: this.expectedBytes,
      progress: 0,
      error: null,
      version: 'v4.30.5 · llama.cpp b13548 · Qwen3-4B Q4_K_M',
      modelName: 'Qwen3-4B Q4_K_M',
      fileName: MODEL_FILE,
      ...extra,
    };
  }

  private initialize(): void {
    try {
      if (fs.existsSync(this.targetPath)) {
        const st = fs.statSync(this.targetPath);
        if (st.size === this.expectedBytes && fs.existsSync(this.markerPath)) {
          const marker = JSON.parse(fs.readFileSync(this.markerPath, 'utf8')) as { sha256?: string; size?: number };
          if (marker.sha256 === this.expectedSha256 && marker.size === this.expectedBytes) {
            this.state = this.makeState('ready', { bytesDownloaded: this.expectedBytes, progress: 1 });
            return;
          }
        }
        // An unverified target is never treated as ready. Remove a wrong-sized file so a retry
        // starts cleanly instead of silently running an unknown model.
        if (st.size !== this.expectedBytes) fs.rmSync(this.targetPath, { force: true });
      }
      if (fs.existsSync(this.partPath)) {
        let size = fs.statSync(this.partPath).size;
        if (size > this.expectedBytes) {
          fs.rmSync(this.partPath, { force: true });
          size = 0;
        }
        if (size > 0) {
          this.state = this.makeState('missing', {
            bytesDownloaded: size,
            progress: size / this.expectedBytes,
          });
        }
      }
    } catch {
      this.state = this.makeState('missing');
    }
  }

  getState(): ModelState {
    return { ...this.state };
  }

  isReady(): boolean {
    return this.state.status === 'ready';
  }

  isActive(): boolean {
    return this.running;
  }

  private setState(next: ModelState, force = true): void {
    this.state = next;
    const now = Date.now();
    if (force || now - this.lastProgressEmit > 180) {
      this.lastProgressEmit = now;
      try { this.onChange?.(this.getState()); } catch { /* observers must not break downloads */ }
    }
  }

  start(): void {
    if (this.running || this.state.status === 'ready') return;
    if (this.state.status === 'verifying') return;
    this.running = true;
    this.aborted = false;
    this.controller = new AbortController();
    void this.run().catch(() => undefined).finally(() => {
      this.running = false;
    });
  }

  retry(): void {
    if (this.running) return;
    this.setState(this.makeState('missing', {
      bytesDownloaded: fs.existsSync(this.partPath) ? fs.statSync(this.partPath).size : 0,
    }));
    this.start();
  }

  abort(): void {
    this.aborted = true;
    this.controller?.abort();
  }

  private async verifyFile(): Promise<boolean> {
    this.setState(this.makeState('verifying', { bytesDownloaded: this.expectedBytes, progress: 1 }));
    const hash = crypto.createHash('sha256');
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createReadStream(this.partPath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve());
      stream.on('error', reject);
    });
    if (this.aborted) return false;
    const digest = hash.digest('hex');
    if (digest !== this.expectedSha256) {
      await fsp.rm(this.partPath, { force: true });
      this.setState(this.makeState('error', { error: '模型文件校验失败，请重试下载' }));
      return false;
    }
    try {
      await fsp.rm(this.targetPath, { force: true });
      await fsp.rename(this.partPath, this.targetPath);
      await fsp.writeFile(this.markerPath, JSON.stringify({ sha256: digest, size: this.expectedBytes, revision: MODEL_REVISION }), 'utf8');
    } catch {
      this.setState(this.makeState('error', { error: '模型文件无法写入本机，请检查磁盘空间' }));
      return false;
    }
    if (this.aborted) return false;
    this.setState(this.makeState('ready', { bytesDownloaded: this.expectedBytes, progress: 1 }));
    return true;
  }

  private async run(): Promise<void> {
    try {
      if (fs.existsSync(this.targetPath)) {
        const size = fs.statSync(this.targetPath).size;
        if (size === this.expectedBytes) {
          await fsp.rename(this.targetPath, this.partPath);
        } else {
          await fsp.rm(this.targetPath, { force: true });
        }
      }
      if (fs.existsSync(this.partPath)) {
        const size = fs.statSync(this.partPath).size;
        if (size === this.expectedBytes) {
          await this.verifyFile();
          return;
        }
        if (size > this.expectedBytes) await fsp.rm(this.partPath, { force: true });
      }
      let consecutiveFailures = 0;
      let urlIndex = 0;
      while (!this.aborted && consecutiveFailures < this.maxConsecutiveFailures) {
        const have = fs.existsSync(this.partPath) ? fs.statSync(this.partPath).size : 0;
        if (have === this.expectedBytes) {
          if (await this.verifyFile()) return;
          if (this.aborted) return;
          consecutiveFailures += 1;
          continue;
        }
        const url = this.urls[urlIndex % this.urls.length];
        const controller = new AbortController();
        this.controller = controller;
        let idleTimer: ReturnType<typeof setTimeout> | null = null;
        const resetIdle = (): void => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => controller.abort(), this.idleTimeoutMs);
        };
        try {
          resetIdle();
          this.setState(this.makeState('downloading', { bytesDownloaded: have, progress: have / this.expectedBytes }), false);
          const res = await fetch(url, {
            headers: { Range: `bytes=${have}-${this.expectedBytes - 1}`, 'accept-encoding': 'identity' },
            signal: controller.signal,
            redirect: 'follow',
          });
          if (res.status === 416 && have === this.expectedBytes) {
            if (idleTimer) clearTimeout(idleTimer);
            continue;
          }
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const append = res.status === 206 && have > 0;
          if (res.status !== 206 && have > 0) {
            // Server ignored the range: start over from byte zero.
            await fsp.rm(this.partPath, { force: true });
          }
          let written = append ? have : 0;
          const handle = await fsp.open(this.partPath, append ? 'a' : 'w');
          try {
            const reader = res.body.getReader();
            for (;;) {
              if (this.aborted || controller.signal.aborted) throw new Error('ABORTED_OR_TIMEOUT');
              const { done, value } = await reader.read();
              if (done) break;
              resetIdle();
              if (written + value.byteLength > this.expectedBytes) throw new Error('MODEL_TOO_LARGE');
              await handle.write(value);
              written += value.byteLength;
              this.setState(this.makeState('downloading', { bytesDownloaded: written, progress: written / this.expectedBytes }), false);
            }
          } finally {
            await handle.close();
          }
          if (written >= this.expectedBytes) {
            this.controller = null;
            if (idleTimer) clearTimeout(idleTimer);
            if (await this.verifyFile()) return;
            if (this.aborted) return;
            consecutiveFailures += 1;
            continue;
          }
          // The stream ended early: resume from the persisted partial file.
          throw new Error('STREAM_INCOMPLETE');
        } catch {
          if (this.aborted) return;
          consecutiveFailures += 1;
          urlIndex += 1;
          await new Promise((resolve) => setTimeout(resolve, 800));
        } finally {
          if (idleTimer) clearTimeout(idleTimer);
          if (this.controller === controller) this.controller = null;
        }
        if (consecutiveFailures >= this.maxConsecutiveFailures) break;
      }
      if (this.aborted) return;
      const bytes = fs.existsSync(this.partPath) ? fs.statSync(this.partPath).size : 0;
      this.setState(this.makeState('error', { bytesDownloaded: bytes, progress: bytes / this.expectedBytes, error: '模型下载失败，请检查网络后重试' }));
    } catch {
      if (!this.aborted) {
        const bytes = fs.existsSync(this.partPath) ? fs.statSync(this.partPath).size : 0;
        this.setState(this.makeState('error', { bytesDownloaded: bytes, progress: bytes / this.expectedBytes, error: '模型下载失败，请检查网络后重试' }));
      }
    } finally {
      this.controller = null;
    }
  }
}

export function modelPathIn(dataDir: string): string {
  return path.join(dataDir, 'models', MODEL_FILE);
}
