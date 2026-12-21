const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { writeAtomicFile } = require('../atomic-file');
const { ClipboardManager } = require('../clipboard-manager');
const { registerIpcHandlers } = require('../ipc-handlers');
const { isTrustedFrame } = require('../security-utils');

async function testWriteAtomicFile() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'securepass-atomic-'));
  try {
    const targetFile = path.join(tmpDir, 'nested', 'state.json');
    writeAtomicFile(targetFile, '{"ok":true}');
    assert.strictEqual(fs.readFileSync(targetFile, 'utf8'), '{"ok":true}');
    assert.strictEqual(fs.existsSync(`${targetFile}.tmp`), false, 'Temporary sibling must be renamed away');

    // Overwrite safely
    writeAtomicFile(targetFile, '{"ok":2}');
    assert.strictEqual(fs.readFileSync(targetFile, 'utf8'), '{"ok":2}');

    // Reject non-file temporary entry (directory in place of .tmp)
    fs.mkdirSync(`${targetFile}.tmp`);
    assert.throws(() => writeAtomicFile(targetFile, '{"ok":3}'), /Unsafe temporary file/);
    assert.strictEqual(fs.readFileSync(targetFile, 'utf8'), '{"ok":2}', 'Existing target must remain untouched');
    fs.rmdirSync(`${targetFile}.tmp`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testClipboardManager() {
  let clipText = '';
  let nowMs = 1000;
  let nextTimerId = 1;
  const timers = new Map();
  const stateEvents = [];
  let clipboardItems = [];

  const fakeClipboard = {
    async readText() { return clipText; },
    async writeText(val) { clipText = val; },
    clear() { clipText = ''; },
    async read() { return clipboardItems; }
  };

  const manager = new ClipboardManager({
    clipboard: fakeClipboard,
    now: () => nowMs,
    setTimeoutFn: (fn, delay) => {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeoutFn: id => { timers.delete(id); },
    onStateChange: state => stateEvents.push(state)
  });

  // Sensitive copy schedules 30s auto-clear and emits expiry
  const res1 = await manager.copy('MySecret!1', true);
  assert.strictEqual(clipText, 'MySecret!1');
  assert.strictEqual(res1.expiresAt, 31000);
  assert.strictEqual(manager.hasPendingSensitive(), true);
  assert.strictEqual(timers.size, 1);
  assert.deepStrictEqual(stateEvents[stateEvents.length - 1], { expiresAt: 31000 });

  // Non-sensitive copy cancels pending sensitive wipe and emits { expiresAt: 0 }
  const res2 = await manager.copy('alice@example.com', false);
  assert.strictEqual(clipText, 'alice@example.com');
  assert.strictEqual(res2.expiresAt, 0);
  assert.strictEqual(manager.hasPendingSensitive(), false);
  assert.strictEqual(timers.size, 0);
  assert.deepStrictEqual(stateEvents[stateEvents.length - 1], { expiresAt: 0 });

  // Timer firing wipes clipboard only if contents still match the sensitive value
  await manager.copy('SecretTwo!2', true);
  const timerEntry = Array.from(timers.values())[0];
  clipText = 'copied-elsewhere';
  timerEntry.fn();
  await Promise.resolve();
  assert.strictEqual(clipText, 'copied-elsewhere', 'Must not wipe unrelated clipboard contents');

  await manager.copy('SecretThree!3', true);
  const timerEntry2 = Array.from(timers.values())[0];
  timerEntry2.fn();
  await Promise.resolve();
  await Promise.resolve();
  assert.strictEqual(clipText, '', 'Must wipe matching sensitive text after timeout');

  // Invalid clipboard text rejected
  await assert.rejects(() => manager.copy('a'.repeat(20001), false), /Invalid clipboard text/);

  // Oversized image item should continue loop to a valid image item
  const validBytes = new Uint8Array([1, 2, 3, 4]);
  clipboardItems = [
    {
      types: ['image/png'],
      async getType() {
        return { size: 16 * 1024 * 1024, async arrayBuffer() { return new ArrayBuffer(16 * 1024 * 1024); } };
      }
    },
    {
      types: ['image/jpeg'],
      async getType() {
        return { size: validBytes.byteLength, async arrayBuffer() { return validBytes.buffer; } };
      }
    }
  ];
  const imgRes = await manager.readImage();
  assert.strictEqual(imgRes.mimeType, 'image/jpeg');
  assert.deepStrictEqual(Array.from(imgRes.buffer), [1, 2, 3, 4]);

  // file:// URL validation: reject UNC, non-image extension, and symlinks; infer MIME by extension
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'securepass-clip-'));
  try {
    const jpgPath = path.join(tmpDir, 'qr.JPG');
    const txtPath = path.join(tmpDir, 'note.txt');
    fs.writeFileSync(jpgPath, Buffer.from([10, 20, 30]));
    fs.writeFileSync(txtPath, 'hello');

    assert.strictEqual(manager.readLocalImageFile('file://server/share/qr.png'), null);
    assert.strictEqual(manager.readLocalImageFile(pathToFileURL(txtPath).href), null);

    const localJpg = manager.readLocalImageFile(pathToFileURL(jpgPath).href);
    assert.ok(localJpg);
    assert.strictEqual(localJpg.mimeType, 'image/jpeg');
    assert.deepStrictEqual(Array.from(localJpg.buffer), [10, 20, 30]);

    const fakeFs = {
      lstatSync: () => ({ isFile: () => false, size: 10 }),
      readFileSync: () => { throw new Error('Should not read non-regular file'); }
    };
    const symlinkSafeManager = new ClipboardManager({ clipboard: fakeClipboard, fsModule: fakeFs });
    assert.strictEqual(symlinkSafeManager.readLocalImageFile(pathToFileURL(jpgPath).href), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testIpcHandlersAndTrust() {
  const handles = new Map();
  const listeners = new Map();
  const fakeIpcMain = {
    handle: (channel, fn) => handles.set(channel, fn),
    on: (channel, fn) => listeners.set(channel, fn)
  };

  let activityCount = 0;
  let prefWrites = [];
  let autoLockMinutes = 15;
  let focused = true;
  let trusted = true;
  const fakeVault = {
    isUnlocked: false,
    exists: () => true,
    initialize: () => { fakeVault.isUnlocked = true; return { success: true }; },
    unlock: () => { fakeVault.isUnlocked = true; },
    lock: () => { fakeVault.isUnlocked = false; },
    reset: () => ({ success: true }),
    getItems: () => []
  };
  const fakeAutoLock = {
    getMinutes: () => autoLockMinutes,
    setMinutes: m => { autoLockMinutes = m; },
    recordActivity: () => { activityCount += 1; }
  };
  const fakeClipboardManager = {
    clearSensitive: async () => {},
    readImage: async () => ({ buffer: null }),
    copy: async () => ({ success: true, expiresAt: 0 })
  };
  const fakeWindow = {
    isDestroyed: () => false,
    isFocused: () => focused,
    webContents: { mainFrame: { url: pathToFileURL('/app/renderer/index.html').href } }
  };

  // Validate isTrustedFrame directly
  assert.strictEqual(
    isTrustedFrame({ sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame }, fakeWindow, '/app/renderer/index.html'),
    true
  );
  assert.strictEqual(
    isTrustedFrame({ sender: {}, senderFrame: fakeWindow.webContents.mainFrame }, fakeWindow, '/app/renderer/index.html'),
    false
  );
  assert.strictEqual(
    isTrustedFrame({ sender: fakeWindow.webContents, senderFrame: { url: 'https://evil.example' } }, fakeWindow, '/app/renderer/index.html'),
    false
  );

  registerIpcHandlers({
    ipcMain: fakeIpcMain,
    vault: fakeVault,
    autoLock: fakeAutoLock,
    clipboardManager: fakeClipboardManager,
    loginBrowser: { open: async () => ({ success: true }) },
    getMainWindow: () => fakeWindow,
    isTrustedEvent: () => trusted,
    writePreferences: mins => prefWrites.push(mins),
    generateTOTP: () => ({ code: '123456', remainingSeconds: 30 }),
    lockSession: async () => { fakeVault.lock(); return { success: true }; }
  });

  // Dead channel removed
  assert.strictEqual(handles.has('vault:export-backup'), false, 'Dead vault:export-backup channel must be removed');

  // Untrusted sender rejected
  trusted = false;
  assert.deepStrictEqual(await handles.get('vault:check-exists')({}), { error: 'Untrusted request.' });
  trusted = true;

  // app:set-auto-lock requires unlocked vault
  assert.deepStrictEqual(await handles.get('app:set-auto-lock')({}, 5), { error: 'Vault is locked.' });
  assert.deepStrictEqual(prefWrites, []);

  // Unlock and verify validate-before-write on app:set-auto-lock
  await handles.get('vault:unlock')({}, 'pw');
  assert.strictEqual(activityCount, 1);
  const badRes = await handles.get('app:set-auto-lock')({}, 999);
  assert.match(badRes.error, /Invalid auto-lock interval/);
  assert.deepStrictEqual(prefWrites, [], 'Invalid interval must NOT write preferences');
  assert.strictEqual(autoLockMinutes, 15);

  const goodRes = await handles.get('app:set-auto-lock')({}, 5);
  assert.deepStrictEqual(goodRes, { success: true });
  assert.deepStrictEqual(prefWrites, [5]);
  assert.strictEqual(autoLockMinutes, 5);
  assert.strictEqual(activityCount, 2);

  // Background TOTP polling must NOT reset inactivity timer
  const totpRes = await handles.get('vault:generate-totp')({}, 'JBSWY3DPEHPK3PXP');
  assert.deepStrictEqual(totpRes, { code: '123456', remainingSeconds: 30 });
  assert.strictEqual(activityCount, 2, 'vault:generate-totp must not touch auto-lock activity');

  // app:activity only counts when window is focused
  focused = false;
  listeners.get('app:activity')({});
  assert.strictEqual(activityCount, 2);
  focused = true;
  listeners.get('app:activity')({});
  assert.strictEqual(activityCount, 3);
}

(async () => {
  await testWriteAtomicFile();
  await testClipboardManager();
  await testIpcHandlersAndTrust();
  console.log('✓ All atomic-file, ClipboardManager, and IPC handler tests passed.');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
