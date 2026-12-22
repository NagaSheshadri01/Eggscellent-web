import 'server-only';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { Database } from '@/shared/types/database.types';

export type StoreLegalProfile = Pick<
  Database['public']['Tables']['store_legal_profiles']['Row'],
  'id' | 'legal_name' | 'trade_name' | 'gstin' | 'fssai_number' | 'address_text' | 'state_code'
>;

export interface ConsumerCareProfile {
  legalEntity: string;
  tradeName: string;
  phone: string;
  email: string;
  supportHoursIst: string;
  grievanceOfficerName: string;
  grievanceOfficerEmail: string;
  grievancePolicyPath: string;
  address: string;
}

export type CmsBannerKey =
  | 'announcement_bar'
  | 'hero_headline'
  | 'hero_subheadline'
  | 'doorstep_rejection_notice';

export interface CmsBanner {
  key: CmsBannerKey;
  text: string;
}

export const POLICY_SLUGS = [
  'privacy',
  'terms',
  'shipping',
  'refund-policy',
  'wallet-subscriptions',
  'grievance',
] as const;
export type PolicySlug = (typeof POLICY_SLUGS)[number];

export interface PolicyDocument {
  slug: PolicySlug;
  title: string;
  markdown: string;
  updatedAt: string;
}

const BANNER_KEYS: readonly CmsBannerKey[] = [
  'announcement_bar',
  'hero_headline',
  'hero_subheadline',
  'doorstep_rejection_notice',
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(record: Record<string, unknown>, key: string): string {
  const v = record[key];
  return typeof v === 'string' ? v.trim() : '';
}

async function readSetting(key: string): Promise<{ value: unknown; updatedAt: string } | null> {
  const { data, error } = await getAdminClient()
    .from('cms_and_settings')
    .select('value_json, updated_at')
    .eq('key', key)
    .maybeSingle();
  if (error) throw new Error(`CMS setting query failed (${key}): ${error.message}`);
  return data ? { value: data.value_json, updatedAt: data.updated_at } : null;
}

export async function getActiveStoreLegalProfile(): Promise<StoreLegalProfile | null> {
  const { data, error } = await getAdminClient()
    .from('store_legal_profiles')
    .select('id, legal_name, trade_name, gstin, fssai_number, address_text, state_code')
    .lte('effective_from', new Date().toISOString())
    .order('effective_from', { ascending: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Legal profile query failed: ${error.message}`);
  return data;
}

export async function getConsumerCareProfile(): Promise<ConsumerCareProfile | null> {
  const row = await readSetting('consumer_care_profile');
  const v = asRecord(row?.value);
  if (!v) return null;
  return {
    legalEntity: str(v, 'legal_entity'),
    tradeName: str(v, 'trade_name'),
    phone: str(v, 'customer_care_phone'),
    email: str(v, 'customer_care_email'),
    supportHoursIst: str(v, 'support_hours_ist'),
    grievanceOfficerName: str(v, 'grievance_officer_name'),
    grievanceOfficerEmail: str(v, 'grievance_officer_email'),
    grievancePolicyPath: str(v, 'grievance_policy_path') || '/policies/grievance',
    address: str(v, 'address'),
  };
}

export async function getCmsBanners(): Promise<CmsBanner[]> {
  const row = await readSetting('cms_banners');
  const v = asRecord(row?.value);
  if (!v) return [];
  const banners: CmsBanner[] = [];
  for (const key of BANNER_KEYS) {
    const text = str(v, key);
    if (text) banners.push({ key, text });
  }
  return banners;
}

export async function getPolicyDocumentBySlug(slug: string): Promise<PolicyDocument | null> {
  const known = POLICY_SLUGS.find((s) => s === slug);
  if (!known) return null;
  const row = await readSetting(`policy:${known}`);
  const v = asRecord(row?.value);
  if (!row || !v) return null;
  const markdown = str(v, 'markdown');
  if (!markdown) return null;
  return { slug: known, title: str(v, 'title') || known, markdown, updatedAt: row.updatedAt };
}
