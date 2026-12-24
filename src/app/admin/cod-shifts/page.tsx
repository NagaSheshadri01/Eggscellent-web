import { CodShiftsClient } from '@/components/admin/CodShiftsClient';
import { requireRole } from '@/server/auth/guards';
import { listActiveDeliveryPartners } from '@/server/domain/admin-orders.service';
import { getAdminClient } from '@/server/supabase/adminClient';
import { formatIstDate } from '@/shared/utils/istTime';

export const dynamic = 'force-dynamic';

async function listActiveSlots() {
  const res = await getAdminClient()
    .from('delivery_slots')
    .select('id, name, slot_type, window_start, window_end, sort_order')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (res.error) throw new Error(`Delivery slots read failed: ${res.error.message}`);
  return (res.data ?? []).map(({ id, name, slot_type, window_start, window_end }) => ({
    id,
    name,
    slot_type,
    window_start,
    window_end,
  }));
}

export default async function AdminCodShiftsPage() {
  await requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN']);
  const [deliveryPartners, slots] = await Promise.all([listActiveDeliveryPartners(), listActiveSlots()]);
  const todayIst = formatIstDate(new Date());
  return <CodShiftsClient deliveryPartners={deliveryPartners} slots={slots} defaultDateIst={todayIst} />;
}
