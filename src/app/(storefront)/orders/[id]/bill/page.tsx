import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { BillOfSupplyView } from '@/components/storefront/BillOfSupplyView';
import { getCurrentSession } from '@/server/auth/guards';
import { getOrderBillOfSupply } from '@/server/domain/orders.service';
import { HttpError } from '@/server/http/errors';
import { uuidSchema } from '@/shared/schemas/commerce';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Bill of Supply · Eggscellent' };

export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await getCurrentSession();
  if (result.status !== 'valid') redirect('/login');
  const { session } = result;
  if (session.role === 'DELIVERY_PARTNER') notFound();
  if (!uuidSchema.safeParse(id).success) notFound();

  let bill;
  try {
    ({ bill } = await getOrderBillOfSupply({ userId: session.userId, role: session.role }, id));
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) notFound();
    if (err instanceof HttpError && err.status === 409) {
      return (
        <section className="storefront-section">
          <div className="rounded-[16px] border border-line bg-white p-4">
            <h1 className="font-display text-lg font-extrabold text-forest">Bill of Supply Not Yet Available</h1>
            <p className="mt-2 text-sm text-muted">
              Bills of Supply are issued once your delivery is completed. Please check back after your order is
              delivered.
            </p>
            <Link href="/orders" className="mt-3 inline-flex min-h-[44px] items-center font-semibold text-forest underline">
              Back to Orders
            </Link>
          </div>
        </section>
      );
    }
    throw err;
  }
  return (
    <section className="storefront-section">
      <BillOfSupplyView bill={bill} />
    </section>
  );
}
