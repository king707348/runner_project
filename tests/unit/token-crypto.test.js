const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const { encryptToken, decryptToken } = require('../../src/utils/token-crypto');

const originalTokenKey = process.env.TOKEN_ENCRYPTION_KEY;
const originalJwtSecret = process.env.JWT_SECRET;

afterEach(() => {
  if (originalTokenKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
  else process.env.TOKEN_ENCRYPTION_KEY = originalTokenKey;

  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
});

test('encryptToken and decryptToken roundtrip with TOKEN_ENCRYPTION_KEY', () => {
  process.env.TOKEN_ENCRYPTION_KEY = 'custom-token-key';
  delete process.env.JWT_SECRET;

  const plaintext = '1//0g-refresh-token-sample-value';
  const encrypted = encryptToken(plaintext);

  assert.equal(typeof encrypted, 'string');
  assert.match(encrypted, /^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
  assert.equal(decryptToken(encrypted), plaintext);
});

test('encryptToken uses a random IV on every call', () => {
  process.env.TOKEN_ENCRYPTION_KEY = 'custom-token-key';

  const first = encryptToken('same-refresh-token');
  const second = encryptToken('same-refresh-token');

  assert.notEqual(first, second);
  assert.equal(decryptToken(first), 'same-refresh-token');
  assert.equal(decryptToken(second), 'same-refresh-token');
});

test('falls back to JWT_SECRET when TOKEN_ENCRYPTION_KEY is not set', () => {
  delete process.env.TOKEN_ENCRYPTION_KEY;
  process.env.JWT_SECRET = 'fallback-jwt-secret';

  const encrypted = encryptToken('refresh-token-fallback');
  assert.equal(decryptToken(encrypted), 'refresh-token-fallback');
});

test('returns null for empty input and tampered or wrong-key ciphertext', () => {
  process.env.TOKEN_ENCRYPTION_KEY = 'key-a';

  assert.equal(encryptToken(''), null);
  assert.equal(encryptToken(null), null);
  assert.equal(decryptToken(''), null);
  assert.equal(decryptToken(null), null);
  assert.equal(decryptToken('invalid-format'), null);
  assert.equal(decryptToken('v2:00:00:00'), null);

  const encrypted = encryptToken('secret-refresh-token');
  const parts = encrypted.split(':');
  const lastByte = parseInt(parts[3].slice(-2), 16) ^ 0xff;
  parts[3] = parts[3].slice(0, -2) + lastByte.toString(16).padStart(2, '0');
  assert.equal(decryptToken(parts.join(':')), null);

  process.env.TOKEN_ENCRYPTION_KEY = 'key-b';
  assert.equal(decryptToken(encrypted), null);
});

test('throws when neither TOKEN_ENCRYPTION_KEY nor JWT_SECRET is set', () => {
  delete process.env.TOKEN_ENCRYPTION_KEY;
  delete process.env.JWT_SECRET;

  assert.throws(() => encryptToken('token'), /TOKEN_ENCRYPTION_KEY|JWT_SECRET/);
  assert.throws(() => decryptToken('v1:00:00:00'), /TOKEN_ENCRYPTION_KEY|JWT_SECRET/);
});
