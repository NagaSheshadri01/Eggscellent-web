import { AdminCampaignsClient } from '@/components/admin/AdminCampaignsClient';
import { requireRole } from '@/server/auth/guards';
import { listNotificationCampaigns } from '@/server/domain/admin-automation.service';
import { listAdminCatalog } from '@/server/domain/admin-catalog.service';
import { listAdminServiceZones } from '@/server/domain/admin-settings.service';
import { uuidSchema } from '@/shared/schemas/commerce';

export const dynamic = 'force-dynamic';

export default async function AdminCampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{ variant_id?: string | string[] }>;
}) {
  await requireRole(['SUPER_ADMIN']);
  const params = await searchParams;
  const rawVariant = Array.isArray(params.variant_id) ? params.variant_id[0] : params.variant_id;
  const parsed = uuidSchema.safeParse(rawVariant);
  const initialVariantId = parsed.success ? parsed.data : null;

  const [campaignsData, catalogData, zonesData] = await Promise.all([
    listNotificationCampaigns(),
    listAdminCatalog(),
    listAdminServiceZones(),
  ]);
  return (
    <AdminCampaignsClient
      initialCampaigns={campaignsData.campaigns}
      parents={catalogData.parents}
      zones={zonesData.zones}
      initialVariantId={initialVariantId}
    />
  );
}
