import { DisputesClient } from '@/components/admin/DisputesClient';
import { requireRole } from '@/server/auth/guards';
import { listAdminDisputes } from '@/server/domain/admin-financial-ops.service';

export const dynamic = 'force-dynamic';

export default async function AdminDisputesPage() {
  await requireRole(['SUPER_ADMIN']);
  const initialData = await listAdminDisputes({ limit: 50 });
  return <DisputesClient initialData={initialData} />;
}
