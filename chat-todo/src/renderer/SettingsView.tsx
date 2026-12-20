import { useEffect, useRef, useState } from 'react';
import type { AppStateDto, ConversationDto, IntervalUnit, ScheduleMode } from '../shared/types';
import { ModelCard } from './ModelCard';
import { ackMessage, cx, fmtDateTime, platformLabel } from './lib';

function GroupSettingsCard({ conv, focus, onToast }: {
  conv: ConversationDto;
  focus: boolean;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<ScheduleMode>(conv.scheduleMode);
  const [time, setTime] = useState(conv.dailyTime);
  const [intervalValue, setIntervalValue] = useState(String(conv.intervalValue));
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>(conv.intervalUnit);
  const [thresholdEnabled, setThresholdEnabled] = useState(conv.thresholdEnabled);
  const [thresholdValue, setThresholdValue] = useState(String(conv.thresholdCount));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    setMode(conv.scheduleMode); setTime(conv.dailyTime); setIntervalValue(String(conv.intervalValue));
    setIntervalUnit(conv.intervalUnit); setThresholdEnabled(conv.thresholdEnabled); setThresholdValue(String(conv.thresholdCount));
  }, [conv.scheduleMode, conv.dailyTime, conv.intervalValue, conv.intervalUnit, conv.thresholdEnabled, conv.thresholdCount]);

  useEffect(() => {
    if (focus) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus]);

  async function apply(patch: Parameters<typeof window.chatTodo.updateConversation>[1], successNote = ''): Promise<boolean> {
    const ack = await window.chatTodo.updateConversation(conv.id, patch);
    if (!ack.ok) { onToast(ackMessage(ack), 'error'); return false; }
    if (successNote) { setNote(successNote); window.setTimeout(() => setNote(''), 3200); }
    return true;
  }

  async function commitInterval(): Promise<void> {
    const parsed = Number(intervalValue);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10080) {
      setIntervalValue(String(conv.intervalValue));
      onToast('间隔需为 1–10080 的整数', 'error');
      return;
    }
    if (parsed !== conv.intervalValue) await apply({ intervalValue: parsed });
  }

  async function commitThreshold(): Promise<void> {
    const parsed = Number(thresholdValue);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
      setThresholdValue(String(conv.thresholdCount));
      onToast('提前汇总条数需为 1–10000 的整数', 'error');
      return;
    }
    if (parsed !== conv.thresholdCount) await apply({ thresholdCount: parsed });
  }

  async function summarize(): Promise<void> {
    setBusy(true);
    try {
      const ack = await window.chatTodo.summarizeNow(conv.id);
      if (!ack.ok) {
        if (ack.code === 'NOTHING_NEW') { setNote(ack.message || '没有新增消息，已跳过模型'); onToast(ack.message || '没有新增消息，已跳过模型', 'info'); }
        else onToast(ackMessage(ack), 'error');
      } else {
        setNote('已加入汇总队列');
        onToast('已提交立即汇总，同群未完成批次会共用', 'info');
      }
    } catch {
      onToast('立即汇总没有提交成功，请重试', 'error');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNote(''), 3200);
    }
  }

  return (
    <article ref={ref} className={cx('group-settings', !conv.enabled && 'is-off', focus && 'is-focus')} data-group-id={conv.id}>
      <header className="group-settings__head">
        <div>
          <span className={cx('platform-pill', `platform-pill--${conv.platform === 'qq_official' ? 'qq' : 'wecom'}`)}>{conv.platform === 'qq_official' ? 'QQ 官方群' : '企业微信存档'}</span>
          <h3>{conv.effectiveName}</h3>
          <p>{platformLabel(conv.platform)} · 已成功汇总到第 {conv.lastSummarizedSeq} 条 · 未汇总 {conv.pendingCount} 条</p>
        </div>
        <label className="switch-label">
          <span>{conv.enabled ? '已启用' : '未启用'}</span>
          <span className={cx('switch', conv.enabled && 'is-on')}>
            <input type="checkbox" role="switch" aria-label={`启用 ${conv.effectiveName}`} checked={conv.enabled} onChange={(e) => void apply({ enabled: e.target.checked }, e.target.checked ? '已启用' : '已停用')} />
            <span className="switch__track"><span className="switch__thumb" /></span>
          </span>
        </label>
      </header>

      <div className="group-settings__grid">
        <div className="field field--wide">
          <label htmlFor={`mode-${conv.id}`}>汇总周期</label>
          <div className="field-row">
            <select id={`mode-${conv.id}`} value={mode} onChange={(e) => {
              const next = e.target.value as ScheduleMode; setMode(next); void apply({ scheduleMode: next });
            }}>
              <option value="daily">每天 · 本地时间</option>
              <option value="interval">每隔一段时间</option>
            </select>
            {mode === 'daily' ? (
              <input aria-label="每日汇总时间" type="time" value={time} onChange={(e) => setTime(e.target.value)} onBlur={() => { if (/^\d{2}:\d{2}$/.test(time) && time !== conv.dailyTime) void apply({ dailyTime: time }); }} />
            ) : (
              <>
                <input className="input-number" aria-label="汇总间隔数值" type="number" min={1} max={10080} step={1} value={intervalValue} onChange={(e) => setIntervalValue(e.target.value)} onBlur={() => void commitInterval()} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                <select aria-label="汇总间隔单位" value={intervalUnit} onChange={(e) => { const next = e.target.value as IntervalUnit; setIntervalUnit(next); void apply({ intervalUnit: next }); }}>
                  <option value="minutes">分钟</option>
                  <option value="hours">小时</option>
                </select>
              </>
            )}
          </div>
          <small>{mode === 'daily' ? '按这台电脑的本地时区，每天在所选时间汇总。' : '按这台电脑的本地时间每隔指定时间汇总。'}</small>
        </div>

        <div className="field field--wide">
          <label htmlFor={`thresholdOn-${conv.id}`}>提前触发条数</label>
          <div className="field-row">
            <label className="inline-check">
              <input id={`thresholdOn-${conv.id}`} type="checkbox" checked={thresholdEnabled} onChange={(e) => { const next = e.target.checked; setThresholdEnabled(next); void apply({ thresholdEnabled: next }); }} />
              <span>满</span>
            </label>
            <input className="input-number" aria-label="满多少条提前汇总" type="number" min={1} max={10000} step={1} disabled={!thresholdEnabled} value={thresholdValue} onChange={(e) => setThresholdValue(e.target.value)} onBlur={() => void commitThreshold()} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            <span className="field-suffix">条时提前汇总</span>
          </div>
          <small>只统计去重后、已入库且尚未成功汇总的文本。建议值 50。</small>
        </div>
      </div>

      <footer className="group-settings__foot">
        <span className={cx('field-note', note && 'is-visible')}>{note}</span>
        <button className="btn btn--primary btn--small" disabled={busy || !conv.enabled} onClick={() => void summarize()}>{busy ? '正在提交…' : '立即汇总'}</button>
      </footer>
    </article>
  );
}

export function SettingsView({ state, focusGroupId, onOpenSetup, onToast }: {
  state: AppStateDto;
  focusGroupId: number | null;
  onOpenSetup: () => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}) {
  const [restarting, setRestarting] = useState(false);

  async function restart(): Promise<void> {
    setRestarting(true);
    try {
      const ack = await window.chatTodo.restartAstrbot();
      if (!ack.ok) onToast(ackMessage(ack), 'error'); else onToast('QQ 接入服务已重启', 'info');
    } catch {
      onToast('QQ 接入服务重启失败，请稍后再试', 'error');
    } finally {
      setRestarting(false);
    }
  }

  return (
    <div className="view settings-view">
      <section className="settings-global">
        <div className="global-card qq-global">
          <div className="eyebrow">运行与接入</div>
          <div className="global-card__head">
            <div>
              <h2>QQ 官方群聊</h2>
              <p>{state.astrbot.qqBound ? `已绑定 · ${state.astrbot.accountId ?? '官方机器人'}` : state.astrbot.error || (state.astrbot.status === 'starting' ? '接入服务正在启动…' : '尚未绑定 QQ 官方机器人')}</p>
            </div>
            <span className={cx('connection-chip', state.astrbot.status === 'running' ? 'is-ok' : state.astrbot.status === 'starting' ? 'is-wait' : 'is-bad')}>
              {state.astrbot.status === 'running' ? '后端运行中' : state.astrbot.status === 'starting' ? '启动中' : state.astrbot.status === 'paused' ? '已暂停' : '未运行'}
            </span>
          </div>
          <p className="global-card__copy">AstrBot 4.30.5 独立后端随应用启停，只从随包插件收 QQ 官方机器人群消息。扫码与绑定复用这一版 AstrBot 的官方流程。</p>
          <div className="global-card__actions">
            <button className="btn btn--primary btn--small" onClick={onOpenSetup}>打开 QQ 绑定向导</button>
            <button className="btn btn--ghost btn--small" disabled={restarting || state.paused} onClick={() => void restart()}>{restarting ? '正在重启…' : '重启 QQ 服务'}</button>
          </div>
        </div>

        <div className="global-card wecom-global">
          <div className="eyebrow">企业微信 · 会话内容存档</div>
          <div className="global-card__head">
            <div>
              <h2>由企业管理员开启</h2>
              <p>{state.wecom.lastSyncAt ? `最近同步 ${fmtDateTime(state.wecom.lastSyncAt)} · 存档序号 ${state.wecom.lastSyncSeq ?? '—'}` : state.wecom.lastSyncSeq ? `当前存档序号 ${state.wecom.lastSyncSeq}` : '尚未拉取存档记录'}</p>
            </div>
            <span className={cx('connection-chip', state.wecom.status === 'not_configured' ? 'is-neutral' : state.wecom.status === 'error' ? 'is-bad' : 'is-ok')}>
              {state.wecom.status === 'not_configured' ? '未配置' : state.wecom.status === 'error' ? '同步失败' : state.wecom.status === 'pulling' ? '拉取中' : '存档已配置'}
            </span>
          </div>
          <p className="global-card__copy">{state.wecom.message}</p>
          {state.wecom.status === 'error' ? <p className="inline-error" role="alert">{state.wecom.message}</p> : null}
          <div className="archive-boundary">
            <p><strong>企业微信：</strong>固定使用官方 SDK 的会话内容存档增量拉取。管理员提供存档权限并配置后，消息按存档序号入库，落库提交后才推进同步位置。桌面端不会向普通用户索要组织密钥。</p>
            <p><strong>普通个人微信群：暂不可用。</strong>不使用 ClawBot 私聊、模拟数据或前台窗口采集冒充自动同步。</p>
          </div>
        </div>
      </section>

      <section className="settings-model">
        <ModelCard model={state.model} onToast={onToast} />
      </section>

      <section className="groups-settings-section">
        <header className="section-heading">
          <div>
            <div className="eyebrow">群聊设置</div>
            <h2>每个群，只留四件事</h2>
            <p>启用开关、汇总周期、提前触发条数、立即汇总。群名可在首页的来源卡片上编辑。</p>
          </div>
          <span className="source-total">{state.conversations.length} 个群</span>
        </header>
        {state.conversations.length === 0 ? (
          <div className="empty-state empty-state--small"><p>还没有群聊来源。完成 QQ 绑定并勾选群后，就会出现在这里。</p><button className="btn btn--primary btn--small" onClick={onOpenSetup}>打开 QQ 绑定向导</button></div>
        ) : (
          <div className="group-settings-list">
            {state.conversations.map((conv) => <GroupSettingsCard key={conv.id} conv={conv} focus={focusGroupId === conv.id} onToast={onToast} />)}
          </div>
        )}
      </section>
    </div>
  );
}
