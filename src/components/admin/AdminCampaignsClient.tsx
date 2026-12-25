'use client';

import { useCallback, useState } from 'react';
import type {
  CampaignPreview,
  listNotificationCampaigns,
} from '@/server/domain/admin-automation.service';
import type { listAdminCatalog } from '@/server/domain/admin-catalog.service';
import type { listAdminServiceZones } from '@/server/domain/admin-settings.service';
import { formatInr } from '@/shared/utils/money';
import { parseInrToPaise } from '@/components/admin/ManualWalletModal';

export type CampaignRow = Awaited<ReturnType<typeof listNotificationCampaigns>>['campaigns'][number];
export type CatalogParent = Awaited<ReturnType<typeof listAdminCatalog>>['parents'][number];
export type ZoneRow = Awaited<ReturnType<typeof listAdminServiceZones>>['zones'][number];
export type CampaignPreviewData = CampaignPreview;

type Channel = 'IN_APP' | 'WHATSAPP' | 'BOTH';
type ScheduleType = 'INSTANT' | 'ONCE' | 'RECURRING_DAILY';
type Audience = 'ALL_CUSTOMERS' | 'ACTIVE_SUBSCRIBERS' | 'LOW_BALANCE_SUBSCRIBERS';
type Category = 'MARKETING' | 'TRANSACTIONAL';

export interface CampaignFormState {
  name: string;
  channel: Channel;
  template_name: string;
  message_body: string;
  schedule_type: ScheduleType;
  scheduled_date: string;
  run_time_ist: string;
  audience: Audience;
  variant_id: string;
  parent_product_id: string;
  service_zone_id: string;
  max_balance_inr: string;
  link_url: string;
  category: Category;
}

export const PREFILTER_BANNER = 'Pre-filtered to active subscribers of selected SKU';

const btn =
  'rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60';
const btnPrimary =
  'rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:bg-disabled';
const field = 'mt-1 w-full rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';
const badge = 'inline-block rounded-md px-2 py-0.5 text-xs font-bold';

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  const code = body?.error?.code;
  const message = body?.error?.message ?? 'Request failed. Please try again.';
  return code ? `${code}: ${message}` : message;
}

export function initialFormState(initialVariantId: string | null): CampaignFormState {
  return {
    name: '',
    channel: 'IN_APP',
    template_name: '',
    message_body: '',
    schedule_type: 'INSTANT',
    scheduled_date: '',
    run_time_ist: '',
    audience: initialVariantId ? 'ACTIVE_SUBSCRIBERS' : 'ALL_CUSTOMERS',
    variant_id: initialVariantId ?? '',
    parent_product_id: '',
    service_zone_id: '',
    max_balance_inr: '',
    link_url: '',
    category: 'MARKETING',
  };
}

/** Builds the strict `filter_json` payload; returns an error string when the INR input is invalid. */
export function buildFilterJson(form: CampaignFormState): { filter_json: Record<string, unknown> } | { error: string } {
  const filter: Record<string, unknown> = { audience: form.audience, category: form.category };
  if (form.variant_id) filter.variant_id = form.variant_id;
  if (form.parent_product_id) filter.parent_product_id = form.parent_product_id;
  if (form.service_zone_id) filter.service_zone_id = form.service_zone_id;
  if (form.audience === 'LOW_BALANCE_SUBSCRIBERS' && form.max_balance_inr.trim() !== '') {
    const paise = parseInrToPaise(form.max_balance_inr);
    if (paise === null) return { error: 'Max balance must be a valid INR amount (e.g. 150 or 150.50).' };
    filter.max_balance_paise = paise;
  }
  if (form.link_url.trim() !== '') filter.link_url = form.link_url.trim();
  return { filter_json: filter };
}

export function CampaignCostPreviewCard({ preview }: { preview: CampaignPreviewData }) {
  return (
    <section aria-label="Audience and cost preview" className="rounded-md border-2 border-gold bg-pale-yellow p-3 text-sm">
      <h3 className="font-display text-base font-extrabold text-forest">Audience &amp; WhatsApp Cost Preview</h3>
      <dl className="mt-2 grid grid-cols-2 gap-2">
        <dt className="font-semibold">Matched customers</dt>
        <dd data-matched>{preview.matched_customer_count}</dd>
        <dt className="font-semibold">In-app recipients</dt>
        <dd>{preview.in_app_recipient_count}</dd>
        <dt className="font-semibold">WhatsApp recipients</dt>
        <dd>{preview.whatsapp_recipient_count}</dd>
        <dt className="font-semibold">Per-message rate</dt>
        <dd>{formatInr(preview.per_message_cost_paise)}</dd>
        <dt className="font-semibold">Estimated WhatsApp Cost</dt>
        <dd className="font-extrabold text-forest">{formatInr(preview.estimated_whatsapp_cost_paise)}</dd>
      </dl>
      <p className="mt-2 text-xs text-muted">
        Marketing campaigns are sent on WhatsApp strictly to customers with marketing_whatsapp_opt_in = true.
      </p>
    </section>
  );
}

export function CampaignBuilderForm({
  form,
  parents,
  zones,
  prefiltered = false,
  busy = false,
  error = null,
  message = null,
  preview = null,
  onChange,
  onPreview,
  onCreate,
}: {
  form: CampaignFormState;
  parents: readonly CatalogParent[];
  zones: readonly ZoneRow[];
  prefiltered?: boolean;
  busy?: boolean;
  error?: string | null;
  message?: string | null;
  preview?: CampaignPreviewData | null;
  onChange?: (patch: Partial<CampaignFormState>) => void;
  onPreview?: () => void;
  onCreate?: () => void;
}) {
  const set = (patch: Partial<CampaignFormState>) => onChange?.(patch);
  const wa = form.channel === 'WHATSAPP' || form.channel === 'BOTH';
  const variants = parents.flatMap((p) => p.variants.map((v) => ({ id: v.id, label: `${p.name} — ${v.label}` })));
  return (
    <form
      className="grid gap-3 rounded-md border border-line bg-white p-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate?.();
      }}
    >
      <h2 className="font-display text-lg font-extrabold sm:col-span-2">Campaign Builder</h2>
      {prefiltered ? (
        <p role="status" className="rounded-md bg-pale-green p-2 text-sm font-semibold text-forest sm:col-span-2">
          {PREFILTER_BANNER}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-md bg-locked p-2 text-sm font-semibold text-cutoff sm:col-span-2">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="rounded-md bg-pale-green p-2 text-sm font-semibold text-forest sm:col-span-2">
          {message}
        </p>
      ) : null}
      <label className="text-xs font-bold">
        Name
        <input className={field} value={form.name} maxLength={120} required onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="text-xs font-bold">
        Channel
        <select className={field} value={form.channel} onChange={(e) => set({ channel: e.target.value as Channel })}>
          <option value="IN_APP">IN_APP</option>
          <option value="WHATSAPP">WHATSAPP</option>
          <option value="BOTH">BOTH</option>
        </select>
      </label>
      {wa ? (
        <label className="text-xs font-bold sm:col-span-2">
          WhatsApp template name
          <input className={field} value={form.template_name} maxLength={120} required onChange={(e) => set({ template_name: e.target.value })} />
        </label>
      ) : null}
      <label className="text-xs font-bold sm:col-span-2">
        Message body
        <textarea className={field} rows={3} value={form.message_body} maxLength={1000} required onChange={(e) => set({ message_body: e.target.value })} />
      </label>
      <label className="text-xs font-bold">
        Schedule
        <select className={field} value={form.schedule_type} onChange={(e) => set({ schedule_type: e.target.value as ScheduleType })}>
          <option value="INSTANT">INSTANT</option>
          <option value="ONCE">ONCE</option>
          <option value="RECURRING_DAILY">RECURRING_DAILY</option>
        </select>
      </label>
      {form.schedule_type === 'ONCE' ? (
        <label className="text-xs font-bold">
          Scheduled date (IST)
          <input type="date" className={field} value={form.scheduled_date} required onChange={(e) => set({ scheduled_date: e.target.value })} />
        </label>
      ) : null}
      {form.schedule_type !== 'INSTANT' ? (
        <label className="text-xs font-bold">
          Run time (IST)
          <input type="time" className={field} value={form.run_time_ist} required onChange={(e) => set({ run_time_ist: e.target.value })} />
        </label>
      ) : null}

      <h3 className="font-display text-base font-extrabold sm:col-span-2">Audience</h3>
      <label className="text-xs font-bold">
        Audience
        <select className={field} value={form.audience} onChange={(e) => set({ audience: e.target.value as Audience })}>
          <option value="ALL_CUSTOMERS">ALL_CUSTOMERS</option>
          <option value="ACTIVE_SUBSCRIBERS">ACTIVE_SUBSCRIBERS</option>
          <option value="LOW_BALANCE_SUBSCRIBERS">LOW_BALANCE_SUBSCRIBERS</option>
        </select>
      </label>
      <label className="text-xs font-bold">
        Category
        <select className={field} value={form.category} onChange={(e) => set({ category: e.target.value as Category })}>
          <option value="MARKETING">MARKETING</option>
          <option value="TRANSACTIONAL">TRANSACTIONAL</option>
        </select>
      </label>
      <label className="text-xs font-bold">
        SKU variant (optional)
        <select className={field} value={form.variant_id} onChange={(e) => set({ variant_id: e.target.value })}>
          <option value="">Any variant</option>
          {variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-bold">
        Parent product (optional)
        <select className={field} value={form.parent_product_id} onChange={(e) => set({ parent_product_id: e.target.value })}>
          <option value="">Any product</option>
          {parents.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-bold">
        Service zone (optional)
        <select className={field} value={form.service_zone_id} onChange={(e) => set({ service_zone_id: e.target.value })}>
          <option value="">Any zone</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </select>
      </label>
      {form.audience === 'LOW_BALANCE_SUBSCRIBERS' ? (
        <label className="text-xs font-bold">
          Max balance (₹, optional)
          <input className={field} inputMode="decimal" value={form.max_balance_inr} onChange={(e) => set({ max_balance_inr: e.target.value })} />
        </label>
      ) : null}
      <label className="text-xs font-bold sm:col-span-2">
        Link URL (optional, relative path or https://)
        <input className={field} value={form.link_url} maxLength={500} onChange={(e) => set({ link_url: e.target.value })} />
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button type="button" className={btn} disabled={busy} onClick={onPreview}>
          Preview Audience &amp; WhatsApp Cost
        </button>
        <button type="submit" className={btnPrimary} disabled={busy}>
          Create Campaign
        </button>
      </div>
      {preview ? (
        <div className="sm:col-span-2">
          <CampaignCostPreviewCard preview={preview} />
        </div>
      ) : null}
    </form>
  );
}

export function CampaignListTable({
  campaigns,
  busyId = null,
  sendResults = {},
  error = null,
  onToggle,
  onSend,
}: {
  campaigns: readonly CampaignRow[];
  busyId?: string | null;
  sendResults?: Record<string, string>;
  error?: string | null;
  onToggle?: (c: CampaignRow) => void;
  onSend?: (c: CampaignRow) => void;
}) {
  return (
    <div className="space-y-2">
      {error ? (
        <p role="alert" className="rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-md border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-pale-green text-xs uppercase">
            <tr>
              <th className="p-2">Name</th>
              <th className="p-2">Channel</th>
              <th className="p-2">Schedule</th>
              <th className="p-2">Status</th>
              <th className="p-2">Last run (IST)</th>
              <th className="p-2">Created</th>
              <th className="p-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.id} data-campaign-id={c.id} className="border-t border-line align-top">
                <td className="p-2 font-semibold">{c.name}</td>
                <td className="p-2">{c.channel}</td>
                <td className="p-2">
                  {c.schedule_type}
                  {c.scheduled_date ? ` · ${c.scheduled_date}` : ''}
                  {c.run_time_ist ? ` · ${c.run_time_ist}` : ''}
                </td>
                <td className="p-2">
                  <span className={`${badge} ${c.is_enabled ? 'bg-pale-green text-forest' : 'bg-skipped text-muted'}`}>
                    {c.is_enabled ? 'ON' : 'OFF'}
                  </span>
                </td>
                <td className="p-2">{c.last_run_ist_date ?? '—'}</td>
                <td className="p-2">{c.created_at}</td>
                <td className="p-2">
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn} disabled={busyId === c.id} onClick={() => onToggle?.(c)}>
                      {c.is_enabled ? 'Turn OFF' : 'Turn ON'}
                    </button>
                    <button type="button" className={btnPrimary} disabled={!c.is_enabled || busyId === c.id} onClick={() => onSend?.(c)}>
                      Send / Fan-Out Now
                    </button>
                  </div>
                  {sendResults[c.id] ? (
                    <p role="status" className="mt-1 text-xs font-semibold text-forest">
                      {sendResults[c.id]}
                    </p>
                  ) : null}
                </td>
              </tr>
            ))}
            {campaigns.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-3 text-muted">
                  No campaigns yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminCampaignsClient({
  initialCampaigns,
  parents,
  zones,
  initialVariantId,
}: {
  initialCampaigns: readonly CampaignRow[];
  parents: readonly CatalogParent[];
  zones: readonly ZoneRow[];
  initialVariantId: string | null;
}) {
  const [campaigns, setCampaigns] = useState<readonly CampaignRow[]>(initialCampaigns);
  const [form, setForm] = useState<CampaignFormState>(() => initialFormState(initialVariantId));
  const [preview, setPreview] = useState<CampaignPreviewData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [sendResults, setSendResults] = useState<Record<string, string>>({});

  const jsonInit = (method: string, body?: unknown): RequestInit => ({
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const reload = useCallback(async () => {
    const res = await fetch('/api/admin/campaigns', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(await readError(res));
    const data = (await res.json()) as { campaigns: CampaignRow[] };
    setCampaigns(data.campaigns);
  }, []);

  const doPreview = async () => {
    setError(null);
    setMessage(null);
    const built = buildFilterJson(form);
    if ('error' in built) {
      setError(built.error);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaigns?preview=1', jsonInit('POST', { channel: form.channel, filter_json: built.filter_json }));
      if (!res.ok) {
        setError(await readError(res));
        return;
      }
      setPreview((await res.json()) as CampaignPreviewData);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  const doCreate = async () => {
    setError(null);
    setMessage(null);
    const built = buildFilterJson(form);
    if ('error' in built) {
      setError(built.error);
      return;
    }
    const payload: Record<string, unknown> = {
      name: form.name,
      channel: form.channel,
      message_body: form.message_body,
      filter_json: built.filter_json,
      schedule_type: form.schedule_type,
    };
    if (form.channel !== 'IN_APP') payload.template_name = form.template_name;
    if (form.schedule_type === 'ONCE') payload.scheduled_date = form.scheduled_date;
    if (form.schedule_type !== 'INSTANT') payload.run_time_ist = form.run_time_ist;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/campaigns', jsonInit('POST', payload));
      if (res.status !== 201) {
        setError(await readError(res));
        return;
      }
      const data = (await res.json()) as { preview: CampaignPreviewData };
      setPreview(data.preview);
      setMessage('Campaign created.');
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  const doToggle = async (c: CampaignRow) => {
    setListError(null);
    setBusyId(c.id);
    try {
      const res = await fetch(`/api/admin/campaigns/${c.id}`, jsonInit('PATCH', { is_enabled: !c.is_enabled }));
      if (!res.ok) {
        setListError(await readError(res));
        return;
      }
      await reload();
    } catch (e) {
      setListError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusyId(null);
    }
  };

  const doSend = async (c: CampaignRow) => {
    setListError(null);
    setBusyId(c.id);
    try {
      const res = await fetch(`/api/admin/campaigns/${c.id}/send`, jsonInit('POST'));
      if (!res.ok) {
        setListError(await readError(res));
        return;
      }
      const data = (await res.json()) as { rpc_result?: Record<string, unknown> | null };
      const r = data.rpc_result ?? {};
      const num = (v: unknown) => (typeof v === 'number' ? v : 0);
      setSendResults((prev) => ({
        ...prev,
        [c.id]: `Fan-out complete: ${num(r.in_app_inserted)} in-app, ${num(r.outbox_inserted)} WhatsApp queued.`,
      }));
      await reload();
    } catch (e) {
      setListError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <h1 className="font-display text-2xl font-extrabold text-forest">Campaigns</h1>
      <CampaignBuilderForm
        form={form}
        parents={parents}
        zones={zones}
        prefiltered={initialVariantId !== null}
        busy={busy}
        error={error}
        message={message}
        preview={preview}
        onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
        onPreview={() => void doPreview()}
        onCreate={() => void doCreate()}
      />
      <CampaignListTable
        campaigns={campaigns}
        busyId={busyId}
        sendResults={sendResults}
        error={listError}
        onToggle={(c) => void doToggle(c)}
        onSend={(c) => void doSend(c)}
      />
    </div>
  );
}
