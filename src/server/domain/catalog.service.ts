import 'server-only';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { Database } from '@/shared/types/database.types';

type ParentRow = Database['public']['Tables']['parent_products']['Row'];
type VariantRow = Database['public']['Tables']['product_variants']['Row'];

export type PublicProductVariant = Pick<
  VariantRow,
  | 'id'
  | 'parent_product_id'
  | 'label'
  | 'net_quantity'
  | 'mrp_paise'
  | 'one_time_price_paise'
  | 'subscription_price_paise'
  | 'hsn_code'
  | 'gst_rate_bps'
  | 'one_time_stock_count'
  | 'one_time_in_stock'
  | 'subscription_in_stock'
  | 'allow_one_time'
  | 'allow_subscription'
>;

export type PublicCatalogParent = Pick<
  ParentRow,
  | 'id'
  | 'slug'
  | 'name'
  | 'category'
  | 'description'
  | 'food_type_symbol'
  | 'shelf_life_text'
  | 'storage_instructions'
  | 'packer_details'
  | 'country_of_origin'
  | 'image_url'
  | 'sort_order'
>;

export type PublicCatalogProduct = PublicCatalogParent & { variants: PublicProductVariant[] };

const PARENT_COLUMNS =
  'id, slug, name, category, description, food_type_symbol, shelf_life_text, storage_instructions, packer_details, country_of_origin, image_url, sort_order';
const VARIANT_COLUMNS =
  'id, parent_product_id, label, net_quantity, mrp_paise, one_time_price_paise, subscription_price_paise, hsn_code, gst_rate_bps, one_time_stock_count, one_time_in_stock, subscription_in_stock, allow_one_time, allow_subscription';

type ParentInput = PublicCatalogParent & Partial<ParentRow>;
type VariantInput = PublicProductVariant & Partial<VariantRow>;

export function toPublicCatalogProduct(parent: ParentInput, variants: VariantInput[]): PublicCatalogProduct {
  const safeVariants = variants
    .filter((v) => v.is_archived !== true)
    .map(
      (v): PublicProductVariant => ({
        id: v.id,
        parent_product_id: v.parent_product_id,
        label: v.label,
        net_quantity: v.net_quantity,
        mrp_paise: v.mrp_paise,
        one_time_price_paise: v.one_time_price_paise,
        subscription_price_paise: v.subscription_price_paise,
        hsn_code: v.hsn_code,
        gst_rate_bps: v.gst_rate_bps,
        one_time_stock_count: v.one_time_stock_count,
        one_time_in_stock: v.one_time_in_stock,
        subscription_in_stock: v.subscription_in_stock,
        allow_one_time: v.allow_one_time,
        allow_subscription: v.allow_subscription,
      }),
    )
    .sort((a, b) => a.one_time_price_paise - b.one_time_price_paise || a.id.localeCompare(b.id));
  return {
    id: parent.id,
    slug: parent.slug,
    name: parent.name,
    category: parent.category,
    description: parent.description,
    food_type_symbol: parent.food_type_symbol,
    shelf_life_text: parent.shelf_life_text,
    storage_instructions: parent.storage_instructions,
    packer_details: parent.packer_details,
    country_of_origin: parent.country_of_origin,
    image_url: parent.image_url,
    sort_order: parent.sort_order,
    variants: safeVariants,
  };
}

async function loadVariants(parentIds: string[]): Promise<Map<string, VariantInput[]>> {
  const byParent = new Map<string, VariantInput[]>();
  if (parentIds.length === 0) return byParent;
  const { data, error } = await getAdminClient()
    .from('product_variants')
    .select(VARIANT_COLUMNS)
    .eq('is_archived', false)
    .in('parent_product_id', parentIds);
  if (error) throw new Error(`Catalog variants query failed: ${error.message}`);
  for (const v of (data ?? []) as unknown as VariantInput[]) {
    const list = byParent.get(v.parent_product_id) ?? [];
    list.push(v);
    byParent.set(v.parent_product_id, list);
  }
  return byParent;
}

export async function listPublicCatalog(options: { category?: string } = {}): Promise<PublicCatalogProduct[]> {
  let query = getAdminClient().from('parent_products').select(PARENT_COLUMNS).eq('is_archived', false);
  if (options.category) query = query.eq('category', options.category);
  const { data, error } = await query.order('sort_order', { ascending: true }).order('name', { ascending: true });
  if (error) throw new Error(`Catalog query failed: ${error.message}`);
  const parents = (data ?? []) as unknown as ParentInput[];
  const variants = await loadVariants(parents.map((p) => p.id));
  return parents.map((p) => toPublicCatalogProduct(p, variants.get(p.id) ?? []));
}

export async function getPublicProductBySlug(slug: string): Promise<PublicCatalogProduct | null> {
  const { data, error } = await getAdminClient()
    .from('parent_products')
    .select(PARENT_COLUMNS)
    .eq('slug', slug)
    .eq('is_archived', false)
    .maybeSingle();
  if (error) throw new Error(`Catalog product query failed: ${error.message}`);
  if (!data) return null;
  const parent = data as unknown as ParentInput;
  const variants = await loadVariants([parent.id]);
  return toPublicCatalogProduct(parent, variants.get(parent.id) ?? []);
}
