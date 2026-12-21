/** SecurePass desktop lifecycle and composition root. */
const { app, BrowserWindow, ipcMain, clipboard, shell, powerMonitor, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { CryptoVault, generateTOTP } = require('./crypto-vault');
const { LoginBrowser } = require('./login-browser');
const { getSafeWebUrl } = require('./autofill');
const { AutoLockController } = require('./auto-lock');
const { ClipboardManager } = require('./clipboard-manager');
const { writeAtomicFile } = require('./atomic-file');
const { isTrustedFrame } = require('./security-utils');
const { registerIpcHandlers } = require('./ipc-handlers');
const { AUTO_LOCK_VALUES, DEFAULT_AUTO_LOCK_MINUTES } = require('./renderer/shared-rules');

const INDEX_FILE = path.join(__dirname, 'renderer', 'index.html');
let mainWindow = null;
let vault = null;
let loginBrowser = null;
let autoLock = null;
let clipboardManager = null;
let isQuitting = false;

function getVaultPath() {
  const directory = process.env.PORTABLE_EXECUTABLE_DIR
    ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'securepass-data')
    : app.getPath('userData');
  return path.join(directory, 'vault.enc');
}

function preferencesPath() {
  return path.join(path.dirname(getVaultPath()), 'preferences.json');
}

function writePreferences(minutes) {
  writeAtomicFile(preferencesPath(), JSON.stringify({ autoLockMinutes: minutes }));
}

function lockSession(reason) {
  if (vault) vault.lock();
  const flushPromise = clipboardManager ? clipboardManager.clearSensitive() : Promise.resolve();
  if (loginBrowser) loginBrowser.closeAll();
  if (reason && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('vault:locked', reason);
  }
  return flushPromise.then(() => ({ success: true }));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: '#0a0a0a',
    title: 'SecurePass — Password Manager',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenuBarVisibility(false);
  const openExternal = url => {
    const safeUrl = getSafeWebUrl(url);
    if (safeUrl) shell.openExternal(safeUrl).catch(() => {});
  };
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  mainWindow.webContents.on('will-navigate', (event, url) => { event.preventDefault(); openExternal(url); });
  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('render-process-gone', () => lockSession());
  mainWindow.on('closed', () => { lockSession(); mainWindow = null; });
  mainWindow.loadFile(INDEX_FILE);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    vault = new CryptoVault(getVaultPath());
    clipboardManager = new ClipboardManager({
      clipboard,
      onStateChange: state => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('clipboard:state', state);
        }
      }
    });

    let initialAutoLockMinutes = DEFAULT_AUTO_LOCK_MINUTES;
    try {
      const preferences = JSON.parse(fs.readFileSync(preferencesPath(), 'utf8'));
      if (AUTO_LOCK_VALUES.includes(preferences.autoLockMinutes)) {
        initialAutoLockMinutes = preferences.autoLockMinutes;
      }
    } catch (_error) {}

    autoLock = new AutoLockController({
      initialMinutes: initialAutoLockMinutes,
      isUnlocked: () => Boolean(vault && vault.isUnlocked),
      getSystemIdleSeconds: () => powerMonitor.getSystemIdleTime(),
      onLock: reason => lockSession(reason)
    });

    loginBrowser = new LoginBrowser(
      itemId => vault.isUnlocked ? vault.getItems().find(item => item.id === itemId) : null,
      () => { if (autoLock && vault && vault.isUnlocked) autoLock.recordActivity(); }
    );

    powerMonitor.on('lock-screen', () => lockSession('system'));
    powerMonitor.on('suspend', () => lockSession('system'));
    autoLock.start(1000);

    registerIpcHandlers({
      ipcMain,
      vault,
      autoLock,
      clipboardManager,
      loginBrowser,
      getMainWindow: () => mainWindow,
      isTrustedEvent: event => isTrustedFrame(event, mainWindow, INDEX_FILE),
      writePreferences,
      generateTOTP,
      lockSession
    });

    createWindow();
    app.on('activate', () => { if (!mainWindow) createWindow(); });
  });
}

app.on('before-quit', event => {
  if (isQuitting) return;
  if (autoLock) autoLock.stop();
  if (clipboardManager && clipboardManager.hasPendingSensitive()) {
    event.preventDefault();
    isQuitting = true;
    lockSession().finally(() => app.quit());
    return;
  }
  isQuitting = true;
  lockSession();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
