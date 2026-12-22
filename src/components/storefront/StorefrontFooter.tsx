import Link from 'next/link';
import type { ConsumerCareProfile, StoreLegalProfile } from '@/server/domain/storefront.service';

const POLICY_LINKS = [
  ['/policies/privacy', 'Privacy Policy'],
  ['/policies/terms', 'Terms & Conditions'],
  ['/policies/shipping', 'Shipping Policy'],
  ['/policies/refund-policy', 'Refund Policy'],
  ['/policies/wallet-subscriptions', 'Wallet & Subscriptions'],
  ['/policies/grievance', 'Grievance Redressal'],
] as const;

export function StorefrontFooter({
  legalProfile,
  consumerCare,
}: {
  legalProfile: StoreLegalProfile | null;
  consumerCare: ConsumerCareProfile | null;
}) {
  return (
    <footer className="border-t border-line bg-white px-4 py-6 text-xs text-muted">
      <nav aria-label="Policies" className="grid grid-cols-2 gap-x-2">
        {POLICY_LINKS.map(([href, label]) => (
          <Link key={href} href={href} className="flex min-h-11 items-center font-semibold text-forest underline">
            {label}
          </Link>
        ))}
      </nav>
      {legalProfile && (
        <section className="mt-4 space-y-1">
          <p className="font-bold text-forest">{legalProfile.trade_name}</p>
          <p>{legalProfile.legal_name}</p>
          <p>{legalProfile.address_text}</p>
          <p>FSSAI License No.: {legalProfile.fssai_number}</p>
          <p>GSTIN: {legalProfile.gstin}</p>
        </section>
      )}
      {consumerCare && (
        <section className="mt-4 space-y-1">
          <p className="font-bold text-forest">Consumer Care</p>
          {consumerCare.phone && <p>Phone: {consumerCare.phone}</p>}
          {consumerCare.email && <p>Email: {consumerCare.email}</p>}
          {consumerCare.supportHoursIst && <p>{consumerCare.supportHoursIst}</p>}
        </section>
      )}
    </footer>
  );
}
