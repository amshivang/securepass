const assert = require('assert');
const {
  isValidTotpText,
  importTotpFromText,
  extractTotpSecret,
  decodeTotpFromImageData,
  decodeTotpSecretFromImageData,
  importTotpFromBlob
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
assert.deepStrictEqual(
  decodeTotpFromImageData(blankRgba, blankWidth, blankHeight),
  { ok: false, reason: 'no-qr' }
);

// 8. Structured failure reasons and otpauth detection
assert.strictEqual(isValidTotpText('  otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP'), true);
assert.strictEqual(isValidTotpText('otpauth-migration://offline?data=abc'), true);
assert.strictEqual(isValidTotpText('https://example.com'), false);

assert.deepStrictEqual(importTotpFromText(''), { ok: false, reason: 'empty' });
assert.deepStrictEqual(
  importTotpFromText('otpauth://hotp/Example?secret=JBSWY3DPEHPK3PXP&counter=1'),
  { ok: false, reason: 'not-totp' }
);
assert.deepStrictEqual(
  importTotpFromText('otpauth://totp/Example?issuer=Example'),
  { ok: false, reason: 'missing-secret' }
);
assert.deepStrictEqual(
  importTotpFromText('otpauth://totp/Example?secret=INVALID_1890!'),
  { ok: false, reason: 'invalid-base32' }
);
assert.deepStrictEqual(
  importTotpFromText('otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP'),
  { ok: true, secret: 'JBSWY3DPEHPK3PXP' }
);

// 9. Multi-pass blob orchestration and bitmap cleanup
(async () => {
  assert.deepStrictEqual(await importTotpFromBlob(null), { ok: false, reason: 'empty' });
  assert.deepStrictEqual(await importTotpFromBlob({ size: 0 }), { ok: false, reason: 'empty' });
  assert.deepStrictEqual(await importTotpFromBlob({ size: 20 * 1024 * 1024 }), { ok: false, reason: 'oversized' });

  let closed = false;
  const seenPasses = [];
  const resOk = await importTotpFromBlob(
    { size: 128 },
    {
      decodeBitmap: async () => ({ width: 200, height: 200, close: () => { closed = true; } }),
      decodePass: (_bitmap, pass) => {
        seenPasses.push(pass);
        if (pass.bgColor === '#000000') {
          return { ok: true, secret: 'JBSWY3DPEHPK3PXP' };
        }
        return { ok: false, reason: 'no-qr' };
      }
    }
  );
  assert.deepStrictEqual(resOk, { ok: true, secret: 'JBSWY3DPEHPK3PXP' });
  assert.strictEqual(closed, true, 'bitmap.close() must always run');
  assert.strictEqual(seenPasses.length, 3, 'Small images should try white, upscaled white, then black quiet zone');
  assert.strictEqual(seenPasses[1].targetMaxDim, 480);

  let largeClosed = false;
  const resLargeFail = await importTotpFromBlob(
    { size: 256 },
    {
      decodeBitmap: async () => ({ width: 1000, height: 1000, close: () => { largeClosed = true; } }),
      decodePass: () => ({ ok: false, reason: 'not-totp' })
    }
  );
  assert.deepStrictEqual(resLargeFail, { ok: false, reason: 'not-totp' });
  assert.strictEqual(largeClosed, true);

  console.log('✓ All TOTP QR URI and decoder tests passed.');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
