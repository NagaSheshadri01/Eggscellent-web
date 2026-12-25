import { AdminSettingsClient } from '@/components/admin/AdminSettingsClient';
import { requireRole } from '@/server/auth/guards';
import {
  listAdminCmsSettings,
  listAdminDeliverySlots,
  listAdminFeeConfigs,
  listAdminServiceZones,
  listStoreLegalProfiles,
} from '@/server/domain/admin-settings.service';

export const dynamic = 'force-dynamic';

export default async function AdminSettingsPage() {
  await requireRole(['SUPER_ADMIN']);
  const [{ zones }, { slots }, { fee_configs: feeConfigs }, { settings: cmsSettings }, legalProfiles] = await Promise.all([
    listAdminServiceZones(),
    listAdminDeliverySlots(),
    listAdminFeeConfigs(),
    listAdminCmsSettings(),
    listStoreLegalProfiles(),
  ]);
  return (
    <AdminSettingsClient
      initialZones={zones}
      initialSlots={slots}
      initialFeeConfigs={feeConfigs}
      initialCmsSettings={cmsSettings}
      initialLegalProfiles={legalProfiles.profiles}
      activeLegalProfileId={legalProfiles.active_profile_id}
    />
  );
}
