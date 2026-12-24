import { DeliveryShiftClient } from '@/components/delivery/DeliveryShiftClient';
import { requireRole } from '@/server/auth/guards';
import { getDeliveryPartnerShift } from '@/server/domain/delivery.service';

export const dynamic = 'force-dynamic';

export default async function DeliveryPage() {
  const session = await requireRole(['DELIVERY_PARTNER']);
  const initialShift = await getDeliveryPartnerShift(session.userId, {});
  return <DeliveryShiftClient initialShift={initialShift} partnerName={session.fullName ?? 'Delivery Partner'} />;
}
