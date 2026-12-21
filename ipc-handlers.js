/**
 * SecurePass IPC Handler Registration
 * Centralizes trusted-sender checks, activity tracking, locked-vault gating,
 * and consistent error shaping behind a single testable factory interface.
 */

const { AUTO_LOCK_VALUES, DEFAULT_AUTO_LOCK_MINUTES } = require('./renderer/shared-rules');

function registerIpcHandlers({
  ipcMain,
  vault,
  autoLock,
  clipboardManager,
  loginBrowser,
  getMainWindow,
  isTrustedEvent,
  writePreferences,
  generateTOTP,
  lockSession
}) {
  const recordActivity = () => {
    if (autoLock && vault.isUnlocked) autoLock.recordActivity();
  };

  const handle = (channel, callback, { touchActivity = false, requireUnlocked = false } = {}) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedEvent(event)) return { error: 'Untrusted request.' };
      if (requireUnlocked && !vault.isUnlocked) return { error: 'Vault is locked.' };
      try {
        const result = await callback(...args);
        if (touchActivity) recordActivity();
        return result;
      } catch (error) {
        return { error: error.message };
      }
    });
  };

  handle('vault:check-exists', () => vault.exists());
  handle('vault:initialize', password => vault.initialize(password), { touchActivity: true });
  handle('vault:unlock', password => {
    vault.unlock(password);
    return { success: true };
  }, { touchActivity: true });
  handle('vault:lock', () => lockSession());
  handle('vault:reset', async () => {
    await lockSession();
    return vault.reset();
  });
  handle('vault:change-master-password', (current, next) => vault.changeMasterPassword(current, next), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('vault:get-items', () => ({ items: vault.getItems() }), { requireUnlocked: true });
  handle('vault:add-item', item => ({ item: vault.addItem(item) }), { touchActivity: true, requireUnlocked: true });
  handle('vault:update-item', (id, item) => ({ item: vault.updateItem(id, item) }), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('vault:delete-item', id => vault.deleteItem(id), { touchActivity: true, requireUnlocked: true });
  handle('vault:export-encrypted-backup', () => ({ backup: vault.exportEncryptedBackup() }), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('vault:export-plaintext-backup', () => ({ backup: vault.exportPlaintextBackup() }), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('vault:import-backup', (data, mode = 'merge') => vault.importBackup(data, mode), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('vault:import-encrypted-backup', (data, password, mode = 'merge') =>
    vault.importEncryptedBackup(data, password, mode), { touchActivity: true }
  );
  handle('vault:generate-totp', secret => generateTOTP(secret), { requireUnlocked: true });
  handle('app:open-login-and-fill', itemId => loginBrowser.open(itemId, getMainWindow()), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('app:clear-sensitive-clipboard', async () => {
    await clipboardManager.clearSensitive();
    return { success: true };
  }, { touchActivity: true });
  handle('app:read-clipboard-image', () => clipboardManager.readImage(), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('app:copy-clipboard', (text, isSensitive) => clipboardManager.copy(text, isSensitive), {
    touchActivity: true,
    requireUnlocked: true
  });
  handle('app:get-auto-lock', () => ({
    minutes: autoLock.getMinutes(),
    allowedValues: AUTO_LOCK_VALUES,
    defaultMinutes: DEFAULT_AUTO_LOCK_MINUTES
  }));
  handle('app:set-auto-lock', minutes => {
    if (!AUTO_LOCK_VALUES.includes(minutes)) {
      throw new Error('Invalid auto-lock interval.');
    }
    writePreferences(minutes);
    autoLock.setMinutes(minutes);
    return { success: true };
  }, { touchActivity: true, requireUnlocked: true });

  ipcMain.on('app:activity', event => {
    const win = getMainWindow();
    if (!isTrustedEvent(event) || !win || win.isDestroyed() || !win.isFocused()) return;
    recordActivity();
  });

  ipcMain.on('app:window-action', (event, action) => {
    const win = getMainWindow();
    if (!isTrustedEvent(event) || !win || win.isDestroyed()) return;
    if (action === 'minimize') win.minimize();
    if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    if (action === 'close') win.close();
  });
}

module.exports = { registerIpcHandlers };
