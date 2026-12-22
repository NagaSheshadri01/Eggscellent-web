import type { Metadata } from 'next';
import { OtpLoginForm } from '@/components/auth/OtpLoginForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Sign in · Eggscellent' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string | string[] }>;
}) {
  const resolved = await searchParams;
  return (
    <section className="storefront-section flex flex-col gap-4 py-6">
      <OtpLoginForm
        turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''}
        initialStep={resolved.step === 'pin' ? 'pin' : 'phone'}
      />
    </section>
  );
}
