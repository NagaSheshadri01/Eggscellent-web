import Link from 'next/link';
import type { PublicCatalogProduct, PublicProductVariant } from '@/server/domain/catalog.service';
import type { ConsumerCareProfile, StoreLegalProfile } from '@/server/domain/storefront.service';
import { formatInr } from '@/shared/utils/money';

export function FoodTypeMark({ symbol }: { symbol: string }) {
  const isVeg = symbol === 'VEG';
  const color = isVeg ? 'border-[#0f8a3c]' : 'border-[#7a3e12]';
  const dot = isVeg ? 'bg-[#0f8a3c]' : 'bg-[#7a3e12]';
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className={`inline-flex h-5 w-5 items-center justify-center border-2 ${color}`}>
        <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      </span>
      <span>{isVeg ? 'Vegetarian' : 'Non-Vegetarian'}</span>
    </span>
  );
}

function Row({ n, label, children }: { n: number; label: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-line py-3 first:border-t-0" data-item={n}>
      <dt className="text-xs font-bold uppercase tracking-wide text-muted">
        {n}. {label}
      </dt>
      <dd className="mt-1 text-sm text-forest">{children}</dd>
    </div>
  );
}

export function LegalMetrologyAccordion({
  product,
  variant,
  legalProfile,
  consumerCare,
}: {
  product: PublicCatalogProduct;
  variant: PublicProductVariant;
  legalProfile: StoreLegalProfile | null;
  consumerCare: ConsumerCareProfile | null;
}) {
  const packer = [product.packer_details, legalProfile?.address_text].filter(Boolean).join(', ');
  const grievancePath = consumerCare?.grievancePolicyPath || '/policies/grievance';
  return (
    <details className="rounded-[16px] border border-line bg-white">
      <summary className="flex min-h-[44px] cursor-pointer items-center px-4 py-2 font-display font-extrabold text-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold">
        Product Specifications &amp; Statutory Declarations
      </summary>
      <dl className="px-4 pb-3">
        <Row n={1} label="Food Type Symbol">
          <FoodTypeMark symbol={product.food_type_symbol} />
        </Row>
        <Row n={2} label="Maximum Retail Price (MRP)">
          {formatInr(variant.mrp_paise)} (inclusive of all taxes)
        </Row>
        <Row n={3} label="Net Quantity">
          {variant.net_quantity}
        </Row>
        <Row n={4} label="Shelf Life / Best Before">
          {product.shelf_life_text}
        </Row>
        <Row n={5} label="Storage Instructions">
          {product.storage_instructions}
        </Row>
        <Row n={6} label="Packed & Marketed By">
          {packer || 'Details available on request via Consumer Care.'}
        </Row>
        <Row n={7} label="Country of Origin">
          {product.country_of_origin || 'India'}
        </Row>
        <Row n={8} label="Consumer Care Details">
          <ul className="space-y-1">
            {consumerCare?.phone && <li>Phone: {consumerCare.phone}</li>}
            {consumerCare?.email && <li>Email: {consumerCare.email}</li>}
            {consumerCare?.supportHoursIst && <li>Working hours: {consumerCare.supportHoursIst}</li>}
            {consumerCare?.grievanceOfficerName && (
              <li>
                Grievance Officer: {consumerCare.grievanceOfficerName}
                {consumerCare.grievanceOfficerEmail ? ` (${consumerCare.grievanceOfficerEmail})` : ''}
              </li>
            )}
            <li>
              <Link href={grievancePath} className="inline-flex min-h-[44px] items-center font-semibold underline">
                Grievance Redressal Policy
              </Link>
            </li>
          </ul>
        </Row>
        <Row n={9} label="FSSAI License Number">
          {legalProfile?.fssai_number ?? 'Not available'}
        </Row>
      </dl>
    </details>
  );
}
