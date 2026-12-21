import { useEffect, useMemo, useState } from 'react';
import type { AppStateDto, BriefTodo, ConversationDto, TaskDto } from '../shared/types';
import { ackMessage, cx, fmtDateTime, fmtFullDateTime, fmtRelative, fmtTime, platformLabel, triggerLabel } from './lib';

function receiveSummary(state: AppStateDto): { label: string; tone: string; detail: string } {
  if (state.paused) return { label: '已暂停', tone: 'amber', detail: '从系统托盘继续接收后，新的消息会再次进入待办。' };
  if (state.astrbot.status === 'error') return { label: 'QQ 接入异常', tone: 'red', detail: state.astrbot.error || '可在设置中重启 QQ 服务。' };
  if (state.astrbot.qqBound) return { label: 'QQ 正在接收', tone: 'green', detail: `${state.astrbot.accountId ?? '官方机器人'} · 仅接收已勾选群的消息` };
  if (state.astrbot.status === 'starting') return { label: '接入服务启动中', tone: 'gray', detail: '稍等片刻，再扫码绑定 QQ 官方机器人。' };
  return { label: 'QQ 尚未绑定', tone: 'gray', detail: '连接 QQ 官方机器人并勾选群后，消息才会进入待办。' };
}

function SourceCard({ conv, now, onRename, onToast, onOpenSettings }: {
  conv: ConversationDto;
  now: number;
  onRename: (id: number, name: string) => Promise<boolean>;
  onToast: (text: string, kind?: 'info' | 'error') => void;
  onOpenSettings: (id: number) => void;
}) {
  const missingName = !conv.displayName && !conv.localName;
  const [editing, setEditing] = useState(missingName);
  const [name, setName] = useState(conv.localName || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => { setName(conv.localName || ''); }, [conv.localName]);
  useEffect(() => { if (missingName) setEditing(true); }, [missingName]);

  async function save(): Promise<void> {
    if (!name.trim()) {
      onToast('本地名称不能为空', 'error');
      return;
    }
    setSaving(true);
    const ok = await onRename(conv.id, name.trim());
    setSaving(false);
    if (ok) setEditing(false);
  }

  const latestGap = conv.coverageGaps[0];
  const verify = conv.fullMessageVerified ? { label: '已收到全量消息', tone: 'ok' } : conv.lastMessageAt ? { label: '待验证全量消息', tone: 'wait' } : { label: '等待群消息', tone: 'idle' };

  return (
    <article className={cx('source-card', !conv.enabled && 'is-disabled')}>
      <div className="source-card__top">
        <span className={cx('platform-pill', `platform-pill--${conv.platform === 'qq_official' ? 'qq' : 'wecom'}`)}>{conv.platform === 'qq_official' ? 'QQ 官方群' : '企微存档'}</span>
        <span className={cx('enable-dot', conv.enabled ? 'is-on' : 'is-off')}>{conv.enabled ? '已启用' : '未启用'}</span>
      </div>
      {editing ? (
        <div className="source-rename">
          <label className="sr-only" htmlFor={`rename-${conv.id}`}>本地群名称</label>
          <input
            id={`rename-${conv.id}`}
            autoFocus={missingName}
            value={name}
            maxLength={80}
            placeholder={missingName ? '未命名群 · 在这里填写本地名称' : '输入本地名称'}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
            onBlur={() => {
              const trimmed = name.trim();
              if (trimmed && trimmed !== (conv.localName || '')) void save();
              else if (trimmed) setEditing(false);
              else if (!missingName) { setName(conv.localName || ''); setEditing(false); }
            }}
          />
          <button className="btn btn--small btn--primary" disabled={saving || !name.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => void save()}>{saving ? '保存中' : '保存'}</button>
        </div>
      ) : (
        <div className="source-card__name">
          <h3>{conv.effectiveName}</h3>
          <button className="text-btn text-btn--small" onClick={() => { setName(conv.localName || ''); setEditing(true); }}>编辑本地名称</button>
        </div>
      )}
      {missingName ? <p className="source-hint">QQ 没有提供群名，填入一个仅保存在本机的名称即可。</p> : null}
      <p className="source-id" title={conv.conversationId}>会话 ID · {conv.conversationId.length > 24 ? `${conv.conversationId.slice(0, 24)}…` : conv.conversationId}</p>

      <div className="source-stats">
        <div><span>未汇总文本</span><strong>{conv.pendingCount}<small> 条</small></strong></div>
        <div><span>最近消息</span><strong className="is-time">{conv.lastMessageAt ? fmtRelative(new Date(conv.lastMessageAt).getTime(), now) : '—'}</strong></div>
      </div>
      <div className="source-meta-row">
        <span className={cx('verify-chip', `verify-chip--${verify.tone}`)}>{verify.label}</span>
        {conv.activeTask ? <span className={cx('task-chip', `task-chip--${conv.activeTask.status}`)}>{conv.activeTask.displayStatus}</span> : null}
      </div>
      {conv.enabled ? (
        <p className="source-schedule">下次汇总 <strong>{fmtTime(conv.nextDueAt)}</strong>{conv.thresholdEnabled ? ` · 满 ${conv.thresholdCount} 条提前` : ''}</p>
      ) : null}
      {latestGap ? (
        <div className="gap-note">
          <strong>覆盖缺口</strong>
          <span>{fmtDateTime(latestGap.from)} – {fmtDateTime(latestGap.to)}</span>
          <p>{latestGap.reason}</p>
          {latestGap.includedInReportId ? <small>已计入汇总报告 #{latestGap.includedInReportId}</small> : null}
        </div>
      ) : null}
      <button className="source-settings-link" onClick={() => onOpenSettings(conv.id)}>该群的汇总设置 <span>→</span></button>
    </article>
  );
}

export function HomeView({ state, onOpenTodo, onOpenSetup, onOpenSettings, onToast, onRetryTask }: {
  state: AppStateDto;
  onOpenTodo: (id: number) => void;
  onOpenSetup: () => void;
  onOpenSettings: (id: number) => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
  onRetryTask: (task: TaskDto) => Promise<void>;
}) {
  const [filter, setFilter] = useState<'all' | 'open' | 'needs_confirmation'>('all');
  const receive = receiveSummary(state);
  const modelPercent = Math.round(Math.max(0, Math.min(1, state.model.progress)) * 100);
  const modelAvailable = state.model.status === 'ready' && !state.paused;
  const openTasks = state.tasks.filter((t) => t.status !== 'succeeded');
  const failedCount = openTasks.filter((t) => t.status === 'failed').length;
  const waitingModel = state.tasks.some((t) => t.displayStatus === '等待模型');
  const queueTitle = failedCount > 0 ? `${failedCount} 个批次待重试` : waitingModel ? '等待模型' : openTasks.length > 0 ? `${openTasks.length} 个批次进行中` : '汇总队列空闲';
  const queueDetail = failedCount > 0 ? '原批次边界和未推进的游标均已保留。' : waitingModel ? '消息继续入库；模型就绪后自动汇总。' : '没有新增消息时不会调用模型。';
  const queueTone = failedCount > 0 ? 'red' : waitingModel ? 'amber' : openTasks.length > 0 ? 'green' : 'gray';
  const modelTone = state.model.status === 'ready' ? 'green' : state.model.status === 'error' ? 'red' : state.model.status === 'downloading' || state.model.status === 'verifying' ? 'amber' : 'gray';
  const modelLabel = state.model.status === 'ready' ? (modelAvailable ? '模型就绪' : '模型准备中') : state.model.status === 'downloading' ? `下载中 ${modelPercent}%` : state.model.status === 'verifying' ? '正在校验' : state.model.status === 'error' ? '模型下载失败' : '等待首次下载';
  const todos = useMemo(() => state.todos.filter((t) => filter === 'all' || t.status === filter), [state.todos, filter]);
  const confirmedCount = state.todos.filter((t) => t.status === 'open').length;
  const needsCount = state.todos.length - confirmedCount;

  return (
    <div className="view home-view">
      {state.paused ? (
        <div className="pause-banner" role="status"><span className="pause-mark">Ⅱ</span><div><strong>已暂停接收与调度</strong><span>窗口仍保留。请从系统托盘选择「继续接收」；暂停期间的可能遗漏会标记为覆盖缺口。</span></div></div>
      ) : null}

      <section className="status-ribbon" aria-label="运行状态">
        <div className="status-tile">
          <div className="status-tile__head"><span className="eyebrow">接收状态</span><span className={cx('status-dot', `status-dot--${receive.tone}`)} /></div>
          <strong>{receive.label}</strong>
          <p>{receive.detail}</p>
        </div>
        <div className="status-tile">
          <div className="status-tile__head"><span className="eyebrow">本地模型</span><span className={cx('status-dot', `status-dot--${modelTone}`)} /></div>
          <strong>{modelLabel}</strong>
          {state.model.status === 'downloading' ? <div className="mini-progress"><span style={{ width: `${Math.max(2, modelPercent)}%` }} /></div> : null}
          <p>{state.model.status === 'ready' ? '关闭思考模式 · 仅在本机运行' : state.model.status === 'error' ? state.model.error : 'Qwen3-4B · Q4_K_M · 约 2.33 GB'}</p>
        </div>
        <div className="status-tile">
          <div className="status-tile__head"><span className="eyebrow">汇总队列</span><span className={cx('status-dot', `status-dot--${queueTone}`)} /></div>
          <strong>{queueTitle}</strong>
          <p>{queueDetail}</p>
        </div>
      </section>

      {openTasks.length > 0 ? (
        <section className="task-section" aria-label="未完成批次">
          <div className="section-kicker">未完成批次</div>
          <div className="task-list">
            {openTasks.slice(0, 4).map((task) => (
              <div key={task.id} className={cx('task-row', `task-row--${task.status}`)}>
                <div className="task-row__main">
                  <span className={cx('task-bullet', `task-bullet--${task.status}`)} />
                  <div>
                    <strong>{task.displayStatus}</strong>
                    <span>{task.conversationLabel} · 第 {task.startSeq + 1}–{task.endSeq} 条 · {triggerLabel(task.triggerKind)}触发{task.attemptCount > 0 ? ` · 已尝试 ${task.attemptCount} 次` : ''}</span>
                    {task.errorMessage ? <p>{task.errorMessage}</p> : null}
                    {task.status === 'retry_wait' && task.nextAttemptAt ? <p>将于 {fmtTime(task.nextAttemptAt)} 自动重试，批次边界保持不变。</p> : null}
                  </div>
                </div>
                {task.status === 'failed' ? <button className="btn btn--small btn--danger" onClick={() => void onRetryTask(task)}>重试</button> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="home-grid">
        <section className="panel todos-panel">
          <header className="panel-head">
            <div>
              <div className="eyebrow">待办</div>
              <h2>需要跟进的事</h2>
            </div>
            <div className="todo-filters" role="tablist" aria-label="待办筛选">
              <button role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>全部 <span>{state.todos.length}</span></button>
              <button role="tab" aria-selected={filter === 'open'} className={filter === 'open' ? 'is-active' : ''} onClick={() => setFilter('open')}>待办 <span>{confirmedCount}</span></button>
              <button role="tab" aria-selected={filter === 'needs_confirmation'} className={filter === 'needs_confirmation' ? 'is-active' : ''} onClick={() => setFilter('needs_confirmation')}>待确认 <span>{needsCount}</span></button>
            </div>
          </header>

          {state.todos.length === 0 ? (
            <div className="empty-state empty-state--todos">
              <span className="empty-glyph">待</span>
              <h3>桌面还空着。</h3>
              <p>{state.astrbot.qqBound ? '等下一次汇总生成结果；也可以到设置里对某个群点击「立即汇总」。' : '先连接一个 QQ 官方机器人并勾选群，群里的明确事项会出现在这里。'}</p>
              {!state.astrbot.qqBound ? <button className="btn btn--primary" onClick={onOpenSetup}>连接 QQ 群</button> : null}
            </div>
          ) : todos.length === 0 ? (
            <div className="empty-state empty-state--small"><p>这个筛选下暂时没有待办。</p><button className="text-btn" onClick={() => setFilter('all')}>查看全部</button></div>
          ) : (
            <div className="todo-list">
              {todos.map((todo: BriefTodo, index) => (
                <button key={todo.id} className={cx('todo-card', todo.status === 'needs_confirmation' && 'is-confirm')} onClick={() => onOpenTodo(todo.id)}>
                  <span className="todo-card__index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="todo-card__body">
                    <span className="todo-card__top">
                      <span className={`todo-status todo-status--${todo.status}`}>{todo.status === 'open' ? '待办' : '待确认'}</span>
                      <span className="todo-card__source">{platformLabel(todo.platform)} · {todo.conversationLabel}</span>
                    </span>
                    <strong className="todo-card__title">{todo.title}</strong>
                    <span className="todo-card__meta">
                      <span className={!todo.owner ? 'is-unknown' : ''}>负责人 · {todo.owner ?? '未明确'}</span>
                      <span className={!todo.dueAt ? 'is-unknown' : ''}>截止 · {todo.dueAt ? fmtDateTime(todo.dueAt) : '未明确'}</span>
                      <span>{todo.evidenceCount} 条原话</span>
                    </span>
                  </span>
                  <span className="todo-card__arrow" aria-hidden="true">↗</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel sources-panel">
          <header className="panel-head">
            <div>
              <div className="eyebrow">群聊来源</div>
              <h2>正在听的群</h2>
            </div>
            <span className="source-total">{state.conversations.length} 个来源</span>
          </header>
          {state.conversations.length === 0 ? (
            <div className="empty-state empty-state--sources">
              <div className="empty-sources-art" aria-hidden="true"><span>Q</span><span>Q</span></div>
              <h3>还没有群聊来源。</h3>
              <p>绑定 QQ 官方机器人并选择群。企业微信仅支持管理员开通的会话内容存档；普通个人微信群暂不可用。</p>
              <button className="btn btn--primary" onClick={onOpenSetup}>连接 QQ 群</button>
            </div>
          ) : (
            <div className="source-list">
              {state.conversations.map((conv) => (
                <SourceCard key={conv.id} conv={conv} now={state.now} onRename={async (id, name) => {
                  const ack = await window.chatTodo.renameConversation(id, name);
                  if (!ack.ok) { onToast(ackMessage(ack), 'error'); return false; }
                  onToast('本地名称已保存', 'info');
                  return true;
                }} onToast={onToast} onOpenSettings={onOpenSettings} />
              ))}
            </div>
          )}
          <div className="wechat-boundary-note">
            <span className="boundary-mark">微</span>
            <p><strong>普通个人微信群：暂不可用。</strong>本应用不使用 ClawBot 私聊、模拟数据或前台窗口采集来冒充自动同步。</p>
          </div>
        </section>
      </div>
    </div>
  );
}
