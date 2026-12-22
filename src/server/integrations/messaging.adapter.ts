import 'server-only';
import { logInfo } from '@/server/http/redact';
import { maskIndianPhone } from '@/shared/utils/phone';

export interface IMessagingProvider {
  sendSyncOtp(phone: string, otp: string): Promise<{ providerMessageId: string }>;
  sendTemplateMessage(
    phone: string,
    template: string,
    vars: Record<string, string>,
  ): Promise<{ providerMessageId: string }>;
  verifyWebhookSignature(rawBody: Uint8Array | string, signature: string | null): Promise<boolean> | boolean;
}

export class StubMessagingProvider implements IMessagingProvider {
  async sendSyncOtp(phone: string): Promise<{ providerMessageId: string }> {
    const providerMessageId = `stub_${crypto.randomUUID()}`;
    logInfo('stub messaging: sync OTP dispatched', { phone: maskIndianPhone(phone), providerMessageId });
    return { providerMessageId };
  }

  async sendTemplateMessage(
    phone: string,
    template: string,
    vars: Record<string, string>,
  ): Promise<{ providerMessageId: string }> {
    const providerMessageId = `stub_${crypto.randomUUID()}`;
    logInfo('stub messaging: template dispatched', {
      phone: maskIndianPhone(phone),
      template,
      varKeys: Object.keys(vars),
      providerMessageId,
    });
    return { providerMessageId };
  }

  verifyWebhookSignature(): boolean {
    return false;
  }
}

let provider: IMessagingProvider | undefined;

export function getMessagingProvider(): IMessagingProvider {
  provider ??= new StubMessagingProvider();
  return provider;
}
