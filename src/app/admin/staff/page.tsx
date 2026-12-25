import { AdminStaffClient } from '@/components/admin/AdminStaffClient';
import { requireRole } from '@/server/auth/guards';
import { listAdminUsers } from '@/server/domain/admin-staff.service';

export const dynamic = 'force-dynamic';

export default async function AdminStaffPage() {
  const session = await requireRole(['SUPER_ADMIN']);
  const [staff, customers] = await Promise.all([
    listAdminUsers({ view: 'staff' }),
    listAdminUsers({ view: 'customers', limit: 50 }),
  ]);
  return (
    <AdminStaffClient
      initialStaff={staff.users}
      initialCustomers={customers.users}
      currentAdminUserId={session.userId}
    />
  );
}
