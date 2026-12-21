import { useState } from 'react';
import type { ModelState } from '../shared/types';
import { cx, fmtBytes } from './lib';

export function ModelCard({ model, onToast, compact = false }: { model: ModelState; onToast: (text: string, kind?: 'info' | 'error') => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const percent = Math.max(0, Math.min(100, Math.round(model.progress * 100)));
  const pct = model.bytesDownloaded > 0 && model.progress < 1 ? Math.max(1, Math.min(99, percent)) : percent;

  async function handleDownload(retry: boolean): Promise<void> {
    setBusy(true);
    try {
      const ack = retry ? await window.chatTodo.retryModel() : await window.chatTodo.downloadModel();
      if (!ack.ok) onToast('模型下载未能启动，请稍后重试', 'error');
    } catch {
      onToast('模型下载未能启动，请稍后重试', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={cx('model-card', compact && 'model-card--compact')}>
      <div className="model-card__head">
        <div>
          <div className="eyebrow">本机摘要模型</div>
          <h3>Qwen3-4B <span className="model-q">Q4_K_M</span></h3>
        </div>
        <span className={`model-badge model-badge--${model.status}`}>
          {model.status === 'ready' ? '已就绪' : model.status === 'downloading' ? '下载中' : model.status === 'verifying' ? '校验中' : model.status === 'error' ? '需要重试' : '未下载'}
        </span>
      </div>
      {!compact && (
        <p className="model-card__desc">首次由应用从固定版本下载，文件约 <strong>2.33 GB</strong>。只在本机运行，不把聊天内容发送给云端模型；思考模式关闭。</p>
      )}
      {model.status === 'downloading' || model.status === 'verifying' || (model.bytesDownloaded > 0 && model.status !== 'ready') ? (
        <div className="progress-block" aria-live="polite">
          <div className="progress-bar"><span style={{ width: `${pct}%` }} /></div>
          <div className="progress-meta">
            <span>{model.status === 'verifying' ? '正在校验 SHA-256…' : `已下载 ${fmtBytes(model.bytesDownloaded)} / ${fmtBytes(model.totalBytes)}`}</span>
            <strong>{model.status === 'verifying' ? '校验' : `${pct}%`}</strong>
          </div>
        </div>
      ) : null}
      {model.status === 'error' && model.error ? <p className="inline-error" role="alert">{model.error}</p> : null}
      <div className="model-card__foot">
        <span className="fine-print">{model.modelName} · llama.cpp b13548</span>
        {model.status !== 'ready' && model.status !== 'downloading' && model.status !== 'verifying' ? (
          <button className="btn btn--small btn--primary" disabled={busy} onClick={() => void handleDownload(model.status === 'error')}>
            {model.status === 'error' ? '重试下载' : '下载模型'}
          </button>
        ) : null}
        {model.status === 'ready' ? <span className="ready-mark">可离线完成汇总</span> : null}
      </div>
    </section>
  );
}
