import type { AppStateDto, TaskDto } from '../shared/types';
import { cx, fmtDateTime, fmtFullDateTime, platformLabel, triggerLabel } from './lib';

export function ReportsView({ state, onOpenTodo, onRetryTask }: {
  state: AppStateDto;
  onOpenTodo: (id: number) => void;
  onRetryTask: (task: TaskDto) => Promise<void>;
}) {
  const activeTasks = state.tasks.filter((t) => t.status !== 'succeeded');
  return (
    <div className="view reports-view">
      {activeTasks.length > 0 ? (
        <section className="panel report-tasks-panel">
          <header className="panel-head">
            <div><div className="eyebrow">汇总任务</div><h2>未完成的批次</h2></div>
            <span className="source-total">{activeTasks.length} 个</span>
          </header>
          <div className="report-task-list">
            {activeTasks.map((task) => (
              <div key={task.id} className={cx('report-task', `report-task--${task.status}`)}>
                <div className="report-task__main">
                  <div className="report-task__title">
                    <strong>{task.displayStatus}</strong>
                    <span className={cx('task-chip', `task-chip--${task.status}`)}>批次 #{task.startSeq + 1}–#{task.endSeq}</span>
                  </div>
                  <p>{task.conversationLabel} · {triggerLabel(task.triggerKind)}触发 · 已尝试 {task.attemptCount} 次</p>
                  {task.errorMessage ? <p className="inline-error">{task.errorMessage}</p> : null}
                  {task.status === 'retry_wait' && task.nextAttemptAt ? <p className="fine-print">下一次自动重试：{fmtFullDateTime(task.nextAttemptAt)}（原边界保持不变）</p> : null}
                  {task.status === 'queued' && task.displayStatus === '等待模型' ? <p className="fine-print">消息已安全入库。模型下载或启动完成后会自动汇总。</p> : null}
                  {task.status === 'failed' ? <p className="fine-print">自动重试 3 次后仍失败。游标没有推进；点击重试会继续使用同一批次边界。</p> : null}
                </div>
                <div className="report-task__side">
                  {task.status === 'failed' ? <button className="btn btn--small btn--danger" onClick={() => void onRetryTask(task)}>重试</button> : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="reports-section">
        <header className="section-heading">
          <div>
            <div className="eyebrow">汇总报告</div>
            <h2>已完成的批次</h2>
            <p>每一次汇总都记录固定的起止序号、分块数量与覆盖缺口。报告和原话都只保存在本机。</p>
          </div>
          <span className="source-total">{state.recentReports.length} 份最近报告</span>
        </header>
        {state.recentReports.length === 0 ? (
          <div className="empty-state report-empty">
            <span className="empty-glyph">报</span>
            <h3>还没有汇总报告。</h3>
            <p>到达设定时间、满指定条数，或在设置里点击「立即汇总」后，会在这里留下报告。</p>
          </div>
        ) : (
          <div className="report-list">
            {state.recentReports.map((report) => (
              <article key={report.id} className="report-card">
                <header className="report-card__head">
                  <div>
                    <span className={cx('platform-pill', `platform-pill--${report.platform === 'qq_official' ? 'qq' : 'wecom'}`)}>{platformLabel(report.platform)}</span>
                    <h3>{report.conversationLabel}</h3>
                  </div>
                  <div className="report-stamp">
                    <span>REPORT</span>
                    <strong>#{report.id}</strong>
                  </div>
                </header>
                <div className="report-facts">
                  <div><span>生成时间</span><strong>{fmtDateTime(report.generatedAt)}</strong></div>
                  <div><span>固定批次</span><strong>第 {report.startSeq + 1}–{report.endSeq} 条</strong></div>
                  <div><span>提取待办</span><strong>{report.itemCount} 项</strong></div>
                  <div><span>上下文分块</span><strong>{report.chunkCount || 1} 块</strong></div>
                </div>
                {report.coverageGaps.length > 0 ? (
                  <div className="gap-note gap-note--report">
                    <strong>覆盖缺口</strong>
                    {report.coverageGaps.map((gap, i) => (
                      <p key={i}>{fmtDateTime(gap.from)} – {fmtDateTime(gap.to)} · {gap.reason}</p>
                    ))}
                  </div>
                ) : null}
                {report.items.length > 0 ? (
                  <div className="report-items">
                    {report.items.map((item) => (
                      <button key={item.id} className="report-item" onClick={() => onOpenTodo(item.id)}>
                        <span className={`todo-status todo-status--${item.status}`}>{item.status === 'open' ? '待办' : '待确认'}</span>
                        <span className="report-item__title">{item.title}</span>
                        <span className="report-item__meta">{item.owner ?? '负责人未明确'} · {item.dueAt ? fmtDateTime(item.dueAt) : '时间未明确'} · {item.evidence.length} 条原话 ↗</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="report-no-items">这一批消息里没有提取出明确待办。</p>
                )}
                <footer className="report-card__foot">
                  <span>{report.modelId}</span>
                  <span>游标已推进至 #{report.endSeq}</span>
                </footer>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
