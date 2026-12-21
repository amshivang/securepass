/**
 * SecurePass Shared Rules & Pure Validation Helpers
 * Works identically in Node.js main process/tests and sandboxed Electron renderer scripts.
 */

(function initSharedRules() {
  const AUTO_LOCK_VALUES = [0, 1, 5, 15, 30, 60];
  const DEFAULT_AUTO_LOCK_MINUTES = 15;
  const CLIPBOARD_CLEAR_MS = 30000;
  const MAX_CLIPBOARD_TEXT_LENGTH = 20000;
  const MAX_QR_IMAGE_BYTES = 15 * 1024 * 1024;
  const MAX_TOTP_SECRET_LENGTH = 512;
  const CLIPBOARD_IMAGE_MIME_BY_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.gif': 'image/gif'
  };

  function getSafeWebUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
      return url.toString();
    } catch (_error) {
      return null;
    }
  }

  function getSafeHttpsUrl(value) {
    const safeUrl = getSafeWebUrl(value);
    return safeUrl && new URL(safeUrl).protocol === 'https:' ? safeUrl : null;
  }

  function classifyBackupPayload(content) {
    if (typeof content !== 'string' || !content.trim()) {
      return { kind: 'invalid' };
    }
    try {
      const parsed = JSON.parse(content);
      const isEncrypted = Boolean(parsed && parsed.salt && parsed.iv && parsed.tag && parsed.data);
      const isPlaintext = Boolean(parsed && Array.isArray(parsed.items));
      if (isEncrypted) return { kind: 'encrypted' };
      if (isPlaintext) return { kind: 'plaintext' };
      return { kind: 'invalid' };
    } catch (_error) {
      return { kind: 'invalid-json' };
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      AUTO_LOCK_VALUES,
      DEFAULT_AUTO_LOCK_MINUTES,
      CLIPBOARD_CLEAR_MS,
      MAX_CLIPBOARD_TEXT_LENGTH,
      MAX_QR_IMAGE_BYTES,
      MAX_TOTP_SECRET_LENGTH,
      CLIPBOARD_IMAGE_MIME_BY_EXT,
      getSafeWebUrl,
      getSafeHttpsUrl,
      classifyBackupPayload
    };
  }
  if (typeof window !== 'undefined') {
    window.SecurePassRules = {
      AUTO_LOCK_VALUES,
      DEFAULT_AUTO_LOCK_MINUTES,
      CLIPBOARD_CLEAR_MS,
      MAX_CLIPBOARD_TEXT_LENGTH,
      MAX_QR_IMAGE_BYTES,
      MAX_TOTP_SECRET_LENGTH,
      getSafeWebUrl,
      getSafeHttpsUrl,
      classifyBackupPayload
    };
  }
})();
