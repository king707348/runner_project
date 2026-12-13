const crypto = require('node:crypto');

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function deriveKey() {
  const secret = process.env.TOKEN_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('Missing TOKEN_ENCRYPTION_KEY or JWT_SECRET for token encryption');
  }
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function encryptToken(plaintext) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    return null;
  }
  const key = deriveKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptToken(payload) {
  if (typeof payload !== 'string' || payload.length === 0) {
    return null;
  }
  const key = deriveKey();
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    return null;
  }

  const [, ivHex, authTagHex, ciphertextHex] = parts;
  if (
    ivHex.length !== IV_BYTES * 2
    || authTagHex.length !== AUTH_TAG_BYTES * 2
    || ciphertextHex.length === 0
    || ciphertextHex.length % 2 !== 0
    || !/^[0-9a-f]+$/i.test(ivHex)
    || !/^[0-9a-f]+$/i.test(authTagHex)
    || !/^[0-9a-f]+$/i.test(ciphertextHex)
  ) {
    return null;
  }

  try {
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const ciphertext = Buffer.from(ciphertextHex, 'hex');
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

module.exports = {
  encryptToken,
  decryptToken,
};
