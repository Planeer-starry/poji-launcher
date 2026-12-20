import { app, BrowserWindow, ipcMain, Menu, nativeImage, session, Tray } from 'electron';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { createActions } from './actions';
import { AppService, type ServicePaths } from './service';
import { startWeb, type WebActions } from './web';

const appRoot = app.getAppPath();
const dataDir = process.env.CHAT_TODO_DATA_DIR
  ? path.resolve(process.env.CHAT_TODO_DATA_DIR)
  : path.join(app.getPath('appData'), 'ChatTodo');
app.setPath('userData', dataDir);
app.setName('聊天待办');
if (process.platform === 'win32') app.setAppUserModelId('com.chattodo.desktop');

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let service: AppService | null = null;
let webServer: Server | null = null;
let isQuitting = false;
let shutdownFinished = false;
let shutdownPromise: Promise<void> | null = null;
let stateBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
let lastBroadcastAt = 0;

const logsDir = path.join(dataDir, 'logs');
fs.mkdirSync(logsDir, { recursive: true });

function safeLog(code: string, _safeDetail?: string): void {
  try {
    const safeCode = String(code).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80);
    fs.appendFileSync(path.join(logsDir, 'main.log'), `${JSON.stringify({ ts: new Date().toISOString(), code: safeCode })}\n`, 'utf8');
  } catch {
    // Diagnostics must never interfere with the local app or log chat content.
  }
}

function resourcePaths(): ServicePaths {
  const resourcesRoot = app.isPackaged ? process.resourcesPath : path.join(appRoot, 'resources');
  const backendDir = app.isPackaged
    ? path.join(process.resourcesPath, 'astrbot')
    : path.resolve(appRoot, '..', '..', 'vendor', 'AstrBot-desktop', 'resources', 'backend');
  const wecomSdkDir = path.join(resourcesRoot, 'wecom-sdk');
  return {
    dataDir,
    backendDir,
    llamaDir: path.join(resourcesRoot, 'llama'),
    pluginSourceDir: path.join(resourcesRoot, 'plugins', 'chat_todo_ingress'),
    wecomSdkDir,
    wecomHelperScript: path.join(wecomSdkDir, 'wecom_pull.py'),
    wecomAdminConfig: process.env.CHAT_TODO_WECOM_ADMIN_CONFIG
      ? path.resolve(process.env.CHAT_TODO_WECOM_ADMIN_CONFIG)
      : path.join(dataDir, 'wecom', 'admin.json'),
  };
}

function iconPath(name: 'icon.ico' | 'icon.png'): string {
  const resourcesRoot = app.isPackaged ? process.resourcesPath : path.join(appRoot, 'resources');
  return path.join(resourcesRoot, 'icons', name);
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1340,
    height: 880,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    backgroundColor: '#f3efe5',
    title: '聊天待办',
    icon: iconPath('icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { win.show(); scheduleBroadcast(0); });
  win.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      win.hide();
      safeLog('window.hidden_to_tray');
    }
  });
  win.on('show', () => scheduleBroadcast(0));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', () => safeLog('renderer.gone'));
  void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function scheduleBroadcast(delayMs = 120): void {
  if (stateBroadcastTimer) return;
  const now = Date.now();
  const wait = Math.max(delayMs, 180 - (now - lastBroadcastAt), 0);
  stateBroadcastTimer = setTimeout(() => {
    stateBroadcastTimer = null;
    if (!service || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    lastBroadcastAt = Date.now();
    try { mainWindow.webContents.send('chatTodo:state', service.getState()); } catch { safeLog('state.broadcast_failed'); }
  }, wait);
}

function rebuildTrayMenu(): void {
  if (!tray || !service) return;
  const paused = service.isPaused();
  const contextMenu = Menu.buildFromTemplate([
    { label: '打开聊天待办', click: () => showWindow() },
    { type: 'separator' },
    {
      label: paused ? '继续接收' : '暂停接收',
      click: () => {
        void (async () => {
          if (!service) return;
          if (service.isPaused()) await service.resume(); else await service.pause();
          rebuildTrayMenu();
          scheduleBroadcast(0);
        })();
      },
    },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(contextMenu);
  tray.setToolTip(paused ? '聊天待办 · 已暂停' : '聊天待办 · 正在运行');
}

function createTray(): void {
  const iconFile = iconPath('icon.ico');
  let image = nativeImage.createFromPath(iconFile);
  if (image.isEmpty()) image = nativeImage.createEmpty();
  tray = new Tray(image);
  tray.on('click', () => showWindow());
  tray.on('double-click', () => showWindow());
  rebuildTrayMenu();
}

function registerIpc(actions: WebActions): void {
  for (const [method, handler] of Object.entries(actions)) {
    ipcMain.handle(`chatTodo:${method}`, (_event, ...args: unknown[]) => handler(...args));
  }
  ipcMain.handle('chatTodo:openSetup', () => { showWindow(); return { ok: true }; });
}

app.on('second-instance', () => showWindow());

if (singleInstance) {
  app.whenReady().then(async () => {
    try {
      session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      session.defaultSession.setPermissionCheckHandler(() => false);
      const actions = createActions(() => service);
      registerIpc(actions);
      let serviceReady = false;
      webServer = await startWeb(path.join(__dirname, '..', 'renderer'), actions, undefined, () => serviceReady);
      service = new AppService(resourcePaths(), safeLog, () => {
        rebuildTrayMenu();
        scheduleBroadcast();
      });
      await service.start();
      serviceReady = true;
      mainWindow = createWindow();
      createTray();
      rebuildTrayMenu();
      safeLog('app.ready');
    } catch (error) {
      safeLog('app.startup_failed');
      webServer?.close();
      webServer?.closeAllConnections();
      webServer = null;
      try { await service?.shutdown(); } catch { safeLog('shutdown.failed'); }
      service = null;
      mainWindow = createWindow();
      try { await mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html')); } catch { /* ignore */ }
    }
  });
}

app.on('activate', () => showWindow());
app.on('window-all-closed', () => {
  // The tray is the application's lifetime owner on Windows; closing the window hides it.
  if (!tray) app.quit();
});
app.on('before-quit', (event) => {
  isQuitting = true;
  if (shutdownFinished) return;
  event.preventDefault();
  if (shutdownPromise) return;
  shutdownPromise = (async () => {
    if (webServer) {
      webServer.close();
      webServer.closeAllConnections();
    }
    try { await service?.shutdown(); } catch { safeLog('shutdown.failed'); }
    shutdownFinished = true;
    tray?.destroy();
    tray = null;
    app.quit();
  })();
});
process.on('uncaughtException', () => safeLog('main.uncaught_exception'));
process.on('unhandledRejection', () => safeLog('main.unhandled_rejection'));
