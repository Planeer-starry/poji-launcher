import type { AppStateDto, ChatTodoApi } from '../shared/types';

export function createWebApi(token: string): ChatTodoApi {
  async function call<T>(method: string, ...args: unknown[]): Promise<T> {
    const response = await fetch(`/api/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chat-Todo-Token': token },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error('聊天待办本机服务暂不可用');
    return response.json() as Promise<T>;
  }

  const getState = () => call<AppStateDto>('getState');
  return {
    getState,
    onState: (listener) => {
      let active = true;
      let timer: number | undefined;
      async function refresh(): Promise<void> {
        try {
          if (!document.hidden) {
            const state = await getState();
            if (active) listener(state);
          }
        } catch {
          if (active) window.dispatchEvent(new Event('chat-todo-offline'));
        } finally {
          if (active) timer = window.setTimeout(() => void refresh(), 1500);
        }
      }
      timer = window.setTimeout(() => void refresh(), 1500);
      return () => { active = false; window.clearTimeout(timer); };
    },
    renameConversation: (id, name) => call('renameConversation', id, name),
    updateConversation: (id, patch) => call('updateConversation', id, patch),
    summarizeNow: (id) => call('summarizeNow', id),
    retryTask: (id) => call('retryTask', id),
    getTodo: (id) => call('getTodo', id),
    getReport: (id) => call('getReport', id),
    downloadModel: () => call('downloadModel'),
    retryModel: () => call('retryModel'),
    restartAstrbot: () => call('restartAstrbot'),
    qqStartBinding: () => call('qqStartBinding'),
    qqPollBinding: () => call('qqPollBinding'),
    completeQqSetup: () => call('completeQqSetup'),
    dismissOnboarding: () => call('dismissOnboarding'),
    openSetup: async () => ({ ok: true }),
  };
}
