import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActions } from './actions';
import { AppService } from './service';
import { CHAT_TODO_WEB_PORT, startWeb } from './web';

async function main(): Promise<void> {
  const projectDir = path.resolve(__dirname, '..', '..');
  const resources = path.join(projectDir, 'resources');
  const packagedBackend = path.join(resources, 'astrbot');
  const backendDir = fs.existsSync(path.join(packagedBackend, 'launch_backend.py'))
    ? packagedBackend
    : path.resolve(projectDir, '..', '..', 'vendor', 'AstrBot-desktop', 'resources', 'backend');
  const dataDir = path.resolve(process.env.CHAT_TODO_DATA_DIR || path.join(process.env.APPDATA || os.homedir(), 'ChatTodo'));
  const wecomSdkDir = path.join(resources, 'wecom-sdk');
  let service: AppService | null = null;
  let ready = false;
  const server = await startWeb(path.join(__dirname, '..', 'renderer'), createActions(() => service), undefined, () => ready);

  async function stop(): Promise<void> {
    if (!server.listening) return;
    ready = false;
    server.close();
    server.closeAllConnections();
    await service?.shutdown();
  }

  try {
    service = new AppService({
      dataDir,
      backendDir,
      llamaDir: path.join(resources, 'llama'),
      pluginSourceDir: path.join(resources, 'plugins', 'chat_todo_ingress'),
      wecomSdkDir,
      wecomHelperScript: path.join(wecomSdkDir, 'wecom_pull.py'),
      wecomAdminConfig: process.env.CHAT_TODO_WECOM_ADMIN_CONFIG || path.join(dataDir, 'wecom', 'admin.json'),
    });
    await service.start();
  } catch (error) {
    await stop();
    throw error;
  }
  ready = true;
  const quit = (): void => { void stop().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', quit);
  process.once('SIGTERM', quit);
  if (process.env.CHAT_TODO_MANAGED === '1') {
    process.stdin.once('end', quit);
    process.stdin.resume();
  }
  console.log(`聊天待办已启动：http://127.0.0.1:${CHAT_TODO_WEB_PORT}/`);
}

void main().catch((error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? '聊天待办端口已占用。若桌面端已运行，请直接打开 Poji 的聊天待办入口。' : '聊天待办网页服务启动失败。');
  process.exitCode = 1;
});
