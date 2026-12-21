import { useEffect, useRef, useState } from 'react';
import type { AppStateDto, TaskDto, TodoDto } from '../shared/types';
import { HomeView } from './HomeView';
import { ReportsView } from './ReportsView';
import { SetupWizard } from './SetupWizard';
import { SettingsView } from './SettingsView';
import { TodoDrawer } from './TodoDrawer';
import { ackMessage, cx, fmtDateLong } from './lib';

type Page = 'home' | 'reports' | 'settings';
type Toast = { text: string; kind: 'info' | 'error'; id: number };

const PAGE_COPY: Record<Page, { kicker: string; title: string; sub: string }> = {
  home: { kicker: '收件桌面', title: '把约定从群聊里捞出来。', sub: '明确的事项、负责人与时间，连同支持它的原话一起留在这台电脑上。' },
  reports: { kicker: '汇总记录', title: '每一批，都有清楚的边界。', sub: '批次起止、分块、失败重试和覆盖缺口都摊开给你看。' },
  settings: { kicker: '设置', title: '让每个群按自己的节奏汇总。', sub: '只保留必要的开关。凭据、模型和数据库不离开本机。' },
};

function NavIcon({ name }: { name: Page }) {
  if (name === 'home') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5h16M4 12h10M4 16.5h7" /><circle cx="18" cy="16.5" r="2.3" /></svg>;
  if (name === 'reports') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h9l3 3V20.5H6zM15 3.5v3h3M9 11h6M9 14.5h6M9 18h3.5" /></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h4M12 12h8" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /><circle cx="10" cy="12" r="2" /></svg>;
}

export function App({ inBrowser = false, pojiParent }: { inBrowser?: boolean; pojiParent?: string }) {
  const [state, setState] = useState<AppStateDto | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [page, setPage] = useState<Page>('home');
  const [setupOpen, setSetupOpen] = useState(false);
  const [settingsFocus, setSettingsFocus] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [todoId, setTodoId] = useState<number | null>(null);
  const [todoDetail, setTodoDetail] = useState<TodoDto | null>(null);
  const [todoLoading, setTodoLoading] = useState(false);
  const autoOpenedSetup = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);

  function showToast(text: string, kind: 'info' | 'error' = 'info'): void {
    setToast({ text, kind, id: Date.now() });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }

  useEffect(() => {
    let alive = true;
    const applyState = (next: AppStateDto): void => {
      if (alive) { setState(next); setLoadError(!next); }
    };
    const unavailable = (): void => { if (alive) setLoadError(true); };
    if (!window.chatTodo) { unavailable(); return; }
    void window.chatTodo.getState().then(applyState).catch(unavailable);
    const off = window.chatTodo.onState(applyState);
    window.addEventListener('chat-todo-offline', unavailable);
    return () => { alive = false; off(); window.removeEventListener('chat-todo-offline', unavailable); };
  }, []);

  useEffect(() => {
    if (state && !state.onboardingComplete && !autoOpenedSetup.current) {
      autoOpenedSetup.current = true;
      setSetupOpen(true);
    }
  }, [state]);

  const isReady = Boolean(state);
  useEffect(() => {
    if (pojiParent && isReady) window.parent.postMessage({ type: 'chat-todo-ready' }, pojiParent);
  }, [pojiParent, isReady]);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [page]);

  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current); }, []);

  async function openTodo(id: number): Promise<void> {
    setTodoId(id);
    setTodoDetail(null);
    setTodoLoading(true);
    try {
      const detail = await window.chatTodo.getTodo(id);
      setTodoDetail(detail);
    } catch {
      setTodoDetail(null);
      showToast('读取原话失败，请稍后重试', 'error');
    } finally {
      setTodoLoading(false);
    }
  }

  function closeTodo(): void {
    setTodoId(null);
    setTodoDetail(null);
  }

  async function retryTask(task: TaskDto): Promise<void> {
    try {
      const ack = await window.chatTodo.retryTask(task.id);
      if (!ack.ok) showToast(ackMessage(ack), 'error');
      else showToast('已重新提交同一批次，边界保持不变', 'info');
    } catch {
      showToast('重试没有提交成功，请稍后重试', 'error');
    }
  }

  function openSettings(id: number): void {
    setSettingsFocus(id);
    setPage('settings');
  }

  if (!state) {
    return (
      <div className="boot-screen">
        <div className="boot-mark">聊</div>
        <h1>聊天待办</h1>
        <p>{loadError ? (inBrowser ? '请确认聊天待办桌面端正在运行，再刷新网页。' : '无法读取本机状态，请退出后重新打开应用。') : '正在读取本机待办…'}</p>
        {loadError && inBrowser ? <button className="btn btn--primary" onClick={() => window.location.reload()}>刷新网页</button> : null}
      </div>
    );
  }

  const copy = PAGE_COPY[page];
  const navPages: Page[] = inBrowser ? ['home', 'settings', 'reports'] : ['home', 'reports', 'settings'];
  const referrer = inBrowser && !pojiParent ? URL.parse(document.referrer) : null;
  const pojiOrigin = referrer?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(referrer.hostname) && referrer.origin !== window.location.origin
    ? referrer.origin : null;
  const pendingCount = state.todos.length;
  return (
    <div className={cx('app-shell', todoId !== null && 'has-todo-detail')}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand__seal">聊</span>
          <div>
            <div className="brand__name">聊天待办</div>
            {inBrowser ? null : <div className="brand__sub">GROUP NOTES · LOCAL ONLY</div>}
          </div>
        </div>
        {!inBrowser && <div className="sidebar__date">
          <span className="eyebrow">今天</span>
          <strong>{fmtDateLong(state.now)}</strong>
        </div>}
        <nav className="nav" aria-label="主导航">
          {navPages.map((item) => {
            const label = item === 'home' ? (inBrowser ? '待办' : '首页') : item === 'reports' ? '汇总历史' : (inBrowser ? '群聊' : '设置');
            return (
              <button key={item} className={cx('nav-item', page === item && 'is-active')} onClick={() => setPage(item)} aria-label={label} aria-current={page === item ? 'page' : undefined}>
                <NavIcon name={item} />
                <span>{label}</span>
                {item === 'home' && pendingCount > 0 ? <em>{pendingCount}</em> : null}
                {item === 'reports' && state.recentReports.length > 0 ? <em>{state.recentReports.length}</em> : null}
              </button>
            );
          })}
        </nav>
        <div className="sidebar__spacer" />
        {pojiOrigin && <a className="nav-item poji-return" href={pojiOrigin} aria-label="返回 Poji launcher">← <span>返回 Poji</span></a>}
        {!inBrowser && <div className="sidebar__local">
          <div className="local-line"><span className={cx('live-dot', state.paused && 'is-paused')} /><strong>{state.paused ? '已暂停接收' : '本机服务运行中'}</strong></div>
          <p>SQLite · WAL<br />模型与聊天正文不离开此电脑</p>
          <div className="sidebar__keys"><span>无云端账号</span><span>无遥测</span></div>
        </div>}
        {!inBrowser && <div className="sidebar__tray-note">
          <span className="tray-glyph" aria-hidden="true">▱</span>
          <p>关掉窗口后继续在系统托盘工作。<br />托盘可暂停接收或退出。</p>
        </div>}
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div>
            {!inBrowser && <span className="topbar__kicker">{copy.kicker}</span>}
            <h1>{inBrowser ? (page === 'home' ? '待办' : page === 'reports' ? '汇总历史' : '群聊') : copy.title}</h1>
            {!inBrowser && <p>{copy.sub}</p>}
          </div>
          <div className="topbar__actions">
            <div className={cx('run-chip', loadError ? 'is-neutral' : state.astrbot.status === 'running' && !state.paused ? 'is-ok' : state.paused ? 'is-paused' : 'is-neutral')}>
              <span className={cx('live-dot', state.paused && 'is-paused')} />
              {loadError ? '本机服务已断开' : state.paused ? '已暂停' : state.astrbot.status === 'running' ? '接收服务在线' : state.astrbot.status === 'starting' ? '服务启动中' : '接入待配置'}
            </div>
            {loadError && inBrowser ? <button className="btn btn--primary" onClick={() => window.location.reload()}>刷新网页</button> : <button className="btn btn--ink" onClick={() => setSetupOpen(true)}>{state.astrbot.qqBound ? 'QQ 接入设置' : '连接 QQ 群'}</button>}
          </div>
        </header>

        <main className="main-scroll" ref={mainRef}>
          {page === 'home' ? (
            <HomeView state={state} onOpenTodo={(id) => void openTodo(id)} onOpenSetup={() => setSetupOpen(true)} onOpenSettings={openSettings} onToast={showToast} onRetryTask={retryTask} />
          ) : null}
          {page === 'reports' ? (
            <ReportsView state={state} onOpenTodo={(id) => void openTodo(id)} onRetryTask={retryTask} />
          ) : null}
          {page === 'settings' ? (
            <SettingsView state={state} focusGroupId={settingsFocus} onOpenSetup={() => setSetupOpen(true)} onToast={showToast} />
          ) : null}
          <footer className="workspace-foot">
            <span>聊天待办 · 本地优先</span>
            <span>报告与待办仅在本机查看 · 结果需要你核对后行动</span>
          </footer>
        </main>
      </div>

      {todoId !== null ? <TodoDrawer detail={todoDetail} loading={todoLoading} onClose={closeTodo} /> : null}
      {setupOpen ? <SetupWizard state={state} onClose={() => setSetupOpen(false)} onToast={showToast} /> : null}
      {toast ? <div key={toast.id} className={cx('toast', `toast--${toast.kind}`)} role="status">{toast.text}</div> : null}
    </div>
  );
}
