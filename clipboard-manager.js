/**
 * SecurePass Clipboard & Image Import Manager
 * Sole owner of sensitive 30s clipboard auto-clear state, expiry notifications,
 * and validated local image reading from Electron's async Clipboard API.
 */

const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const {
  CLIPBOARD_CLEAR_MS,
  MAX_CLIPBOARD_TEXT_LENGTH,
  MAX_QR_IMAGE_BYTES,
  CLIPBOARD_IMAGE_MIME_BY_EXT
} = require('./renderer/shared-rules');

class ClipboardManager {
  constructor({
    clipboard,
    fsModule = fs,
    now = () => Date.now(),
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    onStateChange = () => {}
  }) {
    this.clipboard = clipboard;
    this.fs = fsModule;
    this.now = now;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.onStateChange = onStateChange;
    this.lastSensitiveCopied = null;
    this.clipboardTimeout = null;
    this.expiresAt = 0;
  }

  _emitState() {
    this.onStateChange(this.getState());
  }

  _cancelTimer() {
    if (this.clipboardTimeout) {
      this.clearTimeoutFn(this.clipboardTimeout);
      this.clipboardTimeout = null;
    }
    this.lastSensitiveCopied = null;
    this.expiresAt = 0;
  }

  getState() {
    return { expiresAt: this.expiresAt };
  }

  hasPendingSensitive() {
    return this.lastSensitiveCopied !== null;
  }

  async clearSensitive() {
    const sensitive = this.lastSensitiveCopied;
    const hadState = this.expiresAt > 0 || sensitive !== null;
    this._cancelTimer();
    if (hadState) this._emitState();
    if (sensitive === null) return;
    try {
      const current = await this.clipboard.readText();
      if (current === sensitive) this.clipboard.clear();
    } catch (_err) {
      // Best-effort clipboard wipe.
    }
  }

  async copy(text, isSensitive = false) {
    if (typeof text !== 'string' || text.length > MAX_CLIPBOARD_TEXT_LENGTH) {
      throw new Error('Invalid clipboard text.');
    }
    await this.clearSensitive();
    await this.clipboard.writeText(text);
    if (isSensitive && text) {
      this.lastSensitiveCopied = text;
      this.expiresAt = this.now() + CLIPBOARD_CLEAR_MS;
      this.clipboardTimeout = this.setTimeoutFn(() => {
        this.clearSensitive();
      }, CLIPBOARD_CLEAR_MS);
      this._emitState();
    }
    return { success: true, expiresAt: this.expiresAt };
  }

  readLocalImageFile(fileUrlText) {
    const firstUri = String(fileUrlText || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(line => line && !line.startsWith('#'));
    if (!firstUri || !firstUri.toLowerCase().startsWith('file://')) return null;

    const decodedPath = fileURLToPath(firstUri);
    if (!decodedPath || /^\\\\/.test(decodedPath)) return null;

    const mimeType = CLIPBOARD_IMAGE_MIME_BY_EXT[path.extname(decodedPath).toLowerCase()];
    if (!mimeType) return null;

    const stat = this.fs.lstatSync(decodedPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_QR_IMAGE_BYTES) return null;

    const bytes = this.fs.readFileSync(decodedPath);
    if (!bytes || bytes.length <= 0 || bytes.length > MAX_QR_IMAGE_BYTES) return null;
    return { buffer: new Uint8Array(bytes), mimeType };
  }

  async readImage() {
    try {
      const items = await this.clipboard.read();
      for (const item of items) {
        if (!item || !Array.isArray(item.types)) continue;
        const imageMime = item.types.find(type => type.startsWith('image/'));
        if (imageMime) {
          const blob = await item.getType(imageMime);
          if (blob && blob.size > 0 && blob.size <= MAX_QR_IMAGE_BYTES) {
            const arrayBuffer = await blob.arrayBuffer();
            if (arrayBuffer && arrayBuffer.byteLength > 0 && arrayBuffer.byteLength <= MAX_QR_IMAGE_BYTES) {
              return { buffer: new Uint8Array(arrayBuffer), mimeType: imageMime };
            }
          }
          continue;
        }
        if (item.types.includes('text/uri-list')) {
          const uriBlob = await item.getType('text/uri-list');
          const uriText = await uriBlob.text();
          const localImage = this.readLocalImageFile(uriText);
          if (localImage) return localImage;
        }
      }
    } catch (_err) {
      // Treat unreadable or non-image clipboard entries cleanly as invalid image.
    }
    return { buffer: null };
  }
}

module.exports = { ClipboardManager };
