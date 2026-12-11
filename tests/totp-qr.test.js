const assert = require('assert');
const {
  extractTotpSecret,
  decodeTotpSecretFromImageData
} = require('../renderer/totp-qr');

console.log('Testing TOTP QR URI Parser & Image Decoder...');

// 1. Standard otpauth://totp URI with all parameters
assert.strictEqual(
  extractTotpSecret('otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA1&digits=6&period=30'),
  'JBSWY3DPEHPK3PXP',
  'Should extract secret from standard otpauth://totp URI'
);

// 2. Real-world label containing spaces and slashes (timestamp style label)
assert.strictEqual(
  extractTotpSecret('otpauth://totp/DemoService:11/12/2026 01 32 34 PM?secret=MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U&issuer=DemoService'),
  'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U',
  'Should extract secret when otpauth label contains spaces and slashes'
);

// 3. Secret parameter at the end (no trailing &), or after other params
assert.strictEqual(
  extractTotpSecret('otpauth://totp/GitHub:octocat?issuer=GitHub&secret=JBSWY3DPEHPK3PXP'),
  'JBSWY3DPEHPK3PXP',
  'Should extract secret when secret is the last query parameter'
);

// 4. Case normalization, spaces, hyphens, URL-encoded padding
assert.strictEqual(
  extractTotpSecret('  OTPAUTH://TOTP/GitHub?SECRET=jbsw%20y3dp-ehpk%203pxp%3D%3D&issuer=GitHub  '),
  'JBSWY3DPEHPK3PXP',
  'Should normalize lowercase, encoded spaces, hyphens, and padding in secret'
);

// 5. Raw Base32 string (>= 16 chars)
assert.strictEqual(
  extractTotpSecret('MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U'),
  'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U',
  'Should accept a plain Base32 2FA secret string (>= 16 chars)'
);

// 6. Reject non-2FA / malformed inputs
const invalidInputs = [
  '',
  null,
  undefined,
  'https://example.com/login',
  'WIFI:T:WPA;S:MyNetwork;P:SecretPass;;',
  'otpauth://hotp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&counter=1',
  'otpauth-migration://offline?data=CjEKCkhlbGxvV29ybGQ%3D',
  'otpauth://totp/Example:alice@google.com?issuer=Example',
  'otpauth://totp/Example?secret=',
  'otpauth://totp/Example?secret=INVALID_1890!',
  'HELLO',
  '123456',
  'not a qr secret at all'
];

for (const input of invalidInputs) {
  assert.strictEqual(
    extractTotpSecret(input),
    null,
    `Should return null for invalid 2FA QR payload: ${String(input)}`
  );
}

// 7. Reject blank / non-QR RGBA buffers cleanly without throwing
const blankWidth = 64;
const blankHeight = 64;
const blankRgba = new Uint8ClampedArray(blankWidth * blankHeight * 4).fill(255);
assert.strictEqual(
  decodeTotpSecretFromImageData(blankRgba, blankWidth, blankHeight),
  null,
  'Should return null for a blank non-QR image'
);

console.log('✓ All TOTP QR URI and decoder tests passed.');
