import type { ConversationPatch } from '../shared/types';
import type { AppService } from './service';
import type { WebActions } from './web';

export function createActions(getService: () => AppService | null): WebActions {
  const intArg = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0);
  const notReady = { ok: false, code: 'NOT_READY' };
  const bindingUnavailable = { status: 'error', message: '应用尚未就绪' };
  return {
    getState: () => getService()?.getState() ?? null,
    renameConversation: (id, localName) => getService()?.renameConversation(intArg(id), typeof localName === 'string' ? localName : '') ?? notReady,
    updateConversation: (id, patch) => {
      const service = getService();
      if (!service) return notReady;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, code: 'INVALID_INPUT' };
      return service.updateConversation(intArg(id), patch as ConversationPatch);
    },
    summarizeNow: (id) => getService()?.summarizeNow(intArg(id)) ?? notReady,
    retryTask: (id) => getService()?.retryTask(intArg(id)) ?? notReady,
    getTodo: (id) => getService()?.getTodo(intArg(id)) ?? null,
    getReport: (id) => getService()?.getReport(intArg(id)) ?? null,
    downloadModel: () => getService()?.downloadModel() ?? notReady,
    retryModel: () => getService()?.retryModel() ?? notReady,
    restartAstrbot: () => getService()?.restartAstrbot() ?? notReady,
    qqStartBinding: () => getService()?.startQqBinding() ?? bindingUnavailable,
    qqPollBinding: () => getService()?.pollQqBinding() ?? bindingUnavailable,
    completeQqSetup: () => getService()?.completeQqSetup() ?? notReady,
    dismissOnboarding: () => getService()?.dismissOnboarding() ?? notReady,
  };
}
