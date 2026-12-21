import type { ChatTodoApi } from '../shared/types';

declare global {
  interface Window {
    chatTodo: ChatTodoApi;
  }
}

export {};
