import { app, BrowserWindow, nativeTheme, shell } from 'electron';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { registerIpcHandlers, resolveWorkerPath } from './ipc.js';
import { attachPreviewProtocolHandler, registerPreviewScheme } from './previewProtocol.js';
import { resolveTempRoot } from './previewDir.js';
import { loadWindowState, trackWindowState } from './windowState.js';

// Store Electron disk cache under tempRoot.
const tempRoot = resolveTempRoot();
process.env.TEMP = tempRoot;
process.env.TMP = tempRoot;
mkdirSync(join(tempRoot, 'electron-cache'), { recursive: true });
app.commandLine.appendSwitch('disk-cache-dir', join(tempRoot, 'electron-cache'));

registerPreviewScheme();

const isDev = !app.isPackaged;
let disposeIpc: (() => void) | undefined;

function createWindow(userData: string): void {
  const state = loadWindowState(userData);
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    title: 'ProjectForge',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0A1C21' : '#ffffff',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      // The header is the same petrol in both themes (--frame in styles.css).
      color: '#0C343C',
      symbolColor: '#ffffff',
      height: 47,
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The page never navigates. Only the dev server may reload itself; a file dropped outside the drop
  // zone must not replace the app (it would inherit the preload API).
  const devUrl = isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined;
  win.webContents.on('will-navigate', (event, url) => {
    if (!devUrl || new URL(url).origin !== new URL(devUrl).origin) event.preventDefault();
  });

  trackWindowState(userData, win);
  win.once('ready-to-show', () => {
    if (state.isMaximized) win.maximize();
    win.show();
  });

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  attachPreviewProtocolHandler();
  disposeIpc = registerIpcHandlers({
    userData,
    workerPath: resolveWorkerPath(),
    tempRoot,
  }).dispose;

  createWindow(userData);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(userData);
  });
});

app.on('window-all-closed', () => {
  disposeIpc?.();
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
});
