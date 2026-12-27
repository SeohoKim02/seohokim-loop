import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerSaveBlocker, safeStorage, shell } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ProviderRuntime } from './provider-runtime.ts';
import { ConnectionStore } from './connection-store.ts';
import type { SecretEncryption } from './connection-store.ts';
import { createProviderGateway } from './provider-gateway.ts';
import { registerProviderIpc } from './provider-ipc.ts';
import { createResultExporter } from './result-export.ts';
import { registerResultExportIpc } from './result-export-ipc.ts';
import { LoopHistoryStore } from './history-store.ts';
import { registerHistoryIpc } from './history-ipc.ts';
import { createTextFileInput } from './text-file-input.ts';
import { registerAttachmentIpc } from './attachment-ipc.ts';
import { CodexCliProvider } from './providers/codex-cli.ts';
import { ClaudeCode } from './claude-code.ts';
import { AgentService } from './agent-service.ts';
import { installCli } from './cli-install.ts';
import { registerAgentIpc } from './agent-ipc.ts';
import type { AgentStatus, Language } from '../src/domain/agent-loop.ts';
import { agentHistory } from '../src/domain/loop-history.ts';
import { OllamaProvider } from './providers/ollama.ts';
import { OllamaStore } from './ollama-store.ts';

const isDevelopment = process.argv.includes('--dev') && !app.isPackaged;
app.setName('SeohoKim Loop');
// Windows shows notifications only for an app with this id; it matches the installer's shortcut.
app.setAppUserModelId('app.seohokim.loop');
const agentNotices: Record<Language, Record<Exclude<AgentStatus, 'running'>, string>> = {
  ko: { waiting_user: '에이전트가 답변을 기다리고 있습니다.', waiting_limit: '사용량 한도에 도달했습니다. 초기화되면 자동으로 이어갑니다.', completed: '에이전트 반복을 완료했습니다.',
    max_reached: '최대 횟수까지 실행했지만 완료하지 못했습니다.', failed: '에이전트 반복이 오류로 중단되었습니다.', cancelled: '에이전트 반복을 중지했습니다.' },
  en: { waiting_user: 'The agent is waiting for your answer.', waiting_limit: 'A usage limit was reached. The run continues by itself after the reset.', completed: 'The agent loop is complete.',
    max_reached: 'The maximum number of rounds was reached without completion.', failed: 'The agent loop stopped with an error.', cancelled: 'The agent loop was stopped.' },
};

async function createWindow(): Promise<void> {
  const encryption: SecretEncryption = {
    // v0.1 targets Windows. Never permit an unprotected fallback on other platforms.
    isAvailable: async () => process.platform === 'win32' && await safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptStringAsync(value),
    decrypt: async (value) => (await safeStorage.decryptStringAsync(value)).result,
  };
  const store = new ConnectionStore(app.getPath('userData'), encryption);
  const anthropicStore = new ConnectionStore(app.getPath('userData'), encryption, undefined, 'anthropic');
  const localCli = new CodexCliProvider(!app.isPackaged && process.env.SEOHOKIM_LOOP_CODEX_LOCAL === '1');
  const ollama = new OllamaProvider(new OllamaStore(app.getPath('userData')));
  const runtime = new ProviderRuntime(process.env, store, anthropicStore, localCli, ollama);
  // Keep the credential in the main adapter, not the environment inherited by renderers.
  delete process.env.SEOHOKIM_LOOP_OPENAI_API_KEY;
  delete process.env.SEOHOKIM_LOOP_ANTHROPIC_API_KEY;
  await runtime.initialize();
  const rendererFile = path.join(__dirname, '../../dist/index.html');
  const rendererUrl = isDevelopment ? 'http://127.0.0.1:5173/' : pathToFileURL(rendererFile).href;
  const window = new BrowserWindow({
    title: 'SeohoKim Loop',
    width: 1180,
    height: 900,
    minWidth: 860,
    minHeight: 640,
    backgroundColor: '#f4f6f9',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const gateway = createProviderGateway(runtime.registry, runtime);
  const removeAttachmentIpc = registerAttachmentIpc(ipcMain, window.webContents, rendererUrl,
    createTextFileInput((options) => dialog.showOpenDialog(window, options)));
  const history = new LoopHistoryStore(app.getPath('userData'), encryption);
  const removeHistoryIpc = registerHistoryIpc(ipcMain, window.webContents, rendererUrl, history);
  // This Codex instance is separate from the Single AI connection.
  const agentCodex = new CodexCliProvider(true, { timeoutMs: 180_000 });
  let awake: number | undefined;
  const onStatus = (status: AgentStatus, language: Language) => {
    // A sleeping PC would stall the CLI until its time limit, and would not continue after a usage limit resets. The display may still turn off.
    if (status === 'running' || status === 'waiting_limit') awake ??= powerSaveBlocker.start('prevent-app-suspension');
    else if (awake !== undefined) { powerSaveBlocker.stop(awake); awake = undefined; }
    if (status === 'running') return;
    if (window.isDestroyed() || window.isFocused()) return;
    window.flashFrame(true); window.once('focus', () => window.flashFrame(false));
    if (!Notification.isSupported()) return;
    const notice = new Notification({ title: 'SeohoKim Loop', body: agentNotices[language][status] });
    notice.on('click', () => { if (window.isDestroyed()) return; if (window.isMinimized()) window.restore(); window.show(); window.focus(); });
    notice.show();
  };
  const agent = new AgentService({ claude: new ClaudeCode(), codex: agentCodex, onStatus, install: (kind, signal) => installCli(kind, signal),
    selectFolder: async () => (await dialog.showOpenDialog(window, { title: '프로젝트 폴더 선택 · Select the project folder', properties: ['openDirectory'] })).filePaths[0],
    // Where a run without a chosen folder works: Documents, so the user finds the result.
    workRoot: () => path.join(app.getPath('documents'), 'SeohoKim Loop'),
    // Recoverable: a removal is never permanent deletion.
    trash: (target) => shell.trashItem(target),
    openFolder: async (directory) => { if (await shell.openPath(directory)) throw new Error('The folder could not be opened.'); },
    save: async (run) => { await history.save(agentHistory(run)); } });
  const removeAgentIpc = registerAgentIpc(ipcMain, window.webContents, rendererUrl, agent);
  // Quitting waits once for running CLIs to stop and for records to be written. After that nothing may hold the app open.
  let draining = false; let drained = false;
  app.on('before-quit', (event) => {
    if (drained || (!history.pending && !localCli.pending && !agent.pending && !agentCodex.pending)) return;
    event.preventDefault();
    if (draining) return;
    draining = true;
    void Promise.allSettled([agent.close().finally(() => history.close()), localCli.close(), agentCodex.close()]).finally(() => { drained = true; app.quit(); });
  });
  const removeProviderIpc = registerProviderIpc(ipcMain, window.webContents, rendererUrl, gateway);
  const removeResultExportIpc = registerResultExportIpc(ipcMain, window.webContents, rendererUrl,
    createResultExporter((options) => dialog.showSaveDialog(window, options)));
  const disposeExecution = () => { gateway.dispose(); ollama.close(); };
  app.once('before-quit', disposeExecution);
  window.once('closed', () => {
    ollama.close();
    gateway.dispose();
    removeProviderIpc();
    removeResultExportIpc();
    removeHistoryIpc();
    removeAttachmentIpc();
    removeAgentIpc();
    app.removeListener('before-quit', disposeExecution);
  });

  Menu.setApplicationMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The page may only reload itself (a language change does). It can never leave the app.
  window.webContents.on('will-navigate', (event, url) => { if (url !== rendererUrl) event.preventDefault(); });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.on('render-process-gone', (_event, details) => {
    gateway.dispose();
    // Nobody can see or stop the agent any more.
    void agent.close();
    console.error('[desktop] Renderer stopped:', details.reason);
  });
  window.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('[desktop] Page failed to load:', code, description);
  });
  window.once('ready-to-show', () => window.show());

  if (isDevelopment) {
    await window.loadURL(rendererUrl);
  } else {
    await window.loadFile(rendererFile);
  }
  console.info('[desktop] SeohoKim Loop is ready.');
}

// A second click on the desktop icon shows the running window instead of sharing its data files.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();
app.on('second-instance', () => {
  const [window] = BrowserWindow.getAllWindows();
  if (window?.isMinimized()) window.restore();
  window?.focus();
});
if (firstInstance) app.whenReady().then(createWindow).catch((error: unknown) => {
  console.error('[desktop] Failed to start:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
