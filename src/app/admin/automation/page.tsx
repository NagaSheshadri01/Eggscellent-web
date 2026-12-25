import { AdminAutomationClient } from '@/components/admin/AdminAutomationClient';
import { requireRole } from '@/server/auth/guards';
import { listAutomationSchedules } from '@/server/domain/admin-automation.service';

export const dynamic = 'force-dynamic';

export default async function AdminAutomationPage() {
  await requireRole(['SUPER_ADMIN']);
  const data = await listAutomationSchedules();
  return <AdminAutomationClient initialData={data} />;
}
