import { useEffect } from 'react';
import type { TodoDto } from '../shared/types';
import { fmtFullDateTime, platformLabel } from './lib';

export function TodoDrawer({ detail, loading, onClose }: { detail: TodoDto | null; loading: boolean; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="drawer-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="todo-detail-title">
        <header className="drawer__head">
          <div>
            <div className="eyebrow">待办原文</div>
            <span className="drawer__sub">证据逐条取自本机数据库</span>
          </div>
          <button className="icon-btn" aria-label="关闭待办详情" onClick={onClose}>×</button>
        </header>
        {loading && !detail ? (
          <div className="drawer__empty">正在翻找原话…</div>
        ) : detail ? (
          <div className="drawer__body">
            <span className={`todo-status todo-status--${detail.status}`}>{detail.status === 'open' ? '待办' : '待确认'}</span>
            <h2 id="todo-detail-title">{detail.title}</h2>
            <dl className="detail-grid">
              <div><dt>负责人</dt><dd>{detail.owner ?? <span className="muted">未明确</span>}</dd></div>
              <div><dt>截止时间</dt><dd>{detail.dueAt ? fmtFullDateTime(detail.dueAt) : <span className="muted">未明确</span>}</dd></div>
              <div><dt>来源群聊</dt><dd>{detail.conversationLabel}</dd></div>
              <div><dt>接入方式</dt><dd>{platformLabel(detail.platform)}</dd></div>
            </dl>
            {detail.status === 'needs_confirmation' ? (
              <p className="confirmation-note">负责人或时间还不明确。请对照下面的原话核对后再行动。</p>
            ) : null}
            <div className="evidence-title">
              <h3>支持它的原话</h3>
              <span>{detail.evidence.length} 条引用</span>
            </div>
            <div className="evidence-list">
              {detail.evidence.map((item, index) => (
                <blockquote key={`${item.messageId}-${index}`} className="evidence-card">
                  <div className="evidence-card__meta">
                    <strong>{item.senderName || '未知发送者'}</strong>
                    <time>{fmtFullDateTime(item.sentAt)}</time>
                  </div>
                  <p>{item.text}</p>
                  <footer>
                    <span>入库序号 #{item.seq}</span>
                    <code title={item.messageId}>ID {item.messageId.length > 28 ? `${item.messageId.slice(0, 28)}…` : item.messageId}</code>
                  </footer>
                </blockquote>
              ))}
            </div>
            <p className="drawer-footnote">仅在本机查看。应用不会把报告、待办或原话上传到云端。</p>
          </div>
        ) : (
          <div className="drawer__empty">这条待办不存在或已被清理。</div>
        )}
      </aside>
    </div>
  );
}
