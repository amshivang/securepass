/**
 * SecurePass Analyzer Engine - Pure Mathematical & Password Security Logic
 * Headless module compatible with Node.js test runners and browser scripts.
 */

const STRENGTH_THRESHOLDS = {
  medium: 6,
  strong: 11
};

const COMMON_PASSWORDS = new Set([
  'password', '123456', '12345678', 'qwerty', 'admin', 'welcome', 'letmein',
  'football', 'monkey', 'iloveyou', 'starwars', 'dragon', 'login', 'princess'
]);

function calculateShannonEntropy(str) {
  if (!str) return 0;
  const len = str.length;
  const freq = {};
  for (const ch of str) freq[ch] = (freq[ch] || 0) + 1;
  let entropy = 0;
  for (const ch in freq) {
    const p = freq[ch] / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function evaluatePasswordScore(pwd) {
  if (!pwd) return 0;
  let score = 0;
  if (pwd.length >= 8) score += 2;
  if (pwd.length >= 12) score += 3;
  if (pwd.length >= 16) score += 2;
  if (/[a-z]/.test(pwd)) score += 1;
  if (/[A-Z]/.test(pwd)) score += 2;
  if (/[0-9]/.test(pwd)) score += 2;
  if (/[^a-zA-Z0-9]/.test(pwd)) score += 3;
  return Math.min(15, score);
}

function getPasswordTier(score) {
  if (score >= STRENGTH_THRESHOLDS.strong) return 'strong';
  if (score >= STRENGTH_THRESHOLDS.medium) return 'medium';
  return 'weak';
}

function estimateCrackTime(pwd) {
  if (!pwd) return 'Instant';
  const len = pwd.length;
  let pool = 0;
  if (/[a-z]/.test(pwd)) pool += 26;
  if (/[A-Z]/.test(pwd)) pool += 26;
  if (/[0-9]/.test(pwd)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pwd)) pool += 33;
  if (pool === 0) pool = 1;

  const combinations = Math.pow(pool, len);
  const guessesPerSec = 1e11; // 100 billion/sec (hashcat cluster)
  const seconds = combinations / (2 * guessesPerSec);

  if (seconds < 1) return 'Instant (< 1 sec)';
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} hours`;
  if (seconds < 31536000) return `${Math.round(seconds / 86400)} days`;
  if (seconds < 3153600000) return `${Math.round(seconds / 31536000)} years`;
  if (seconds < 315360000000) return `${Math.round(seconds / 3153600000)} centuries`;
  return 'Trillions of years';
}

function isCommonPassword(pwd) {
  if (!pwd || typeof pwd !== 'string') return false;
  return COMMON_PASSWORDS.has(pwd.toLowerCase()) || /^(.)\1+$/.test(pwd);
}

function getPasswordAdvice(pwd) {
  const advice = [];
  if (!pwd || typeof pwd !== 'string') return advice;
  if (pwd.length < 12) advice.push('Increase length to at least 14–16 characters.');
  if (!/[A-Z]/.test(pwd)) advice.push('Add uppercase letters (A–Z).');
  if (!/[a-z]/.test(pwd)) advice.push('Add lowercase letters (a–z).');
  if (!/[0-9]/.test(pwd)) advice.push('Include numerical digits (0–9).');
  if (!/[^a-zA-Z0-9]/.test(pwd)) advice.push('Add special symbols (!@#$%^&*).');
  return advice;
}

function analyzePasswordDetails(pwd) {
  if (!pwd) return null;
  const entropy = calculateShannonEntropy(pwd);
  const score = evaluatePasswordScore(pwd);
  const isCommon = isCommonPassword(pwd);
  const tier = isCommon ? 'weak' : getPasswordTier(score);
  const label = tier === 'strong' ? 'Strong' : tier === 'medium' ? 'Medium' : 'Weak';
  const pct = Math.round((score / 15) * 100);
  const advice = isCommon ? [] : getPasswordAdvice(pwd);
  const crackTime = estimateCrackTime(pwd);
  return { entropy, score, pct, isCommon, tier, label, advice, crackTime };
}

function defaultRandomUint32() {
  const value = new Uint32Array(1);
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(value);
    return value[0];
  }
  const nodeCrypto = require('crypto');
  return nodeCrypto.randomBytes(4).readUInt32BE(0);
}

function generateConfigurablePassword({
  length = 20,
  upper = true,
  lower = true,
  digits = true,
  symbols = true,
  avoidAmbiguous = false
} = {}, randomUint32 = defaultRandomUint32) {
  let upperChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let lowerChars = 'abcdefghijklmnopqrstuvwxyz';
  let digitChars = '0123456789';
  let symbolChars = '!@#$%^&*()_+-=[]{}|;:,.<>?';

  if (avoidAmbiguous) {
    upperChars = upperChars.replace(/[IO]/g, '');
    lowerChars = lowerChars.replace(/[lo]/g, '');
    digitChars = digitChars.replace(/[01]/g, '');
  }

  const pools = [];
  if (upper) pools.push(upperChars);
  if (lower) pools.push(lowerChars);
  if (digits) pools.push(digitChars);
  if (symbols) pools.push(symbolChars);
  if (pools.length === 0) pools.push(lowerChars, digitChars);

  const charset = pools.join('');
  const safeLength = Math.max(8, Math.min(64, Number.isFinite(length) ? Math.floor(length) : 20));
  const randomIndex = maxExclusive => {
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    let value;
    do {
      value = randomUint32() >>> 0;
    } while (value >= limit);
    return value % maxExclusive;
  };

  const resultChars = pools.slice(0, safeLength).map(pool => pool[randomIndex(pool.length)]);
  while (resultChars.length < safeLength) resultChars.push(charset[randomIndex(charset.length)]);
  for (let i = resultChars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [resultChars[i], resultChars[j]] = [resultChars[j], resultChars[i]];
  }
  return resultChars.join('');
}

function summarizeVaultSecurity(items = []) {
  const list = Array.isArray(items) ? items : [];
  const credentials = list.filter(item => item && item.category !== 'Secure Notes' && item.password);
  const weak = credentials.filter(item => {
    const details = analyzePasswordDetails(item.password);
    return !details || details.tier === 'weak';
  }).length;
  const counts = new Map();
  for (const item of credentials) {
    counts.set(item.password, (counts.get(item.password) || 0) + 1);
  }
  const reused = credentials.filter(item => counts.get(item.password) > 1).length;
  return { total: list.length, weak, reused };
}

function parseHibpRangeResponse(text, suffix) {
  if (typeof text !== 'string' || typeof suffix !== 'string' || !suffix) return 0;
  const target = suffix.toUpperCase();
  for (const line of text.split(/\r?\n/)) {
    const [hashPart, count] = line.trim().split(':');
    if (hashPart && hashPart.toUpperCase() === target) {
      const parsed = parseInt(count, 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
  }
  return 0;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    STRENGTH_THRESHOLDS,
    COMMON_PASSWORDS,
    calculateShannonEntropy,
    evaluatePasswordScore,
    getPasswordTier,
    estimateCrackTime,
    isCommonPassword,
    getPasswordAdvice,
    analyzePasswordDetails,
    generateConfigurablePassword,
    summarizeVaultSecurity,
    parseHibpRangeResponse
  };
}
if (typeof window !== 'undefined') {
  window.STRENGTH_THRESHOLDS = STRENGTH_THRESHOLDS;
  window.calculateShannonEntropy = calculateShannonEntropy;
  window.evaluatePasswordScore = evaluatePasswordScore;
  window.getPasswordTier = getPasswordTier;
  window.estimateCrackTime = estimateCrackTime;
  window.isCommonPassword = isCommonPassword;
  window.getPasswordAdvice = getPasswordAdvice;
  window.analyzePasswordDetails = analyzePasswordDetails;
  window.generateConfigurablePassword = generateConfigurablePassword;
  window.summarizeVaultSecurity = summarizeVaultSecurity;
  window.parseHibpRangeResponse = parseHibpRangeResponse;
}
