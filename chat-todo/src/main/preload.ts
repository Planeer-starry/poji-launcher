import { contextBridge, ipcRenderer } from 'electron';
import type { AppStateDto, ChatTodoApi } from '../shared/types';

const api: ChatTodoApi = {
  getState: () => ipcRenderer.invoke('chatTodo:getState') as Promise<AppStateDto>,
  onState: (listener) => {
    const wrapped = (_event: unknown, state: AppStateDto): void => listener(state);
    ipcRenderer.on('chatTodo:state', wrapped);
    return () => { ipcRenderer.removeListener('chatTodo:state', wrapped); };
  },
  renameConversation: (id, localName) => ipcRenderer.invoke('chatTodo:renameConversation', id, localName),
  updateConversation: (id, patch) => ipcRenderer.invoke('chatTodo:updateConversation', id, patch),
  summarizeNow: (id) => ipcRenderer.invoke('chatTodo:summarizeNow', id),
  retryTask: (taskId) => ipcRenderer.invoke('chatTodo:retryTask', taskId),
  getTodo: (id) => ipcRenderer.invoke('chatTodo:getTodo', id),
  getReport: (id) => ipcRenderer.invoke('chatTodo:getReport', id),
  downloadModel: () => ipcRenderer.invoke('chatTodo:downloadModel'),
  retryModel: () => ipcRenderer.invoke('chatTodo:retryModel'),
  restartAstrbot: () => ipcRenderer.invoke('chatTodo:restartAstrbot'),
  qqStartBinding: () => ipcRenderer.invoke('chatTodo:qqStartBinding'),
  qqPollBinding: () => ipcRenderer.invoke('chatTodo:qqPollBinding'),
  completeQqSetup: () => ipcRenderer.invoke('chatTodo:completeQqSetup'),
  dismissOnboarding: () => ipcRenderer.invoke('chatTodo:dismissOnboarding'),
  openSetup: () => ipcRenderer.invoke('chatTodo:openSetup'),
};

contextBridge.exposeInMainWorld('chatTodo', api);
