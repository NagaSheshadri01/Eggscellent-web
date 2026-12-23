import type { ReactNode } from 'react';
import { CartProvider } from '@/components/storefront/CartProvider';
import { StorefrontFooter } from '@/components/storefront/StorefrontFooter';
import { StorefrontHeader } from '@/components/storefront/StorefrontHeader';
import { getActiveStoreLegalProfile, getConsumerCareProfile } from '@/server/domain/storefront.service';

export const dynamic = 'force-dynamic';

export default async function StorefrontLayout({ children }: { children: ReactNode }) {
  const [legalProfile, consumerCare] = await Promise.all([
    getActiveStoreLegalProfile(),
    getConsumerCareProfile(),
  ]);
  return (
    <CartProvider>
      <div className="storefront-outer">
        <div className="storefront-frame flex flex-col">
          <StorefrontHeader />
          <main className="flex-1">{children}</main>
          <StorefrontFooter legalProfile={legalProfile} consumerCare={consumerCare} />
        </div>
      </div>
    </CartProvider>
  );
}
