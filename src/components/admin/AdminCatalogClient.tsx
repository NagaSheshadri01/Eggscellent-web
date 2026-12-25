'use client';

import imageCompression from 'browser-image-compression';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import type { listAdminCatalog } from '@/server/domain/admin-catalog.service';
import { formatInr, paiseToRupeesString } from '@/shared/utils/money';
import { parseInrToPaise } from './ManualWalletModal';

export type CatalogParent = Awaited<ReturnType<typeof listAdminCatalog>>['parents'][number];
export type CatalogVariant = CatalogParent['variants'][number];
export type CatalogActorRole = 'OPERATIONS_STAFF' | 'SUPER_ADMIN';
export type StockField = 'one_time_in_stock' | 'subscription_in_stock';

export const MAX_PRODUCT_WEBP_BYTES = 150 * 1024;

type Compressor = (file: File, options: Record<string, unknown>) => Promise<Blob>;

export async function compressProductWebp(
  file: File,
  compressor: Compressor = imageCompression as unknown as Compressor,
): Promise<File> {
  const out = await compressor(file, {
    maxSizeMB: 0.145,
    maxWidthOrHeight: 1400,
    useWebWorker: false,
    fileType: 'image/webp',
    initialQuality: 0.82,
  });
  if (out.size > MAX_PRODUCT_WEBP_BYTES) {
    throw new Error('This photo is still larger than 150 KB after compression. Please use a simpler or smaller image.');
  }
  return new File([out], 'product.webp', { type: 'image/webp' });
}

export function filterMigrationTargets(parent: CatalogParent, sourceVariantId: string): CatalogVariant[] {
  return parent.variants.filter((v) => !v.is_archived && v.allow_subscription === true && v.id !== sourceVariantId);
}

const btn =
  'rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60';
const btnPrimary =
  'rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:bg-disabled';
const field = 'mt-1 w-full rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';

export function PriceChangeNoticeBanner({
  affectedCount,
  campaignUrl,
}: {
  affectedCount: number;
  campaignUrl: string;
}) {
  return (
    <div role="status" className="rounded-md border-2 border-gold bg-pale-yellow p-3 text-sm">
      <p className="font-bold">
        Subscription price changed — {affectedCount} active subscriber{affectedCount === 1 ? '' : 's'} affected.
      </p>
      <Link href={campaignUrl} className="mt-2 inline-block rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white">
        Notify Subscribers in Campaign Builder
      </Link>
    </div>
  );
}

export function VariantArchiveModal({
  parent,
  variant,
  migrateToId,
  onSelectTarget,
  onConfirm,
  onClose,
  submitting = false,
  error = null,
}: {
  parent: CatalogParent;
  variant: CatalogVariant;
  migrateToId: string;
  onSelectTarget?: (id: string) => void;
  onConfirm?: () => void;
  onClose?: () => void;
  submitting?: boolean;
  error?: string | null;
}) {
  const subscribers = variant.active_subscriber_count + variant.paused_subscriber_count;
  const targets = filterMigrationTargets(parent, variant.id);
  const needsTarget = subscribers > 0;
  const noTarget = needsTarget && targets.length === 0;
  const canConfirm = !submitting && (!needsTarget || (migrateToId !== '' && targets.some((t) => t.id === migrateToId)));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="archive-variant-title" className="w-full max-w-md rounded-md bg-white p-4 shadow-lg">
        <h2 id="archive-variant-title" className="font-display text-lg font-extrabold">
          Archive variant: {variant.label}
        </h2>
        {needsTarget ? (
          <>
            <p className="mt-2 text-sm">
              <span className="font-bold">{subscribers}</span> subscriber{subscribers === 1 ? '' : 's'} ({variant.active_subscriber_count}{' '}
              active, {variant.paused_subscriber_count} paused) must be migrated before archiving.
            </p>
            {noTarget ? (
              <p role="alert" className="mt-2 rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
                No eligible migration target: add another active subscription-enabled variant under this product first.
              </p>
            ) : (
              <label className="mt-2 flex flex-col text-xs font-bold">
                Migrate subscribers to
                <select value={migrateToId} onChange={(e) => onSelectTarget?.(e.target.value)} className={field}>
                  <option value="">Select a variant…</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.net_quantity})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        ) : (
          <p className="mt-2 text-sm">This variant has no active or paused subscribers.</p>
        )}
        {error ? (
          <p role="alert" className="mt-2 text-sm font-semibold text-cutoff">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btn}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={!canConfirm} className={btnPrimary}>
            {submitting ? 'Archiving…' : 'Confirm Archive'}
          </button>
        </div>
      </div>
    </div>
  );
}

function StockToggle({
  variant,
  field: f,
  label,
  onToggle,
  busy,
}: {
  variant: CatalogVariant;
  field: StockField;
  label: string;
  onToggle?: (variant: CatalogVariant, field: StockField, next: boolean) => void;
  busy?: boolean;
}) {
  const on = variant[f];
  return (
    <button
      type="button"
      data-field={f}
      aria-pressed={on}
      disabled={busy}
      onClick={() => onToggle?.(variant, f, !on)}
      className={`${btn} ${on ? 'bg-pale-green' : 'bg-skipped'}`}
    >
      {label}: {on ? 'In stock' : 'Out of stock'}
    </button>
  );
}

export function CatalogParentCard({
  parent,
  actorRole,
  busyVariantId = null,
  onToggleStock,
  onEditParent,
  onAddVariant,
  onEditVariant,
  onArchiveVariant,
}: {
  parent: CatalogParent;
  actorRole: CatalogActorRole;
  busyVariantId?: string | null;
  onToggleStock?: (variant: CatalogVariant, field: StockField, next: boolean) => void;
  onEditParent?: (parent: CatalogParent) => void;
  onAddVariant?: (parent: CatalogParent) => void;
  onEditVariant?: (variant: CatalogVariant) => void;
  onArchiveVariant?: (parent: CatalogParent, variant: CatalogVariant) => void;
}) {
  const isSuper = actorRole === 'SUPER_ADMIN';
  return (
    <article className="rounded-md border border-line bg-white p-4" data-parent-id={parent.id}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-extrabold">
            {parent.name}
            {parent.is_archived ? <span className="ml-2 text-xs font-bold text-muted">(archived)</span> : null}
          </h2>
          <p className="text-xs text-muted">{parent.category}</p>
        </div>
        {isSuper ? (
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={() => onEditParent?.(parent)}>
              Edit Parent
            </button>
            <button type="button" className={btn} onClick={() => onAddVariant?.(parent)}>
              Add Variant
            </button>
          </div>
        ) : null}
      </header>
      {isSuper ? (
        <dl className="mt-2 grid gap-1 rounded-md bg-pale-green p-2 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-bold">batch_number</dt>
            <dd>{parent.batch_number}</dd>
          </div>
          <div>
            <dt className="font-bold">compliance_notes</dt>
            <dd>{parent.compliance_notes ?? '—'}</dd>
          </div>
        </dl>
      ) : null}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-muted">
              <th className="px-2 py-1">Variant</th>
              <th className="px-2 py-1">Net qty</th>
              <th className="px-2 py-1">MRP</th>
              <th className="px-2 py-1">One-time</th>
              <th className="px-2 py-1">Subscription</th>
              <th className="px-2 py-1">Stock</th>
              {isSuper ? <th className="px-2 py-1">Details</th> : null}
            </tr>
          </thead>
          <tbody>
            {parent.variants.map((v) => (
              <tr key={v.id} className="border-t border-line align-top">
                <td className="px-2 py-2 font-bold">
                  {v.label}
                  {v.is_archived ? <span className="ml-1 text-xs text-muted">(archived)</span> : null}
                </td>
                <td className="px-2 py-2">{v.net_quantity}</td>
                <td className="px-2 py-2">{formatInr(v.mrp_paise)}</td>
                <td className="px-2 py-2">{formatInr(v.one_time_price_paise)}</td>
                <td className="px-2 py-2">{formatInr(v.subscription_price_paise)}</td>
                <td className="px-2 py-2">
                  <div className="flex flex-wrap gap-1">
                    <StockToggle variant={v} field="one_time_in_stock" label="One-time" onToggle={onToggleStock} busy={busyVariantId === v.id} />
                    <StockToggle variant={v} field="subscription_in_stock" label="Subscription" onToggle={onToggleStock} busy={busyVariantId === v.id} />
                  </div>
                </td>
                {isSuper ? (
                  <td className="px-2 py-2 text-xs">
                    <p>
                      <span className="rounded bg-pale-green px-1.5 py-0.5 font-bold">Active subs: {v.active_subscriber_count}</span>{' '}
                      <span className="rounded bg-pale-yellow px-1.5 py-0.5 font-bold">Paused subs: {v.paused_subscriber_count}</span>
                    </p>
                    <p className="mt-1">
                      Stock count: {v.one_time_stock_count ?? '∞'} · allow_one_time: {String(v.allow_one_time)} · allow_subscription:{' '}
                      {String(v.allow_subscription)}
                    </p>
                    <p>
                      HSN {v.hsn_code} · GST {v.gst_rate_bps} bps
                    </p>
                    <div className="mt-1 flex gap-2">
                      <button type="button" className={btn} onClick={() => onEditVariant?.(v)}>
                        Edit Variant
                      </button>
                      {!v.is_archived ? (
                        <button type="button" className={btn} onClick={() => onArchiveVariant?.(parent, v)}>
                          Archive
                        </button>
                      ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

type ParentForm = {
  id: string | null;
  slug: string;
  name: string;
  category: string;
  description: string;
  batch_number: string;
  food_type_symbol: 'NON_VEG' | 'VEG';
  shelf_life_text: string;
  storage_instructions: string;
  packer_details: string;
  country_of_origin: string;
  compliance_notes: string;
  image_url: string;
  sort_order: string;
  is_archived: boolean;
};

const emptyParent: ParentForm = {
  id: null,
  slug: '',
  name: '',
  category: '',
  description: '',
  batch_number: '',
  food_type_symbol: 'NON_VEG',
  shelf_life_text: '',
  storage_instructions: '',
  packer_details: '',
  country_of_origin: 'India',
  compliance_notes: '',
  image_url: '',
  sort_order: '0',
  is_archived: false,
};

type VariantForm = {
  id: string | null;
  parent_product_id: string;
  label: string;
  net_quantity: string;
  mrp: string;
  one_time: string;
  subscription: string;
  hsn_code: string;
  gst_rate_bps: string;
  one_time_stock_count: string;
  allow_one_time: boolean;
  allow_subscription: boolean;
  one_time_in_stock: boolean;
  subscription_in_stock: boolean;
};

const emptyVariant = (parentId: string): VariantForm => ({
  id: null,
  parent_product_id: parentId,
  label: '',
  net_quantity: '',
  mrp: '',
  one_time: '',
  subscription: '',
  hsn_code: '0407',
  gst_rate_bps: '0',
  one_time_stock_count: '',
  allow_one_time: true,
  allow_subscription: true,
  one_time_in_stock: true,
  subscription_in_stock: true,
});

/** Inline price validation; returns an error message or null. */
export function validateVariantPrices(mrp: string, oneTime: string, subscription: string): string | null {
  const m = parseInrToPaise(mrp);
  const o = parseInrToPaise(oneTime);
  const s = parseInrToPaise(subscription);
  if (m === null || m <= 0) return 'Enter a valid MRP (max 2 decimals).';
  if (o === null || o <= 0) return 'Enter a valid one-time price (max 2 decimals).';
  if (s === null || s <= 0) return 'Enter a valid subscription price (max 2 decimals).';
  if (o > m || s > m) return 'Selling prices cannot exceed MRP.';
  return null;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

export function AdminCatalogClient({
  initialParents,
  actorRole,
}: {
  initialParents: CatalogParent[];
  actorRole: CatalogActorRole;
}) {
  const isSuper = actorRole === 'SUPER_ADMIN';
  const [parents, setParents] = useState<CatalogParent[]>(initialParents);
  const [busyVariantId, setBusyVariantId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ count: number; url: string } | null>(null);
  const [parentForm, setParentForm] = useState<ParentForm | null>(null);
  const [variantForm, setVariantForm] = useState<VariantForm | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<{ parent: CatalogParent; variant: CatalogVariant } | null>(null);
  const [migrateToId, setMigrateToId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch('/api/admin/catalog/parents', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) {
      setError(await readError(res, 'Could not reload the catalog.'));
      return;
    }
    const body = (await res.json()) as { parents: CatalogParent[] };
    setParents(body.parents);
  }, []);

  async function send(url: string, method: 'POST' | 'PATCH', body: unknown): Promise<Response> {
    return fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
  }

  async function toggleStock(variant: CatalogVariant, f: StockField, next: boolean) {
    setBusyVariantId(variant.id);
    setError(null);
    try {
      const res = await send(`/api/admin/catalog/variants/${variant.id}`, 'PATCH', { [f]: next });
      if (!res.ok) setError(await readError(res, 'Stock update failed.'));
      else await reload();
    } catch {
      setError('Network error while updating stock.');
    } finally {
      setBusyVariantId(null);
    }
  }

  async function uploadPhoto(file: File) {
    if (!parentForm) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const webp = await compressProductWebp(file);
      const fd = new FormData();
      fd.append('file', webp);
      const res = await fetch('/api/admin/catalog/upload-image', { method: 'POST', credentials: 'same-origin', body: fd });
      if (!res.ok) {
        setFormError(await readError(res, 'Photo upload failed.'));
        return;
      }
      const data = (await res.json()) as { image_url: string };
      setParentForm({ ...parentForm, image_url: data.image_url });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Photo upload failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function saveParent() {
    if (!parentForm) return;
    const f = parentForm;
    const sort = Number(f.sort_order);
    if (!Number.isInteger(sort) || sort < 0) {
      setFormError('Sort order must be a non-negative whole number.');
      return;
    }
    const payload: Record<string, unknown> = {
      slug: f.slug.trim(),
      name: f.name.trim(),
      category: f.category.trim(),
      description: f.description.trim(),
      batch_number: f.batch_number.trim(),
      food_type_symbol: f.food_type_symbol,
      shelf_life_text: f.shelf_life_text.trim(),
      storage_instructions: f.storage_instructions.trim(),
      packer_details: f.packer_details.trim(),
      country_of_origin: f.country_of_origin.trim(),
      compliance_notes: f.compliance_notes.trim() === '' ? null : f.compliance_notes.trim(),
      image_url: f.image_url.trim(),
      sort_order: sort,
    };
    if (f.id) payload.is_archived = f.is_archived;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = f.id
        ? await send(`/api/admin/catalog/parents/${f.id}`, 'PATCH', payload)
        : await send('/api/admin/catalog/parents', 'POST', payload);
      if (!res.ok) {
        setFormError(await readError(res, 'Saving the product failed.'));
        return;
      }
      setParentForm(null);
      await reload();
    } catch {
      setFormError('Network error while saving.');
    } finally {
      setSubmitting(false);
    }
  }

  async function saveVariant() {
    if (!variantForm) return;
    const f = variantForm;
    const priceError = validateVariantPrices(f.mrp, f.one_time, f.subscription);
    if (priceError) {
      setFormError(priceError);
      return;
    }
    const gst = Number(f.gst_rate_bps);
    if (!Number.isInteger(gst) || gst < 0) {
      setFormError('GST rate (bps) must be a non-negative whole number.');
      return;
    }
    let stockCount: number | null = null;
    if (f.one_time_stock_count.trim() !== '') {
      stockCount = Number(f.one_time_stock_count);
      if (!Number.isInteger(stockCount) || stockCount < 0) {
        setFormError('Stock count must be a non-negative whole number or blank.');
        return;
      }
    }
    const payload: Record<string, unknown> = {
      label: f.label.trim(),
      net_quantity: f.net_quantity.trim(),
      mrp_paise: parseInrToPaise(f.mrp),
      one_time_price_paise: parseInrToPaise(f.one_time),
      subscription_price_paise: parseInrToPaise(f.subscription),
      hsn_code: f.hsn_code.trim(),
      gst_rate_bps: gst,
      one_time_stock_count: stockCount,
      allow_one_time: f.allow_one_time,
      allow_subscription: f.allow_subscription,
      one_time_in_stock: f.one_time_in_stock,
      subscription_in_stock: f.subscription_in_stock,
    };
    setSubmitting(true);
    setFormError(null);
    try {
      const res = f.id
        ? await send(`/api/admin/catalog/variants/${f.id}`, 'PATCH', payload)
        : await send('/api/admin/catalog/variants', 'POST', { ...payload, parent_product_id: f.parent_product_id });
      if (!res.ok) {
        setFormError(await readError(res, 'Saving the variant failed.'));
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        affected_active_subscriber_count?: number | null;
        campaign_shortcut_url?: string | null;
      } | null;
      if (data && data.affected_active_subscriber_count != null && data.campaign_shortcut_url) {
        setNotice({ count: data.affected_active_subscriber_count, url: data.campaign_shortcut_url });
      }
      setVariantForm(null);
      await reload();
    } catch {
      setFormError('Network error while saving.');
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmArchive() {
    if (!archiveTarget) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await send(
        `/api/admin/catalog/variants/${archiveTarget.variant.id}/archive`,
        'POST',
        migrateToId ? { migrate_to_variant_id: migrateToId } : {},
      );
      if (!res.ok) {
        setFormError(await readError(res, 'Archive failed.'));
        return;
      }
      setArchiveTarget(null);
      setMigrateToId('');
      await reload();
    } catch {
      setFormError('Network error while archiving.');
    } finally {
      setSubmitting(false);
    }
  }

  const editVariant = (v: CatalogVariant) =>
    setVariantForm({
      id: v.id,
      parent_product_id: v.parent_product_id,
      label: v.label,
      net_quantity: v.net_quantity,
      mrp: paiseToRupeesString(v.mrp_paise),
      one_time: paiseToRupeesString(v.one_time_price_paise),
      subscription: paiseToRupeesString(v.subscription_price_paise),
      hsn_code: v.hsn_code,
      gst_rate_bps: String(v.gst_rate_bps),
      one_time_stock_count: v.one_time_stock_count === null ? '' : String(v.one_time_stock_count),
      allow_one_time: v.allow_one_time,
      allow_subscription: v.allow_subscription,
      one_time_in_stock: v.one_time_in_stock,
      subscription_in_stock: v.subscription_in_stock,
    });

  const editParent = (p: CatalogParent) =>
    setParentForm({
      id: p.id,
      slug: p.slug,
      name: p.name,
      category: p.category,
      description: p.description,
      batch_number: p.batch_number,
      food_type_symbol: p.food_type_symbol === 'VEG' ? 'VEG' : 'NON_VEG',
      shelf_life_text: p.shelf_life_text,
      storage_instructions: p.storage_instructions,
      packer_details: p.packer_details,
      country_of_origin: p.country_of_origin,
      compliance_notes: p.compliance_notes ?? '',
      image_url: p.image_url,
      sort_order: String(p.sort_order),
      is_archived: p.is_archived,
    });

  const pf = parentForm;
  const vf = variantForm;
  const setP = <K extends keyof ParentForm>(k: K, v: ParentForm[K]) => pf && setParentForm({ ...pf, [k]: v });
  const setV = <K extends keyof VariantForm>(k: K, v: VariantForm[K]) => vf && setVariantForm({ ...vf, [k]: v });
  const text = (label: string, k: Exclude<keyof ParentForm, 'id' | 'is_archived' | 'food_type_symbol'>) => (
    <label className="flex flex-col text-xs font-bold">
      {label}
      <input type="text" value={pf?.[k] ?? ''} onChange={(e) => setP(k, e.target.value)} className={field} />
    </label>
  );
  const vtext = (label: string, k: Exclude<keyof VariantForm, 'id' | 'parent_product_id' | `allow_${string}` | `${string}_in_stock`>) => (
    <label className="flex flex-col text-xs font-bold">
      {label}
      <input type="text" value={vf?.[k] ?? ''} onChange={(e) => setV(k, e.target.value)} className={field} />
    </label>
  );
  const vcheck = (label: string, k: 'allow_one_time' | 'allow_subscription' | 'one_time_in_stock' | 'subscription_in_stock') => (
    <label className="flex items-center gap-2 text-xs font-bold">
      <input type="checkbox" checked={vf?.[k] ?? false} onChange={(e) => setV(k, e.target.checked)} />
      {label}
    </label>
  );

  return (
    <section className="space-y-4" aria-label="Catalog">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-extrabold">Catalog</h1>
        {isSuper ? (
          <button type="button" className={btnPrimary} onClick={() => setParentForm({ ...emptyParent })}>
            Create Parent Product
          </button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {notice ? <PriceChangeNoticeBanner affectedCount={notice.count} campaignUrl={notice.url} /> : null}
      {parents.length === 0 ? <p className="text-sm text-muted">No products yet.</p> : null}
      {parents.map((p) => (
        <CatalogParentCard
          key={p.id}
          parent={p}
          actorRole={actorRole}
          busyVariantId={busyVariantId}
          onToggleStock={(v, f, next) => void toggleStock(v, f, next)}
          onEditParent={editParent}
          onAddVariant={(par) => {
            setFormError(null);
            setVariantForm(emptyVariant(par.id));
          }}
          onEditVariant={(v) => {
            setFormError(null);
            editVariant(v);
          }}
          onArchiveVariant={(par, v) => {
            setFormError(null);
            setMigrateToId('');
            setArchiveTarget({ parent: par, variant: v });
          }}
        />
      ))}

      {isSuper && pf ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
          <div role="dialog" aria-modal="true" aria-label="Parent product form" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-md bg-white p-4 shadow-lg">
            <h2 className="font-display text-lg font-extrabold">{pf.id ? 'Edit Parent Product' : 'Create Parent Product'}</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {text('Slug', 'slug')}
              {text('Name', 'name')}
              {text('Category', 'category')}
              {text('Batch number', 'batch_number')}
              <label className="flex flex-col text-xs font-bold">
                Food type symbol
                <select value={pf.food_type_symbol} onChange={(e) => setP('food_type_symbol', e.target.value === 'VEG' ? 'VEG' : 'NON_VEG')} className={field}>
                  <option value="NON_VEG">NON_VEG</option>
                  <option value="VEG">VEG</option>
                </select>
              </label>
              {text('Shelf life', 'shelf_life_text')}
              {text('Storage instructions', 'storage_instructions')}
              {text('Packer details', 'packer_details')}
              {text('Country of origin', 'country_of_origin')}
              {text('Sort order', 'sort_order')}
            </div>
            <label className="mt-2 flex flex-col text-xs font-bold">
              Description
              <textarea value={pf.description} onChange={(e) => setP('description', e.target.value)} rows={3} className={field} />
            </label>
            <label className="mt-2 flex flex-col text-xs font-bold">
              Compliance notes
              <textarea value={pf.compliance_notes} onChange={(e) => setP('compliance_notes', e.target.value)} rows={2} className={field} />
            </label>
            <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              {text('Image URL', 'image_url')}
              <label className={`${btn} cursor-pointer text-center`}>
                Upload WebP Photo (&lt;= 150 KB)
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void uploadPhoto(file);
                  }}
                />
              </label>
            </div>
            {pf.id ? (
              <label className="mt-2 flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={pf.is_archived} onChange={(e) => setP('is_archived', e.target.checked)} />
                Archived
              </label>
            ) : null}
            {formError ? (
              <p role="alert" className="mt-2 text-sm font-semibold text-cutoff">
                {formError}
              </p>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setParentForm(null)}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} disabled={submitting} onClick={() => void saveParent()}>
                {submitting ? 'Saving…' : 'Save Product'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {isSuper && vf ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4">
          <div role="dialog" aria-modal="true" aria-label="Variant form" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-md bg-white p-4 shadow-lg">
            <h2 className="font-display text-lg font-extrabold">{vf.id ? 'Edit Variant' : 'Create Variant'}</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {vtext('Label', 'label')}
              {vtext('Net quantity', 'net_quantity')}
              {vtext('MRP (₹)', 'mrp')}
              {vtext('One-time price (₹)', 'one_time')}
              {vtext('Subscription price (₹)', 'subscription')}
              {vtext('HSN code', 'hsn_code')}
              {vtext('GST rate (bps)', 'gst_rate_bps')}
              {vtext('One-time stock count (blank = unlimited)', 'one_time_stock_count')}
            </div>
            {vf.mrp.trim() !== '' || vf.one_time.trim() !== '' || vf.subscription.trim() !== '' ? (
              validateVariantPrices(vf.mrp, vf.one_time, vf.subscription) ? (
                <p className="mt-2 text-xs font-semibold text-cutoff">{validateVariantPrices(vf.mrp, vf.one_time, vf.subscription)}</p>
              ) : null
            ) : null}
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {vcheck('Allow one-time', 'allow_one_time')}
              {vcheck('Allow subscription', 'allow_subscription')}
              {vcheck('One-time in stock', 'one_time_in_stock')}
              {vcheck('Subscription in stock', 'subscription_in_stock')}
            </div>
            {formError ? (
              <p role="alert" className="mt-2 text-sm font-semibold text-cutoff">
                {formError}
              </p>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setVariantForm(null)}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} disabled={submitting} onClick={() => void saveVariant()}>
                {submitting ? 'Saving…' : 'Save Variant'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {isSuper && archiveTarget ? (
        <VariantArchiveModal
          parent={archiveTarget.parent}
          variant={archiveTarget.variant}
          migrateToId={migrateToId}
          onSelectTarget={setMigrateToId}
          onConfirm={() => void confirmArchive()}
          onClose={() => setArchiveTarget(null)}
          submitting={submitting}
          error={formError}
        />
      ) : null}
    </section>
  );
}

export default AdminCatalogClient;
