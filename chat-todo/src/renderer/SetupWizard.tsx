import { useEffect, useMemo, useState } from 'react';
import type { AppStateDto } from '../shared/types';
import { ModelCard } from './ModelCard';
import { ackMessage, cx, fmtDateTime } from './lib';

const STEPS = ['扫码绑定', '添加到群并开启全量消息', '勾选群'] as const;

export function SetupWizard({ state, onClose, onToast }: {
  state: AppStateDto;
  onClose: () => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}) {
  const qqGroups = useMemo(() => state.conversations.filter((c) => c.platform === 'qq_official'), [state.conversations]);
  const enabledCount = qqGroups.filter((c) => c.enabled).length;
  const [step, setStep] = useState<number>(() => (state.astrbot.qqBound ? (enabledCount > 0 ? 3 : 2) : 1));
  const [busy, setBusy] = useState(false);
  const [toggleBusy, setToggleBusy] = useState<number | null>(null);
  const [finishBusy, setFinishBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const binding = state.qqBinding;

  useEffect(() => {
    if (state.astrbot.qqBound && step === 1) setStep(2);
  }, [state.astrbot.qqBound, step]);

  useEffect(() => {
    if (binding.status !== 'pending') return;
    const interval = window.setInterval(() => { void window.chatTodo.qqPollBinding(); }, Math.max(1500, binding.pollIntervalMs ?? 2500));
    return () => window.clearInterval(interval);
  }, [binding.status, binding.pollIntervalMs]);

  async function startBinding(): Promise<void> {
    setBusy(true);
    try {
      const result = await window.chatTodo.qqStartBinding();
      if (result.status === 'error') onToast(result.message || '暂时无法创建扫码绑定', 'error');
    } catch {
      onToast('暂时无法创建扫码绑定，请稍后重试', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleGroup(id: number, enabled: boolean): Promise<void> {
    setToggleBusy(id);
    try {
      const ack = await window.chatTodo.updateConversation(id, { enabled });
      if (!ack.ok) onToast(ackMessage(ack), 'error');
    } catch {
      onToast('未能保存群聊选择，请重试', 'error');
    } finally {
      setToggleBusy(null);
    }
  }

  async function finish(): Promise<void> {
    setFinishBusy(true);
    try {
      const ack = await window.chatTodo.completeQqSetup();
      if (!ack.ok) {
        onToast(ackMessage(ack), 'error');
        return;
      }
      onToast('已选好群，欢迎使用聊天待办', 'info');
      onClose();
    } catch {
      onToast('设置没有保存成功，请重试', 'error');
    } finally {
      setFinishBusy(false);
    }
  }

  async function dismiss(): Promise<void> {
    setClosing(true);
    try {
      await window.chatTodo.dismissOnboarding();
      onClose();
    } catch {
      onToast('暂时无法关闭向导，请重试', 'error');
    } finally {
      setClosing(false);
    }
  }

  return (
    <div className="overlay setup-overlay" role="dialog" aria-modal="true" aria-labelledby="setup-title">
      <div className="setup-shell">
        <header className="setup-head">
          <div>
            <div className="eyebrow">首次准备 · 仅在本机保存</div>
            <h2 id="setup-title">把群里的约定，收进待办。</h2>
            <p>连接一个 QQ 官方机器人，应用只收消息、不自动回复。</p>
          </div>
          <button className="icon-btn" aria-label="稍后设置并关闭" onClick={() => void dismiss()} disabled={closing}>×</button>
        </header>

        <div className="setup-body">
          <div className="setup-main">
            <ol className="stepper" aria-label="QQ 接入向导，共三步">
              {STEPS.map((label, index) => {
                const number = index + 1;
                const complete = number < step || (number === 1 && state.astrbot.qqBound);
                return (
                  <li key={label} className={cx('step', number === step && 'is-active', complete && 'is-complete')}>
                    <button
                      type="button"
                      className="step__button"
                      disabled={number > step && !state.astrbot.qqBound}
                      onClick={() => { if (number < step || (number === 1 && !state.astrbot.qqBound)) setStep(number); }}
                      aria-current={number === step ? 'step' : undefined}
                    >
                      <span className="step__num">{complete ? '✓' : number}</span>
                      <span className="step__label">{label}</span>
                    </button>
                    {index < STEPS.length - 1 ? <span className="step__line" aria-hidden="true" /> : null}
                  </li>
                );
              })}
            </ol>

            <div className="setup-stage">
              {step === 1 ? (
                <div className="qr-layout">
                  <div className="qr-frame">
                    {binding.status === 'pending' && binding.qrDataUrl ? (
                      <img src={binding.qrDataUrl} alt="QQ 机器人绑定二维码" width={288} height={288} />
                    ) : (
                      <div className="qr-placeholder">
                        <span className="qr-sigil">扫</span>
                        <p>使用 AstrBot 4.30.5 的 QQ 官方扫码绑定流程</p>
                      </div>
                    )}
                  </div>
                  <div className="qr-copy">
                    <h3>{binding.status === 'pending' ? '用手机 QQ 扫码' : '先获取绑定二维码'}</h3>
                    <p>{binding.status === 'pending' ? (binding.message || '请在手机 QQ 中确认创建机器人。二维码过期后重新获取即可。') : '点击下方按钮获取二维码，再使用手机 QQ 扫码并按提示确认绑定。不需要填写 AppSecret。'}</p>
                    {binding.status === 'pending' ? <p className="fine-print">二维码有效期内请保持应用运行；绑定完成后会自动进入下一步。</p> : null}
                    {binding.status === 'error' || binding.status === 'expired' ? <p className="inline-error" role="alert">{binding.message || '二维码需要重新获取'}</p> : null}
                    {state.astrbot.status !== 'running' && !state.astrbot.qqBound ? (
                      <p className="inline-info">{state.astrbot.status === 'starting' ? 'QQ 接入服务正在启动…' : state.astrbot.error || 'QQ 接入服务尚未就绪，获取二维码时会自动尝试启动。'}</p>
                    ) : null}
                    <button className="btn btn--primary" disabled={busy || binding.status === 'pending'} onClick={() => void startBinding()}>
                      {busy ? '正在获取…' : binding.status === 'pending' ? '等待扫码确认' : binding.status === 'expired' || binding.status === 'error' ? '重新获取二维码' : '获取绑定二维码'}
                    </button>
                  </div>
                </div>
              ) : null}

              {step === 2 ? (
                <div className="setup-instruction">
                  <span className="big-number">02</span>
                  <h3>把机器人添加到群，并开启全量消息。</h3>
                  <p>在 QQ 中把刚绑定的机器人添加到目标群，然后为该群开启<strong>全量消息</strong>。只收 @ 消息不足以生成完整待办。</p>
                  <div className="instruction-note">
                    <span className="dot" />
                    <span>开启后，在群里发一条<strong>不 @ 机器人</strong>的普通消息，本机才能验证全量消息并发现这个群。</span>
                  </div>
                  <div className="setup-actions">
                    {!state.astrbot.qqBound ? <button className="btn btn--ghost" onClick={() => setStep(1)}>返回扫码</button> : <span />}
                    <button className="btn btn--primary" onClick={() => setStep(3)}>我已完成，去勾选群</button>
                  </div>
                </div>
              ) : null}

              {step === 3 ? (
                <div className="setup-groups">
                  <div className="section-heading">
                    <div>
                      <h3>勾选要生成待办的群</h3>
                      <p>只保存已勾选群的正文；未勾选的群仅保留会话标识和可用显示名，不保存正文。</p>
                    </div>
                    <button className="btn btn--ghost btn--small" onClick={() => void window.chatTodo.qqPollBinding()}>刷新群列表</button>
                  </div>
                  {!state.astrbot.qqBound ? <p className="inline-info">还没有绑定 QQ 机器人，请返回第一步完成扫码绑定。</p> : null}
                  {qqGroups.length === 0 ? (
                    <div className="empty-inline">
                      <strong>还没有发现群</strong>
                      <span>请确认机器人已在群里、全量消息已开启，并在群里发一条不 @ 机器人的普通消息。群出现后会自动列在这里。</span>
                    </div>
                  ) : (
                    <div className="group-checklist">
                      {qqGroups.map((group) => (
                        <label key={group.id} className={cx('group-check', group.enabled && 'is-checked')}>
                          <input type="checkbox" checked={group.enabled} disabled={toggleBusy === group.id} onChange={(e) => void toggleGroup(group.id, e.target.checked)} />
                          <span className="group-check__mark" aria-hidden="true" />
                          <span className="group-check__body">
                            <strong>{group.effectiveName}</strong>
                            <small>{group.displayName ? `群名来自 QQ · ID ${group.conversationId}` : `缺少群名 · ID ${group.conversationId}`}</small>
                          </span>
                          <span className={cx('verify-chip', group.fullMessageVerified ? 'verify-chip--ok' : 'verify-chip--wait')}>
                            {group.fullMessageVerified ? '全量消息已验证' : group.lastMessageAt ? '待验证全量消息' : '等待群消息'}
                          </span>
                          {group.lastMessageAt ? <span className="group-check__time">{fmtDateTime(group.lastMessageAt)}</span> : null}
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="setup-actions">
                    <button className="btn btn--ghost" onClick={() => setStep(2)}>返回上一步</button>
                    <button className="btn btn--primary" disabled={finishBusy || enabledCount === 0} onClick={() => void finish()}>
                      {finishBusy ? '正在保存…' : enabledCount > 0 ? `完成设置（已选 ${enabledCount} 个群）` : '请先勾选至少一个群'}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <aside className="setup-aside">
            <ModelCard model={state.model} onToast={onToast} />
            <div className="setup-aside__note">
              <span className="seal">本地</span>
              <p>模型未下载完成时仍可继续收消息，汇总状态会显示<strong>「等待模型」</strong>，下载完成后再自动处理。</p>
            </div>
            <div className="wecom-mini">
              <span className="eyebrow">另外两种聊天</span>
              <p><strong>企业微信：</strong>需企业管理员开通会话内容存档。</p>
              <p><strong>普通个人微信群：</strong>暂不可用。</p>
            </div>
          </aside>
        </div>

        <footer className="setup-foot">
          <span>不需要额外开发环境。所有设置、模型与汇总结果都保存在这台电脑上。</span>
          <button className="text-btn" disabled={closing} onClick={() => void dismiss()}>稍后设置，先进入首页 →</button>
        </footer>
      </div>
    </div>
  );
}
