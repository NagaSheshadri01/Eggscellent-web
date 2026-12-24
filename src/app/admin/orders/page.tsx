import { AdminOrdersClient } from '@/components/admin/AdminOrdersClient';
import { requireRole } from '@/server/auth/guards';
import { listAdminOrders } from '@/server/domain/admin-orders.service';
import { formatIstDate } from '@/shared/utils/istTime';

export const dynamic = 'force-dynamic';

export default async function AdminOrdersPage() {
  const session = await requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN']);
  const initialData = await listAdminOrders({ tab: 'UNASSIGNED', limit: 25 });
  const todayIst = formatIstDate(new Date());
  return <AdminOrdersClient initialData={initialData} initialTab="UNASSIGNED" todayIst={todayIst} actorRole={session.role} />;
}
