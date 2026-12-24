import 'server-only';
import { HttpError } from '@/server/http/errors';
import { logInfo } from '@/server/http/redact';

export interface PaymentMetadata {
  purpose: 'ORDER' | 'WALLET_TOPUP';
  ref_id: string;
  user_id: string;
}

export interface CreateOrderInput {
  receipt: string;
  amountPaise: number;
  currency: 'INR';
  metadata: PaymentMetadata;
}

export interface CreatePaymentLinkInput extends CreateOrderInput {
  description: string;
  customerPhone: string;
}

export interface IPaymentGateway {
  readonly providerName: string;
  createOrder(input: CreateOrderInput): Promise<{ providerOrderId: string; amountPaise: number; currency: 'INR' }>;
  createPaymentLink(input: CreatePaymentLinkInput): Promise<{ providerLinkId: string; url: string }>;
  verifyWebhookSignature(rawBody: Uint8Array | string, signatureHeader: string | null): Promise<boolean>;
}

export type StubOutcome = 'CAPTURE' | 'TIMEOUT' | 'FAILED';

export class PaymentGatewayError extends Error {
  readonly code: 'GATEWAY_TIMEOUT' | 'PAYMENT_FAILED';
  constructor(code: 'GATEWAY_TIMEOUT' | 'PAYMENT_FAILED', message: string) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.code = code;
  }
}

export interface StubPaymentGatewayOptions {
  outcome?: StubOutcome;
  webhookSecret?: string;
}

const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export class StubPaymentGateway implements IPaymentGateway {
  readonly providerName = 'stub';
  private readonly outcome: StubOutcome;
  private readonly webhookSecret: string | undefined;

  constructor(options: StubPaymentGatewayOptions = {}) {
    this.outcome = options.outcome ?? 'CAPTURE';
    this.webhookSecret = options.webhookSecret;
  }

  private simulate(): void {
    if (this.outcome === 'TIMEOUT') throw new PaymentGatewayError('GATEWAY_TIMEOUT', 'Payment gateway timed out.');
    if (this.outcome === 'FAILED') throw new PaymentGatewayError('PAYMENT_FAILED', 'Payment gateway rejected the request.');
  }

  async createOrder(input: CreateOrderInput): Promise<{ providerOrderId: string; amountPaise: number; currency: 'INR' }> {
    this.simulate();
    const providerOrderId = `stub_order_${crypto.randomUUID()}`;
    logInfo('stub payment: order created', {
      providerOrderId,
      receipt: input.receipt,
      amountPaise: input.amountPaise,
      purpose: input.metadata.purpose,
    });
    return { providerOrderId, amountPaise: input.amountPaise, currency: input.currency };
  }

  async createPaymentLink(input: CreatePaymentLinkInput): Promise<{ providerLinkId: string; url: string }> {
    this.simulate();
    const providerLinkId = `stub_link_${crypto.randomUUID()}`;
    logInfo('stub payment: link created', {
      providerLinkId,
      receipt: input.receipt,
      amountPaise: input.amountPaise,
      phone: input.customerPhone,
    });
    return { providerLinkId, url: `https://pay.stub.invalid/${providerLinkId}` };
  }

  async verifyWebhookSignature(rawBody: Uint8Array | string, signatureHeader: string | null): Promise<boolean> {
    const secret = this.webhookSecret ?? process.env.PG_WEBHOOK_SECRET;
    if (!secret || !signatureHeader) return false;
    const provided = hexToBytes(signatureHeader.trim());
    if (!provided) return false;
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const body = typeof rawBody === 'string' ? encoder.encode(rawBody) : rawBody;
    const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, body as BufferSource));
    return constantTimeEqual(expected, provided);
  }
}

let gateway: IPaymentGateway | undefined;

const STUB_ALLOWED_ENVS = new Set(['development', 'staging', 'test']);

export function isStubPaymentAllowed(env?: string | undefined): boolean {
  const value = env ?? process.env.APP_ENV;
  return value !== undefined && STUB_ALLOWED_ENVS.has(value);
}

export function getPaymentGateway(): IPaymentGateway {
  if (!isStubPaymentAllowed()) {
    throw new HttpError(503, 'PAYMENT_GATEWAY_UNAVAILABLE', 'Online payment gateway is not configured for this environment.');
  }
  gateway ??= new StubPaymentGateway();
  return gateway;
}
