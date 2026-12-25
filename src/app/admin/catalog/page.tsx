import { AdminCatalogClient } from '@/components/admin/AdminCatalogClient';
import { requireRole } from '@/server/auth/guards';
import { listAdminCatalog } from '@/server/domain/admin-catalog.service';

export const dynamic = 'force-dynamic';

export default async function AdminCatalogPage() {
  const session = await requireRole(['OPERATIONS_STAFF', 'SUPER_ADMIN']);
  const { parents } = await listAdminCatalog();
  return <AdminCatalogClient initialParents={parents} actorRole={session.role as 'OPERATIONS_STAFF' | 'SUPER_ADMIN'} />;
}
