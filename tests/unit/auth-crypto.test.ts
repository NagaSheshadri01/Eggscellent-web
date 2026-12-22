import { afterEach, describe, expect, it } from 'vitest';
import { constantTimeEqual, decryptPin, encryptPin } from '@/server/auth/pinCrypto';
import {
  SESSION_TTLS,
  buildClearPinGateCookieHeader,
  buildClearSessionCookieHeader,
  buildPinGateCookieHeader,
  buildSessionCookieHeader,
  generateOpaqueToken,
  getPinGateCookieName,
  getSessionCookieName,
  readCookieValue,
  sha256Hex,
} from '@/server/auth/sessions';

const HEX_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const B64_KEY = Buffer.from(HEX_KEY, 'hex').toString('base64');
const B64URL_KEY = Buffer.from(HEX_KEY, 'hex').toString('base64url');
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const originalEnv = process.env.APP_ENV;

afterEach(() => {
  if (originalEnv === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = originalEnv;
});

describe('pinCrypto', () => {
  it('round-trips and uses v1 format', async () => {
    const enc = await encryptPin('123456', U1, HEX_KEY);
    expect(enc).toMatch(/^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]+$/);
    expect(await decryptPin(enc, U1, HEX_KEY)).toBe('123456');
  });

  it('uses a unique IV per encryption', async () => {
    const a = await encryptPin('123456', U1, HEX_KEY);
    const b = await encryptPin('123456', U1, HEX_KEY);
    expect(a.split(':')[1]).not.toBe(b.split(':')[1]);
  });

  it('rejects cross-user AAD', async () => {
    const enc = await encryptPin('123456', U1, HEX_KEY);
    await expect(decryptPin(enc, U2, HEX_KEY)).rejects.toThrow();
  });

  it('rejects tampered ciphertext, IV, version and malformed input', async () => {
    const [v, iv, ct] = (await encryptPin('123456', U1, HEX_KEY)).split(':') as [string, string, string];
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    await expect(decryptPin(`${v}:${iv}:${flip(ct)}`, U1, HEX_KEY)).rejects.toThrow();
    await expect(decryptPin(`${v}:${flip(iv)}:${ct}`, U1, HEX_KEY)).rejects.toThrow();
    await expect(decryptPin(`v2:${iv}:${ct}`, U1, HEX_KEY)).rejects.toThrow();
    await expect(decryptPin(`${v}:${iv}`, U1, HEX_KEY)).rejects.toThrow();
    await expect(decryptPin(`${v}:!!:${ct}`, U1, HEX_KEY)).rejects.toThrow();
  });

  it('accepts hex/base64/base64url keys and rejects bad keys', async () => {
    const enc = await encryptPin('654321', U1, HEX_KEY);
    expect(await decryptPin(enc, U1, B64_KEY)).toBe('654321');
    expect(await decryptPin(enc, U1, B64URL_KEY)).toBe('654321');
    await expect(encryptPin('1', U1, 'abcd')).rejects.toThrow();
    await expect(encryptPin('1', U1, Buffer.alloc(16).toString('base64'))).rejects.toThrow();
    await expect(encryptPin('1', U1, '')).rejects.toThrow();
  });

  it('fails closed when no key is configured', async () => {
    const prev = process.env.PIN_ENCRYPTION_KEY_V1;
    delete process.env.PIN_ENCRYPTION_KEY_V1;
    try {
      await expect(encryptPin('123456', U1)).rejects.toThrow(/missing/);
    } finally {
      if (prev !== undefined) process.env.PIN_ENCRYPTION_KEY_V1 = prev;
    }
  });

  it('constantTimeEqual', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('sessions helpers', () => {
  it('generates 32-byte base64url tokens and hashes to SHA-256 hex', async () => {
    const t = generateOpaqueToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
    expect(generateOpaqueToken()).not.toBe(t);
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('uses plain cookies only in development', () => {
    process.env.APP_ENV = 'development';
    expect(getSessionCookieName()).toBe('eg_session');
    expect(getPinGateCookieName()).toBe('eg_pin_gate');
    expect(buildSessionCookieHeader('t', 60)).not.toContain('Secure');
    for (const env of ['staging', 'production', undefined]) {
      if (env === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = env;
      expect(getSessionCookieName()).toBe('__Host-eg_session');
      expect(getPinGateCookieName()).toBe('__Host-eg_pin_gate');
      const s = buildSessionCookieHeader('t', 60);
      expect(s).toContain('Secure');
      expect(s).toContain('HttpOnly');
      expect(s).toContain('Path=/');
      expect(s).toContain('SameSite=Lax');
      expect(buildPinGateCookieHeader('n', 60)).toContain('SameSite=Strict');
    }
  });

  it('clear headers set Max-Age=0', () => {
    process.env.APP_ENV = 'production';
    expect(buildClearSessionCookieHeader()).toContain('Max-Age=0');
    expect(buildClearPinGateCookieHeader()).toContain('Max-Age=0');
  });

  it('readCookieValue', () => {
    expect(readCookieValue('a=1; eg_session=tok; b=2', 'eg_session')).toBe('tok');
    expect(readCookieValue('a=1', 'eg_session')).toBeNull();
    expect(readCookieValue(null, 'x')).toBeNull();
  });

  it('role TTL constants', () => {
    const H = 3_600_000;
    expect(SESSION_TTLS.CUSTOMER).toEqual({ idleMs: 7 * 24 * H, absoluteMs: 30 * 24 * H, touchThrottleMs: H });
    for (const r of ['DELIVERY_PARTNER', 'OPERATIONS_STAFF', 'SUPER_ADMIN'] as const) {
      expect(SESSION_TTLS[r]).toEqual({ idleMs: 4 * H, absoluteMs: 12 * H, touchThrottleMs: 900_000 });
    }
  });
});
