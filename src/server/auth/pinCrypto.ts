import 'server-only';
import { timingSafeEqual } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid PIN ciphertext encoding.');
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  let bin: string;
  try {
    bin = atob(padded);
  } catch {
    throw new Error('Invalid PIN ciphertext encoding.');
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseKey(raw: string | undefined): Uint8Array {
  const value = raw?.trim();
  if (!value) throw new Error('PIN_ENCRYPTION_KEY_V1 is missing; refusing to run PIN crypto.');
  let bytes: Uint8Array;
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    bytes = new Uint8Array(KEY_BYTES);
    for (let i = 0; i < KEY_BYTES; i++) bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    bytes = fromBase64Url(value.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'));
  } else {
    throw new Error('PIN_ENCRYPTION_KEY_V1 must be 64-char hex or a 32-byte base64/base64url string.');
  }
  if (bytes.length !== KEY_BYTES) {
    throw new Error(`PIN_ENCRYPTION_KEY_V1 must decode to exactly ${KEY_BYTES} bytes.`);
  }
  return bytes;
}

async function importKey(keyOverride?: string): Promise<CryptoKey> {
  const raw = parseKey(keyOverride ?? process.env.PIN_ENCRYPTION_KEY_V1);
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptPin(pin: string, userId: string, keyOverride?: string): Promise<string> {
  const key = await importKey(keyOverride);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(userId) as BufferSource },
    key,
    encoder.encode(pin) as BufferSource,
  );
  return `${VERSION}:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(ct))}`;
}

export async function decryptPin(
  encrypted: string,
  userId: string,
  keyOverride?: string,
): Promise<string> {
  const parts = encrypted.split(':');
  if (parts.length !== 3 || parts[0] !== VERSION) throw new Error('Unsupported or malformed PIN ciphertext.');
  const iv = fromBase64Url(parts[1] ?? '');
  const ct = fromBase64Url(parts[2] ?? '');
  if (iv.length !== IV_BYTES || ct.length < 16) throw new Error('Malformed PIN ciphertext.');
  const key = await importKey(keyOverride);
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(userId) as BufferSource },
      key,
      ct as BufferSource,
    );
    return new TextDecoder().decode(pt);
  } catch {
    throw new Error('PIN decryption failed (tampered data or user mismatch).');
  }
}

export function constantTimeEqual(a: string | Uint8Array, b: string | Uint8Array): boolean {
  const x = typeof a === 'string' ? encoder.encode(a) : a;
  const y = typeof b === 'string' ? encoder.encode(b) : b;
  if (x.length !== y.length) return false;
  if (typeof timingSafeEqual === 'function') {
    return timingSafeEqual(x, y);
  }
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
