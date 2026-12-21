const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('securePassAPI', {
  vaultCheckExists: () => ipcRenderer.invoke('vault:check-exists'),
  vaultInitialize: (masterPassword) => ipcRenderer.invoke('vault:initialize', masterPassword),
  vaultUnlock: (masterPassword) => ipcRenderer.invoke('vault:unlock', masterPassword),
  vaultLock: () => ipcRenderer.invoke('vault:lock'),
  vaultReset: () => ipcRenderer.invoke('vault:reset'),
  vaultChangeMasterPassword: (currentPassword, newPassword) => ipcRenderer.invoke('vault:change-master-password', currentPassword, newPassword),
  vaultGetItems: () => ipcRenderer.invoke('vault:get-items'),
  vaultAddItem: (item) => ipcRenderer.invoke('vault:add-item', item),
  vaultUpdateItem: (id, item) => ipcRenderer.invoke('vault:update-item', id, item),
  vaultDeleteItem: (id) => ipcRenderer.invoke('vault:delete-item', id),
  vaultExportEncryptedBackup: () => ipcRenderer.invoke('vault:export-encrypted-backup'),
  vaultExportPlaintextBackup: () => ipcRenderer.invoke('vault:export-plaintext-backup'),
  vaultImportBackup: (jsonString, mergeMode) => ipcRenderer.invoke('vault:import-backup', jsonString, mergeMode),
  vaultImportEncryptedBackup: (backupEnvelopeString, masterPassword, mergeMode) => ipcRenderer.invoke('vault:import-encrypted-backup', backupEnvelopeString, masterPassword, mergeMode),
  vaultGenerateTOTP: (secret) => ipcRenderer.invoke('vault:generate-totp', secret),
  openLoginAndFill: (itemId) => ipcRenderer.invoke('app:open-login-and-fill', itemId),
  clearSensitiveClipboard: () => ipcRenderer.invoke('app:clear-sensitive-clipboard'),
  readClipboardImage: () => ipcRenderer.invoke('app:read-clipboard-image'),
  getAutoLock: () => ipcRenderer.invoke('app:get-auto-lock'),
  setAutoLock: (minutes) => ipcRenderer.invoke('app:set-auto-lock', minutes),
  copyToClipboard: (text, isSensitive = false) => ipcRenderer.invoke('app:copy-clipboard', text, isSensitive),
  notifyActivity: () => ipcRenderer.send('app:activity'),
  windowAction: (action) => ipcRenderer.send('app:window-action', action),
  onVaultLocked: (callback) => {
    const listener = (_event, reason) => callback(reason);
    ipcRenderer.on('vault:locked', listener);
    return () => ipcRenderer.removeListener('vault:locked', listener);
  },
  onClipboardState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('clipboard:state', listener);
    return () => ipcRenderer.removeListener('clipboard:state', listener);
  }
});
