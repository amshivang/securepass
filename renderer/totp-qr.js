/**
 * SecurePass 2FA QR Code Decoder & otpauth:// URI Extractor
 * Pure local offline logic (zero network calls). Works in Node.js tests and browser/Electron renderer.
 */

const BASE32_ALPHABET_RE = /^[A-Z2-7]{8,}$/;
const PLAIN_BASE32_TOKEN_RE = /^(?:[A-Za-z2-7-]{16,}={0,6}|(?:[A-Za-z2-7]{4}\s+){3,}[A-Za-z2-7]{4}={0,6})$/;
const MAX_SECRET_LENGTH = 512;
const MAX_QR_IMAGE_BYTES = 15 * 1024 * 1024;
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

/**
 * Extract only the Base32 TOTP secret from an otpauth://totp/... URI or plain Base32 string.
 * Ignores issuer, account label, algorithm, digits, and period. Returns null if invalid.
 */
function extractTotpSecret(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    if (!/^otpauth:\/\/totp\//i.test(trimmed)) {
      return null;
    }

    const queryStart = trimmed.indexOf('?');
    if (queryStart === -1) return null;
    const hashIndex = trimmed.indexOf('#', queryStart);
    const queryString = hashIndex === -1
      ? trimmed.slice(queryStart + 1)
      : trimmed.slice(queryStart + 1, hashIndex);

    for (const pair of queryString.split('&')) {
      if (!pair) continue;
      const eqIndex = pair.indexOf('=');
      if (eqIndex === -1) continue;
      const key = safeDecodeURIComponent(pair.slice(0, eqIndex)).trim().toLowerCase();
      if (key !== 'secret') continue;
      const decodedValue = safeDecodeURIComponent(pair.slice(eqIndex + 1));
      return normalizeBase32Secret(decodedValue);
    }

    return null;
  }

  // Allow direct Base32 QR codes without otpauth:// only when shaped like a secret token or 4-char groups.
  if (!PLAIN_BASE32_TOKEN_RE.test(trimmed)) return null;
  const normalized = normalizeBase32Secret(trimmed);
  return normalized && normalized.length >= 16 ? normalized : null;
}

/**
 * Decode a QR code from raw RGBA pixel data and extract its TOTP Base32 secret.
 */
function decodeTotpSecretFromImageData(rgbaData, width, height) {
  if (!rgbaData || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0 || width > MAX_QR_DIMENSION || height > MAX_QR_DIMENSION) return null;
  if (rgbaData.length < width * height * 4) return null;

  const qrDecoder = getJsQR();
  if (!qrDecoder) return null;

  const decoded = qrDecoder(rgbaData, width, height, {
    inversionAttempts: 'attemptBoth'
  });
  if (!decoded || typeof decoded.data !== 'string') return null;

  return extractTotpSecret(decoded.data);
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
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = smoothing;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvasW, canvasH);
  ctx.drawImage(bitmap, QUIET_ZONE_PX, QUIET_ZONE_PX, drawW, drawH);

  const imageData = ctx.getImageData(0, 0, canvasW, canvasH);
  try {
    return decodeTotpSecretFromImageData(imageData.data, canvasW, canvasH);
  } finally {
    imageData.data.fill(0);
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Decode a 2FA QR image Blob / File locally using an offscreen canvas and jsQR.
 * Returns the Base32 secret string, or null if the image is unreadable or not a valid 2FA QR.
 */
async function decodeTotpSecretFromBlob(blob) {
  if (!blob || typeof blob.size !== 'number' || blob.size <= 0 || blob.size > MAX_QR_IMAGE_BYTES) {
    return null;
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return null;
  }

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob);
    if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0 ||
        bitmap.width > MAX_QR_DIMENSION || bitmap.height > MAX_QR_DIMENSION) {
      return null;
    }

    const passes = [{ bgColor: '#ffffff', targetMaxDim: null, smoothing: true }];
    if (Math.max(bitmap.width, bitmap.height) < 360) {
      passes.push({ bgColor: '#ffffff', targetMaxDim: 480, smoothing: false });
    }
    passes.push({ bgColor: '#000000', targetMaxDim: null, smoothing: true });

    for (const pass of passes) {
      const secret = tryDecodeBitmapPass(bitmap, pass);
      if (secret) return secret;
    }
    return null;
  } catch (_err) {
    return null;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    extractTotpSecret,
    decodeTotpSecretFromImageData,
    decodeTotpSecretFromBlob
  };
}
if (typeof window !== 'undefined') {
  window.extractTotpSecret = extractTotpSecret;
  window.decodeTotpSecretFromImageData = decodeTotpSecretFromImageData;
  window.decodeTotpSecretFromBlob = decodeTotpSecretFromBlob;
}
