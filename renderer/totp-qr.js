/**
 * SecurePass 2FA QR Code Decoder & otpauth:// URI Extractor
 * Pure local offline logic (zero network calls). Works in Node.js tests and browser/Electron renderer.
 */

const sharedRules = (typeof window !== 'undefined' && window.SecurePassRules)
  ? window.SecurePassRules
  : (typeof require === 'function' ? require('./shared-rules') : {});

const BASE32_ALPHABET_RE = /^[A-Z2-7]{8,}$/;
const PLAIN_BASE32_TOKEN_RE = /^(?:[A-Za-z2-7-]{16,}={0,6}|(?:[A-Za-z2-7]{4}\s+){3,}[A-Za-z2-7]{4}={0,6})$/;
const MAX_SECRET_LENGTH = sharedRules.MAX_TOTP_SECRET_LENGTH || 512;
const MAX_QR_IMAGE_BYTES = sharedRules.MAX_QR_IMAGE_BYTES || 15 * 1024 * 1024;
const MAX_QR_DIMENSION = 8000;
const QUIET_ZONE_PX = 32;

function getJsQR() {
  if (typeof window !== 'undefined' && typeof window.jsQR === 'function') {
    return window.jsQR;
  }
  if (typeof require === 'function') {
    return require('jsqr');
  }
  return null;
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch (_err) {
    return value;
  }
}

function normalizeBase32Secret(rawSecret) {
  if (typeof rawSecret !== 'string') return null;
  const cleaned = rawSecret.trim().toUpperCase().replace(/[\s=-]/g, '');
  if (cleaned.length < 8 || cleaned.length > MAX_SECRET_LENGTH) return null;
  if (!BASE32_ALPHABET_RE.test(cleaned)) return null;
  return cleaned;
}

function isValidTotpText(rawText) {
  return typeof rawText === 'string' && /^\s*otpauth(?:-migration)?:\/\//i.test(rawText);
}

/**
 * Extract only the Base32 TOTP secret from an otpauth://totp/... URI or plain Base32 string.
 * Returns structured { ok: true, secret } or { ok: false, reason }.
 */
function importTotpFromText(rawText) {
  if (typeof rawText !== 'string') return { ok: false, reason: 'empty' };
  const trimmed = rawText.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    if (!/^otpauth:\/\/totp\//i.test(trimmed)) {
      return { ok: false, reason: 'not-totp' };
    }

    const queryStart = trimmed.indexOf('?');
    if (queryStart === -1) return { ok: false, reason: 'missing-secret' };
    const hashIndex = trimmed.indexOf('#', queryStart);
    const queryString = hashIndex === -1
      ? trimmed.slice(queryStart + 1)
      : trimmed.slice(queryStart + 1, hashIndex);

    let foundSecretParam = false;
    for (const pair of queryString.split('&')) {
      if (!pair) continue;
      const eqIndex = pair.indexOf('=');
      if (eqIndex === -1) continue;
      const key = safeDecodeURIComponent(pair.slice(0, eqIndex)).trim().toLowerCase();
      if (key !== 'secret') continue;
      foundSecretParam = true;
      const decodedValue = safeDecodeURIComponent(pair.slice(eqIndex + 1));
      const normalized = normalizeBase32Secret(decodedValue);
      return normalized ? { ok: true, secret: normalized } : { ok: false, reason: 'invalid-base32' };
    }

    return { ok: false, reason: foundSecretParam ? 'invalid-base32' : 'missing-secret' };
  }

  // Allow direct Base32 QR codes without otpauth:// only when shaped like a secret token or 4-char groups.
  if (!PLAIN_BASE32_TOKEN_RE.test(trimmed)) return { ok: false, reason: 'invalid-base32' };
  const normalized = normalizeBase32Secret(trimmed);
  return normalized && normalized.length >= 16
    ? { ok: true, secret: normalized }
    : { ok: false, reason: 'invalid-base32' };
}

function extractTotpSecret(rawText) {
  const result = importTotpFromText(rawText);
  return result.ok ? result.secret : null;
}

function decodeTotpFromImageData(rgbaData, width, height, qrDecoder = getJsQR()) {
  if (!rgbaData || !Number.isFinite(width) || !Number.isFinite(height)) {
    return { ok: false, reason: 'unreadable' };
  }
  if (width <= 0 || height <= 0 || width > MAX_QR_DIMENSION || height > MAX_QR_DIMENSION) {
    return { ok: false, reason: 'oversized' };
  }
  if (rgbaData.length < width * height * 4) {
    return { ok: false, reason: 'unreadable' };
  }
  if (!qrDecoder) return { ok: false, reason: 'decoder-unavailable' };

  const decoded = qrDecoder(rgbaData, width, height, {
    inversionAttempts: 'attemptBoth'
  });
  if (!decoded || typeof decoded.data !== 'string') {
    return { ok: false, reason: 'no-qr' };
  }

  return importTotpFromText(decoded.data);
}

function decodeTotpSecretFromImageData(rgbaData, width, height) {
  const result = decodeTotpFromImageData(rgbaData, width, height);
  return result.ok ? result.secret : null;
}

function tryDecodeBitmapPass(bitmap, { bgColor, targetMaxDim, smoothing }) {
  const maxSide = Math.max(bitmap.width, bitmap.height);
  const scale = targetMaxDim ? targetMaxDim / maxSide : Math.min(1, 1200 / maxSide);
  const drawW = Math.max(1, Math.round(bitmap.width * scale));
  const drawH = Math.max(1, Math.round(bitmap.height * scale));
  const canvasW = drawW + QUIET_ZONE_PX * 2;
  const canvasH = drawH + QUIET_ZONE_PX * 2;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { ok: false, reason: 'unreadable' };

  ctx.imageSmoothingEnabled = smoothing;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvasW, canvasH);
  ctx.drawImage(bitmap, QUIET_ZONE_PX, QUIET_ZONE_PX, drawW, drawH);

  const imageData = ctx.getImageData(0, 0, canvasW, canvasH);
  try {
    return decodeTotpFromImageData(imageData.data, canvasW, canvasH);
  } finally {
    imageData.data.fill(0);
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function importTotpFromBlob(blob, options = {}) {
  if (!blob || typeof blob.size !== 'number' || blob.size <= 0) {
    return { ok: false, reason: 'empty' };
  }
  if (blob.size > MAX_QR_IMAGE_BYTES) {
    return { ok: false, reason: 'oversized' };
  }

  const decodeBitmap = options.decodeBitmap || (async target => {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
      return null;
    }
    return createImageBitmap(target);
  });
  const decodePass = options.decodePass || tryDecodeBitmapPass;

  let bitmap = null;
  try {
    bitmap = await decodeBitmap(blob);
    if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) {
      return { ok: false, reason: 'unreadable' };
    }
    if (bitmap.width > MAX_QR_DIMENSION || bitmap.height > MAX_QR_DIMENSION) {
      return { ok: false, reason: 'oversized' };
    }

    const passes = [{ bgColor: '#ffffff', targetMaxDim: null, smoothing: true }];
    if (Math.max(bitmap.width, bitmap.height) < 360) {
      passes.push({ bgColor: '#ffffff', targetMaxDim: 480, smoothing: false });
    }
    passes.push({ bgColor: '#000000', targetMaxDim: null, smoothing: true });

    let lastFailure = { ok: false, reason: 'no-qr' };
    for (const pass of passes) {
      const outcome = decodePass(bitmap, pass);
      if (outcome && outcome.ok) return outcome;
      if (outcome && outcome.reason && outcome.reason !== 'no-qr') {
        lastFailure = outcome;
      }
    }
    return lastFailure;
  } catch (_err) {
    return { ok: false, reason: 'unreadable' };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

async function decodeTotpSecretFromBlob(blob, options) {
  const result = await importTotpFromBlob(blob, options);
  return result.ok ? result.secret : null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isValidTotpText,
    importTotpFromText,
    extractTotpSecret,
    decodeTotpFromImageData,
    decodeTotpSecretFromImageData,
    importTotpFromBlob,
    decodeTotpSecretFromBlob
  };
}
if (typeof window !== 'undefined') {
  window.isValidTotpText = isValidTotpText;
  window.importTotpFromText = importTotpFromText;
  window.extractTotpSecret = extractTotpSecret;
  window.decodeTotpFromImageData = decodeTotpFromImageData;
  window.decodeTotpSecretFromImageData = decodeTotpSecretFromImageData;
  window.importTotpFromBlob = importTotpFromBlob;
  window.decodeTotpSecretFromBlob = decodeTotpSecretFromBlob;
}
