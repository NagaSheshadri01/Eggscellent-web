import { AdminDeletionsClient } from '@/components/admin/AdminDeletionsClient';
import { requireRole } from '@/server/auth/guards';
import { listPendingAccountDeletions } from '@/server/domain/admin-staff.service';

export const dynamic = 'force-dynamic';

export default async function AdminDeletionsPage() {
  await requireRole(['SUPER_ADMIN']);
  const data = await listPendingAccountDeletions();
  return <AdminDeletionsClient initialRequests={data.requests} warningBanner={data.warning_banner} />;
}
