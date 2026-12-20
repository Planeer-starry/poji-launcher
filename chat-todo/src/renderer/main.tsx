import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createWebApi } from './web-api';
import './styles.css';
import './web.css';

const webToken = document.querySelector<HTMLMetaElement>('meta[name="chat-todo-web-token"]')?.content;
const pojiParent = document.querySelector<HTMLMetaElement>('meta[name="chat-todo-poji-parent"]')?.content;
if (webToken && !window.chatTodo) {
  window.chatTodo = createWebApi(webToken);
  document.documentElement.classList.add('browser-mode');
}
if (pojiParent) document.documentElement.classList.add('poji-embed');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App inBrowser={Boolean(webToken)} pojiParent={pojiParent} />
  </StrictMode>,
);
