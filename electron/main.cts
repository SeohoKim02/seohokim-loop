import { app, BrowserWindow, Menu } from 'electron';
import path from 'node:path';

const isDevelopment = process.argv.includes('--dev') && !app.isPackaged;
app.setName('SeohoKim Loop');

async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    title: 'SeohoKim Loop',
    width: 1180,
    height: 900,
    minWidth: 860,
    minHeight: 640,
    backgroundColor: '#f4f6f9',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[desktop] Renderer stopped:', details.reason);
  });
  window.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('[desktop] Page failed to load:', code, description);
  });
  window.once('ready-to-show', () => window.show());

  if (isDevelopment) {
    await window.loadURL('http://127.0.0.1:5173');
  } else {
    await window.loadFile(path.join(__dirname, '../dist/index.html'));
  }
  console.info('[desktop] SeohoKim Loop is ready.');
}

app.whenReady().then(createWindow).catch((error: unknown) => {
  console.error('[desktop] Failed to start:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
