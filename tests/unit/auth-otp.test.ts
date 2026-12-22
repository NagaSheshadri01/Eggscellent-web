import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertSafeMockOtpConfig,
  generateSixDigitOtp,
  hashOtp,
  hashPhoneRestriction,
  verifyTurnstileToken,
} from '@/server/auth/otp.service';

const TEST_SECRET = '1x0000000000000000000000000000000AA';

function mockFetch(payload: unknown, ok = true): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })) as unknown as typeof fetch;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('assertSafeMockOtpConfig', () => {
  it.each(['production', 'staging', undefined])('throws for mock OTP when APP_ENV=%s', (env) => {
    vi.stubEnv('ENABLE_MOCK_OTP', 'true');
    if (env === undefined) vi.stubEnv('APP_ENV', '');
    else vi.stubEnv('APP_ENV', env);
    expect(() => assertSafeMockOtpConfig()).toThrow(/ENABLE_MOCK_OTP/);
  });

  it('passes in development and when mock OTP is off', () => {
    vi.stubEnv('ENABLE_MOCK_OTP', 'true');
    vi.stubEnv('APP_ENV', 'development');
    expect(() => assertSafeMockOtpConfig()).not.toThrow();
    vi.stubEnv('ENABLE_MOCK_OTP', 'false');
    vi.stubEnv('APP_ENV', 'production');
    expect(() => assertSafeMockOtpConfig()).not.toThrow();
  });
});

describe('generateSixDigitOtp', () => {
  it('always yields six digits', () => {
    for (let i = 0; i < 500; i++) expect(generateSixDigitOtp()).toMatch(/^\d{6}$/);
  });
});

describe('hashing', () => {
  it('binds OTP hash to challenge id and is deterministic', async () => {
    vi.stubEnv('OTP_PEPPER', 'pepper');
    const a = await hashOtp('c1', '123456');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashOtp('c1', '123456')).toBe(a);
    expect(await hashOtp('c2', '123456')).not.toBe(a);
    expect(await hashOtp('c1', '654321')).not.toBe(a);
  });

  it('hashes phone restriction with its own key', async () => {
    vi.stubEnv('PHONE_RESTRICTION_HMAC_KEY', 'k1');
    const a = await hashPhoneRestriction('+919876543210');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    vi.stubEnv('PHONE_RESTRICTION_HMAC_KEY', 'k2');
    expect(await hashPhoneRestriction('+919876543210')).not.toBe(a);
  });

  it('throws when secrets are missing', async () => {
    vi.stubEnv('OTP_PEPPER', '');
    await expect(hashOtp('c', '1')).rejects.toThrow(/OTP_PEPPER/);
  });
});

describe('verifyTurnstileToken', () => {
  function env(appEnv: string, secret = 'real-secret') {
    vi.stubEnv('APP_ENV', appEnv);
    vi.stubEnv('APP_ORIGIN', 'https://eggscellent.example');
    vi.stubEnv('TURNSTILE_SECRET_KEY', secret);
  }

  it('accepts a valid response and posts to siteverify', async () => {
    env('production');
    const f = mockFetch({ success: true, hostname: 'eggscellent.example', action: 'otp_request' });
    await expect(verifyTurnstileToken('tok', '1.2.3.4', f)).resolves.toBeUndefined();
    expect(f).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('rejects mismatched hostname, mismatched action and success=false', async () => {
    env('production');
    const bad = [
      { success: true, hostname: 'evil.example', action: 'otp_request' },
      { success: true, hostname: 'eggscellent.example', action: 'other' },
      { success: false, hostname: 'eggscellent.example', action: 'otp_request' },
    ];
    for (const payload of bad) {
      await expect(verifyTurnstileToken('tok', null, mockFetch(payload))).rejects.toMatchObject({
        status: 400,
        code: 'TURNSTILE_FAILED',
      });
    }
  });

  it('rejects non-2xx and network failures', async () => {
    env('production');
    await expect(verifyTurnstileToken('tok', null, mockFetch({}, false))).rejects.toMatchObject({
      code: 'TURNSTILE_FAILED',
    });
    const boom = vi.fn(async () => {
      throw new Error('network');
    }) as unknown as typeof fetch;
    await expect(verifyTurnstileToken('tok', null, boom)).rejects.toMatchObject({ code: 'TURNSTILE_FAILED' });
  });

  it('accepts Cloudflare test-key response in development only', async () => {
    const payload = { success: true, hostname: 'example.com', action: '' };
    env('development', TEST_SECRET);
    await expect(verifyTurnstileToken('tok', null, mockFetch(payload))).resolves.toBeUndefined();
    env('production', TEST_SECRET);
    await expect(verifyTurnstileToken('tok', null, mockFetch(payload))).rejects.toMatchObject({
      code: 'TURNSTILE_FAILED',
    });
  });

  it('still requires success=true with the dev test key', async () => {
    env('development', TEST_SECRET);
    await expect(
      verifyTurnstileToken('tok', null, mockFetch({ success: false, hostname: 'example.com' })),
    ).rejects.toMatchObject({ code: 'TURNSTILE_FAILED' });
  });
});
