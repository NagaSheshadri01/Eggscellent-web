'use client';

import dynamic from 'next/dynamic';
import { useRef, useState } from 'react';
import type {
  listAdminCmsSettings,
  listAdminDeliverySlots,
  listAdminFeeConfigs,
  listAdminServiceZones,
  listStoreLegalProfiles,
} from '@/server/domain/admin-settings.service';
import type { AddressReevaluationSummary } from '@/server/domain/geo.service';
import { POLICY_SLUGS, serviceZonePolygonSchema, validateContiguousSlabs } from '@/shared/schemas/admin-config';
import type { DeliveryFeeSlab, PolicySlug, ServiceZonePolygon } from '@/shared/schemas/admin-config';
import { formatInr, paiseToRupeesString } from '@/shared/utils/money';
import { SafeMarkdown } from '@/components/storefront/SafeMarkdown';
import { parseInrToPaise } from './ManualWalletModal';

const ServiceZoneEditorMap = dynamic(() => import('@/components/map/ServiceZoneEditorMap'), { ssr: false });

export type ZoneRow = Awaited<ReturnType<typeof listAdminServiceZones>>['zones'][number];
export type SlotRow = Awaited<ReturnType<typeof listAdminDeliverySlots>>['slots'][number];
export type FeeConfigRow = Awaited<ReturnType<typeof listAdminFeeConfigs>>['fee_configs'][number];
export type CmsSettingRow = Awaited<ReturnType<typeof listAdminCmsSettings>>['settings'][number];
export type LegalProfileRow = Awaited<ReturnType<typeof listStoreLegalProfiles>>['profiles'][number];

const btn =
  'rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60';
const btnPrimary =
  'rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:bg-disabled';
const field = 'mt-1 w-full rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';
const card = 'rounded-md border border-line bg-white p-4';
const label = 'flex flex-col text-xs font-bold';

/* ───────────── Pure state-merge helpers (live state survives tab switches) ───────────── */

export function mergeUpdatedZone(zones: readonly ZoneRow[], saved: ZoneRow): ZoneRow[] {
  return zones.some((z) => z.id === saved.id) ? zones.map((z) => (z.id === saved.id ? saved : z)) : [...zones, saved];
}

export function mergeUpdatedSlot(slots: readonly SlotRow[], saved: SlotRow): SlotRow[] {
  const merged = slots.some((s) => s.id === saved.id) ? slots.map((s) => (s.id === saved.id ? saved : s)) : [...slots, saved];
  return merged.sort((a, b) => a.sort_order - b.sort_order);
}

export function mergeUpdatedFeeConfig(configs: readonly FeeConfigRow[], saved: FeeConfigRow): FeeConfigRow[] {
  return configs.some((c) => c.applies_to === saved.applies_to)
    ? configs.map((c) => (c.applies_to === saved.applies_to ? saved : c))
    : [...configs, saved];
}

export function mergeUpdatedCmsSetting(settings: readonly CmsSettingRow[], saved: CmsSettingRow): CmsSettingRow[] {
  return settings.some((s) => s.key === saved.key) ? settings.map((s) => (s.key === saved.key ? saved : s)) : [...settings, saved];
}

export function prependLegalProfile(profiles: readonly LegalProfileRow[], created: LegalProfileRow): LegalProfileRow[] {
  return [created, ...profiles.filter((p) => p.id !== created.id)].sort(
    (a, b) => b.effective_from.localeCompare(a.effective_from) || b.id - a.id,
  );
}

/** Local list seeded from props; every update also notifies the (optional) parent so a remount sees it. */
function useLiveList<T>(initial: T[], onChange?: (next: T[]) => void) {
  const [list, setList] = useState(initial);
  const latest = useRef(initial);
  const apply = (fn: (prev: T[]) => T[]) => {
    const next = fn(latest.current);
    latest.current = next;
    setList(next);
    onChange?.(next);
  };
  return [list, apply] as const;
}

type ApiResult<T> ={ ok: true; data: T } | { ok: false; code: string; message: string };

async function sendJson<T>(url: string, method: 'POST' | 'PATCH' | 'PUT', body: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      return { ok: false, code: err?.error?.code ?? 'ERROR', message: err?.error?.message ?? 'Saving failed. Please try again.' };
    }
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, code: 'NETWORK', message: 'Network error. Please try again.' };
  }
}

function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="mt-2 rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
      {text}
    </p>
  ) : null;
}

function Badge({ children, tone = 'green' }: { children: string; tone?: 'green' | 'gray' | 'yellow' }) {
  const cls = tone === 'green' ? 'bg-pale-green' : tone === 'yellow' ? 'bg-pale-yellow' : 'bg-skipped';
  return <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${cls}`}>{children}</span>;
}

/* ───────────────────────── Service zones ───────────────────────── */

export function ZoneReevaluationBanner({ reevaluation }: { reevaluation: AddressReevaluationSummary }) {
  const n = reevaluation.newlyUnserviceableActiveSubscriberCount;
  return (
    <div role="status" className="rounded-md border border-line bg-pale-green p-3 text-sm">
      <p className="font-bold">Saved addresses re-evaluated against the active zones.</p>
      <p>{`Total evaluated: ${reevaluation.totalEvaluated} · Updated: ${reevaluation.updatedCount}`}</p>
      {n > 0 ? (
        <p role="alert" className="mt-2 rounded-md border-2 border-gold bg-pale-yellow p-2 font-bold text-cutoff">
          {`${n} active subscriber${n === 1 ? '' : 's'} now ${n === 1 ? 'has' : 'have'} a canonical subscription address that became unserviceable.`}
        </p>
      ) : null}
    </div>
  );
}

type ZoneForm = {
  id: string | null;
  name: string;
  lat: string;
  lng: string;
  polygonText: string;
  polygon: ServiceZonePolygon | null;
  isActive: boolean;
};

const emptyZone: ZoneForm = { id: null, name: '', lat: '', lng: '', polygonText: '', polygon: null, isActive: true };

function parsePolygonText(text: string): ServiceZonePolygon | null {
  try {
    const parsed = serviceZonePolygonSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function ServiceZonesSection({
  zones: initialZones,
  onZonesChange,
}: {
  zones: ZoneRow[];
  onZonesChange?: (next: ZoneRow[]) => void;
}) {
  const [zones, applyZones] = useLiveList(initialZones, onZonesChange);
  const [form, setForm] = useState<ZoneForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reevaluation, setReevaluation] = useState<AddressReevaluationSummary | null>(null);

  const latNum = form && form.lat.trim() !== '' ? Number(form.lat) : NaN;
  const lngNum = form && form.lng.trim() !== '' ? Number(form.lng) : NaN;
  const hub = Number.isFinite(latNum) && Number.isFinite(lngNum) ? { lat: latNum, lng: lngNum } : null;

  function edit(z: ZoneRow) {
    const polygon = parsePolygonText(JSON.stringify(z.polygon_geojson));
    setError(null);
    setForm({
      id: z.id,
      name: z.name,
      lat: String(z.hub_lat),
      lng: String(z.hub_lng),
      polygonText: JSON.stringify(z.polygon_geojson, null, 2),
      polygon,
      isActive: z.is_active,
    });
  }

  async function save() {
    if (!form) return;
    if (form.name.trim().length < 2) return setError('Zone name must be at least 2 characters.');
    if (!hub) return setError('Enter valid Hub Lat/Lng values.');
    if (!form.polygon) return setError('Draw a polygon (at least 3 vertices) or paste valid closed GeoJSON Polygon/MultiPolygon.');
    setBusy(true);
    setError(null);
    const payload = { name: form.name.trim(), hub_lat: hub.lat, hub_lng: hub.lng, polygon_geojson: form.polygon, is_active: form.isActive };
    const res = await sendJson<{ zone: ZoneRow; reevaluation: AddressReevaluationSummary }>(
      form.id ? `/api/admin/zones/${form.id}` : '/api/admin/zones',
      form.id ? 'PATCH' : 'POST',
      payload,
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    const saved = res.data.zone;
    applyZones((prev) => mergeUpdatedZone(prev, saved));
    setReevaluation(res.data.reevaluation);
    setForm(null);
  }

  return (
    <section className="space-y-3" aria-label="Service zones">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-extrabold">Service Zones</h2>
        <button type="button" className={btnPrimary} onClick={() => { setError(null); setForm({ ...emptyZone }); }}>
          Create Zone
        </button>
      </div>
      {reevaluation ? <ZoneReevaluationBanner reevaluation={reevaluation} /> : null}
      {zones.length === 0 ? <p className="text-sm text-muted">No service zones yet.</p> : null}
      <ul className="space-y-2">
        {zones.map((z) => (
          <li key={z.id} className={`${card} flex flex-wrap items-center justify-between gap-2`}>
            <div>
              <span className="font-bold">{z.name}</span>{' '}
              <Badge tone={z.is_active ? 'green' : 'gray'}>{z.is_active ? 'Active' : 'Inactive'}</Badge>
              <p className="text-xs text-muted">{`Hub Lat/Lng: ${z.hub_lat}, ${z.hub_lng}`}</p>
            </div>
            <button type="button" className={btn} onClick={() => edit(z)}>
              Edit
            </button>
          </li>
        ))}
      </ul>
      {form ? (
        <div className={`${card} space-y-2`}>
          <h3 className="font-display font-extrabold">{form.id ? 'Edit Zone' : 'Create Zone'}</h3>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className={label}>
              Name
              <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} />
            </label>
            <label className={label}>
              Hub Lat
              <input type="text" inputMode="decimal" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} className={field} />
            </label>
            <label className={label}>
              Hub Lng
              <input type="text" inputMode="decimal" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} className={field} />
            </label>
          </div>
          <ServiceZoneEditorMap
            polygon={form.polygon}
            hub={hub}
            onChangePolygon={(p) =>
              setForm((f) => (f ? { ...f, polygon: p, polygonText: p ? JSON.stringify(p, null, 2) : '' } : f))
            }
            onChangeHub={(h) => setForm((f) => (f ? { ...f, lat: h.lat.toFixed(6), lng: h.lng.toFixed(6) } : f))}
          />
          <label className={label}>
            GeoJSON Polygon / MultiPolygon
            <textarea
              rows={6}
              value={form.polygonText}
              onChange={(e) => setForm({ ...form, polygonText: e.target.value, polygon: parsePolygonText(e.target.value) })}
              className={`${field} font-mono text-xs`}
            />
          </label>
          {form.polygonText.trim() !== '' && !form.polygon ? (
            <p className="text-xs font-semibold text-cutoff">GeoJSON is not a valid closed Polygon/MultiPolygon yet.</p>
          ) : null}
          <label className="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            is_active
          </label>
          <ErrorLine text={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => setForm(null)}>
              Cancel
            </button>
            <button type="button" className={btnPrimary} disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save Zone'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/* ───────────────────────── Delivery slots ───────────────────────── */

type SlotForm = {
  id: string | null;
  name: string;
  slotType: 'MORNING_SUB' | 'ONE_TIME';
  windowStart: string;
  windowEnd: string;
  cutoff: string;
  isExpress: boolean;
  modType: 'NONE' | 'SURCHARGE' | 'MIN_FLOOR';
  modInr: string;
  isActive: boolean;
  sortOrder: string;
};

const emptySlot: SlotForm = {
  id: null,
  name: '',
  slotType: 'ONE_TIME',
  windowStart: '',
  windowEnd: '',
  cutoff: '',
  isExpress: false,
  modType: 'NONE',
  modInr: '0',
  isActive: true,
  sortOrder: '0',
};

const hhmm = (t: string) => t.slice(0, 5);

export function DeliverySlotsSection({
  slots: initialSlots,
  onSlotsChange,
}: {
  slots: SlotRow[];
  onSlotsChange?: (next: SlotRow[]) => void;
}) {
  const [slots, applySlots] = useLiveList(initialSlots, onSlotsChange);
  const [form, setForm] = useState<SlotForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function edit(s: SlotRow) {
    setError(null);
    setForm({
      id: s.id,
      name: s.name,
      slotType: s.slot_type,
      windowStart: hhmm(s.window_start),
      windowEnd: hhmm(s.window_end),
      cutoff: s.cutoff_time ? hhmm(s.cutoff_time) : '',
      isExpress: s.is_express,
      modType: s.express_modifier_type,
      modInr: paiseToRupeesString(s.express_modifier_paise),
      isActive: s.is_active,
      sortOrder: String(s.sort_order),
    });
  }

  async function save() {
    if (!form) return;
    const sort = Number(form.sortOrder);
    if (form.name.trim() === '' || form.windowStart === '' || form.windowEnd === '') return setError('Name and delivery window are required.');
    if (!Number.isInteger(sort) || sort < 0) return setError('Sort order must be a non-negative whole number.');
    const morning = form.slotType === 'MORNING_SUB';
    if (!morning && form.cutoff === '') return setError('A One-Time slot requires a cutoff time.');
    const express = !morning && form.isExpress;
    const modType = express ? form.modType : 'NONE';
    const modPaise = express && modType !== 'NONE' ? parseInrToPaise(form.modInr) : 0;
    if (modPaise === null) return setError('Enter a valid express modifier amount (max 2 decimals).');
    const payload = {
      name: form.name.trim(),
      slot_type: form.slotType,
      window_start: form.windowStart,
      window_end: form.windowEnd,
      cutoff_time: morning ? null : form.cutoff,
      is_express: express,
      express_modifier_type: modType,
      express_modifier_paise: modPaise,
      is_active: form.isActive,
      sort_order: sort,
    };
    setBusy(true);
    setError(null);
    const res = await sendJson<{ slot: SlotRow }>(
      form.id ? `/api/admin/slots/${form.id}` : '/api/admin/slots',
      form.id ? 'PATCH' : 'POST',
      payload,
    );
    setBusy(false);
    if (!res.ok) {
      return setError(
        res.code === 'ACTIVE_MORNING_SLOT_EXISTS'
          ? 'Another Morning Subscription slot is already active. Deactivate it first — only one may be active at a time.'
          : res.message,
      );
    }
    const saved = res.data.slot;
    applySlots((prev) => mergeUpdatedSlot(prev, saved));
    setForm(null);
  }

  const morning = form?.slotType === 'MORNING_SUB';

  return (
    <section className="space-y-3" aria-label="Delivery slots">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-extrabold">Delivery Slots</h2>
        <button type="button" className={btnPrimary} onClick={() => { setError(null); setForm({ ...emptySlot }); }}>
          Create Slot
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-muted">
              <th className="px-2 py-1">Name</th>
              <th className="px-2 py-1">Type</th>
              <th className="px-2 py-1">Window</th>
              <th className="px-2 py-1">Cutoff</th>
              <th className="px-2 py-1">Express</th>
              <th className="px-2 py-1">Status</th>
              <th className="px-2 py-1">Sort</th>
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {slots.map((s) => (
              <tr key={s.id} className="border-t border-line">
                <td className="px-2 py-2 font-bold">{s.name}</td>
                <td className="px-2 py-2">{s.slot_type}</td>
                <td className="px-2 py-2">{`${hhmm(s.window_start)}–${hhmm(s.window_end)}`}</td>
                <td className="px-2 py-2">{s.cutoff_time ? hhmm(s.cutoff_time) : 'None (Morning Cutoff)'}</td>
                <td className="px-2 py-2">
                  {s.is_express ? (
                    <Badge tone="yellow">{`Express ${s.express_modifier_type}${s.express_modifier_type === 'NONE' ? '' : ` ${formatInr(s.express_modifier_paise)}`}`}</Badge>
                  ) : (
                    <span className="text-muted">Standard</span>
                  )}
                </td>
                <td className="px-2 py-2">
                  <Badge tone={s.is_active ? 'green' : 'gray'}>{s.is_active ? 'Active' : 'Inactive'}</Badge>
                </td>
                <td className="px-2 py-2">{s.sort_order}</td>
                <td className="px-2 py-2">
                  <button type="button" className={btn} onClick={() => edit(s)}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {slots.length === 0 ? <p className="text-sm text-muted">No delivery slots yet.</p> : null}
      </div>
      {form ? (
        <div className={`${card} space-y-2`}>
          <h3 className="font-display font-extrabold">{form.id ? 'Edit Slot' : 'Create Slot'}</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className={label}>
              Name
              <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} />
            </label>
            <label className={label}>
              Slot type
              <select
                value={form.slotType}
                onChange={(e) =>
                  e.target.value === 'MORNING_SUB'
                    ? setForm({ ...form, slotType: 'MORNING_SUB', cutoff: '', isExpress: false, modType: 'NONE', modInr: '0' })
                    : setForm({ ...form, slotType: 'ONE_TIME' })
                }
                className={field}
              >
                <option value="ONE_TIME">ONE_TIME</option>
                <option value="MORNING_SUB">MORNING_SUB</option>
              </select>
            </label>
            <label className={label}>
              Window start
              <input type="time" value={form.windowStart} onChange={(e) => setForm({ ...form, windowStart: e.target.value })} className={field} />
            </label>
            <label className={label}>
              Window end
              <input type="time" value={form.windowEnd} onChange={(e) => setForm({ ...form, windowEnd: e.target.value })} className={field} />
            </label>
            <label className={label}>
              Cutoff time
              <input
                type="time"
                value={morning ? '' : form.cutoff}
                disabled={morning}
                onChange={(e) => setForm({ ...form, cutoff: e.target.value })}
                className={field}
              />
            </label>
            <label className={label}>
              Sort order
              <input type="text" inputMode="numeric" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} className={field} />
            </label>
          </div>
          {morning ? (
            <p className="rounded-md bg-pale-yellow p-2 text-xs">Single active Morning Subscription slot — cutoff_time is always NULL</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={form.isExpress} onChange={(e) => setForm({ ...form, isExpress: e.target.checked })} />
                is_express
              </label>
              <label className={label}>
                Express modifier type
                <select
                  value={form.modType}
                  disabled={!form.isExpress}
                  onChange={(e) => setForm({ ...form, modType: e.target.value as SlotForm['modType'] })}
                  className={field}
                >
                  <option value="NONE">NONE</option>
                  <option value="SURCHARGE">SURCHARGE</option>
                  <option value="MIN_FLOOR">MIN_FLOOR</option>
                </select>
              </label>
              <label className={label}>
                Modifier (₹)
                <input
                  type="text"
                  inputMode="decimal"
                  value={form.modInr}
                  disabled={!form.isExpress || form.modType === 'NONE'}
                  onChange={(e) => setForm({ ...form, modInr: e.target.value })}
                  className={field}
                />
              </label>
            </div>
          )}
          <label className="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            is_active
          </label>
          <ErrorLine text={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => setForm(null)}>
              Cancel
            </button>
            <button type="button" className={btnPrimary} disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save Slot'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/* ───────────────────────── Delivery fee configs ───────────────────────── */

type SlabRow = { min: string; max: string; fee: string };
type FeeForm = { mov: string; grace: string; mode: 'SLABS' | 'BASE_PLUS_KM'; base: string; perKm: string; slabs: SlabRow[] };

function slabRowsFromJson(json: unknown): SlabRow[] {
  if (!Array.isArray(json)) return [];
  return json.map((raw) => {
    const s = (raw ?? {}) as { min_km?: unknown; max_km?: unknown; fee_paise?: unknown };
    return {
      min: typeof s.min_km === 'number' ? String(s.min_km) : '',
      max: typeof s.max_km === 'number' ? String(s.max_km) : '',
      fee: typeof s.fee_paise === 'number' ? paiseToRupeesString(s.fee_paise) : '',
    };
  });
}

export function parseSlabRows(rows: SlabRow[]): { slabs: DeliveryFeeSlab[] } | { error: string } {
  const slabs: DeliveryFeeSlab[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]!;
    const n = i + 1;
    const min = r.min.trim() === '' ? NaN : Number(r.min);
    if (!Number.isFinite(min) || min < 0) return { error: `Slab ${n}: min_km must be a number ≥ 0.` };
    let max: number | null = null;
    if (r.max.trim() !== '') {
      max = Number(r.max);
      if (!Number.isFinite(max) || max <= min) return { error: `Slab ${n}: max_km must be greater than min_km (or blank for open-ended).` };
    }
    const fee = parseInrToPaise(r.fee);
    if (fee === null) return { error: `Slab ${n}: enter a valid fee in ₹ (max 2 decimals).` };
    slabs.push({ min_km: min, max_km: max, fee_paise: fee });
  }
  return { slabs };
}

function FeeConfigCard({
  scope,
  config,
  onSaved,
}: {
  scope: 'SUBSCRIPTION' | 'ONE_TIME';
  config: FeeConfigRow | undefined;
  onSaved?: (saved: FeeConfigRow) => void;
}) {
  const [form, setForm] = useState<FeeForm>(() => ({
    mov: config ? paiseToRupeesString(config.mov_free_above_paise) : '',
    grace: config ? String(config.grace_buffer_km) : '0',
    mode: config?.pricing_mode ?? 'SLABS',
    base: config ? paiseToRupeesString(config.base_fee_paise) : '0',
    perKm: config ? paiseToRupeesString(config.per_km_fee_paise) : '0',
    slabs: config ? slabRowsFromJson(config.slabs_json) : [{ min: '0', max: '', fee: '' }],
  }));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const parsed = parseSlabRows(form.slabs);
  let slabError: string | null = null;
  if (form.mode === 'SLABS') {
    if ('error' in parsed) slabError = parsed.error;
    else {
      const check = validateContiguousSlabs(parsed.slabs);
      if (!check.ok) slabError = `${check.message} (slab ${check.index + 1})`;
    }
  }

  const setSlab = (i: number, patch: Partial<SlabRow>) =>
    setForm((f) => ({ ...f, slabs: f.slabs.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) }));

  async function save() {
    const mov = parseInrToPaise(form.mov);
    const base = parseInrToPaise(form.base);
    const perKm = parseInrToPaise(form.perKm);
    const grace = Number(form.grace);
    if (mov === null) return setMsg({ ok: false, text: 'Enter a valid free-delivery minimum (₹).' });
    if (base === null || perKm === null) return setMsg({ ok: false, text: 'Enter valid base and per-km fees (₹).' });
    if (!Number.isFinite(grace) || grace < 0 || grace > 10) return setMsg({ ok: false, text: 'Grace buffer must be between 0 and 10 km.' });
    if (slabError) return setMsg({ ok: false, text: slabError });
    setBusy(true);
    setMsg(null);
    const res = await sendJson<{ fee_config: FeeConfigRow }>('/api/admin/fees', 'PUT', {
      applies_to: scope,
      mov_free_above_paise: mov,
      grace_buffer_km: grace,
      pricing_mode: form.mode,
      slabs_json: 'slabs' in parsed ? parsed.slabs : [],
      base_fee_paise: base,
      per_km_fee_paise: perKm,
    });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.message });
    onSaved?.(res.data.fee_config);
    setMsg({ ok: true, text: 'Saved.' });
  }

  return (
    <article className={`${card} space-y-2`} data-scope={scope}>
      <h3 className="font-display font-extrabold">{scope}</h3>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className={label}>
          Free delivery above (₹)
          <input type="text" inputMode="decimal" value={form.mov} onChange={(e) => setForm({ ...form, mov: e.target.value })} className={field} />
        </label>
        <label className={label}>
          Grace buffer (km)
          <input type="text" inputMode="decimal" value={form.grace} onChange={(e) => setForm({ ...form, grace: e.target.value })} className={field} />
        </label>
        <label className={label}>
          Pricing mode
          <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value === 'SLABS' ? 'SLABS' : 'BASE_PLUS_KM' })} className={field}>
            <option value="SLABS">SLABS</option>
            <option value="BASE_PLUS_KM">BASE_PLUS_KM</option>
          </select>
        </label>
        <label className={label}>
          Base fee (₹)
          <input type="text" inputMode="decimal" value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value })} className={field} />
        </label>
        <label className={label}>
          Per-km fee (₹)
          <input type="text" inputMode="decimal" value={form.perKm} onChange={(e) => setForm({ ...form, perKm: e.target.value })} className={field} />
        </label>
      </div>
      {form.mode === 'SLABS' ? (
        <div>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-muted">
                <th className="px-2 py-1">min_km</th>
                <th className="px-2 py-1">max_km (blank = open-ended)</th>
                <th className="px-2 py-1">Fee (₹)</th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {form.slabs.map((s, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-2 py-1">
                    <input aria-label={`Slab ${i + 1} min_km`} type="text" inputMode="decimal" value={s.min} onChange={(e) => setSlab(i, { min: e.target.value })} className={field} />
                  </td>
                  <td className="px-2 py-1">
                    <input aria-label={`Slab ${i + 1} max_km`} type="text" inputMode="decimal" value={s.max} onChange={(e) => setSlab(i, { max: e.target.value })} className={field} />
                  </td>
                  <td className="px-2 py-1">
                    <input aria-label={`Slab ${i + 1} fee`} type="text" inputMode="decimal" value={s.fee} onChange={(e) => setSlab(i, { fee: e.target.value })} className={field} />
                  </td>
                  <td className="px-2 py-1">
                    <button type="button" className={btn} onClick={() => setForm({ ...form, slabs: form.slabs.filter((_, idx) => idx !== i) })}>
                      Remove Slab
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className={`${btn} mt-2`} onClick={() => setForm({ ...form, slabs: [...form.slabs, { min: '', max: '', fee: '' }] })}>
            Add Slab
          </button>
          {slabError ? (
            <p role="alert" className="mt-2 rounded-md bg-locked p-2 text-xs font-semibold text-cutoff">{`Slab validation: ${slabError}`}</p>
          ) : null}
        </div>
      ) : null}
      {msg ? (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-sm font-semibold ${msg.ok ? 'text-forest' : 'text-cutoff'}`}>
          {msg.text}
        </p>
      ) : null}
      <div className="flex justify-end">
        <button type="button" className={btnPrimary} disabled={busy || slabError !== null} onClick={() => void save()}>
          {busy ? 'Saving…' : `Save ${scope} Fees`}
        </button>
      </div>
    </article>
  );
}

export function FeeConfigsSection({
  feeConfigs: initialFeeConfigs,
  onFeeConfigsChange,
}: {
  feeConfigs: FeeConfigRow[];
  onFeeConfigsChange?: (next: FeeConfigRow[]) => void;
}) {
  const [feeConfigs, applyFeeConfigs] = useLiveList(initialFeeConfigs, onFeeConfigsChange);
  const onSaved = (saved: FeeConfigRow) => applyFeeConfigs((prev) => mergeUpdatedFeeConfig(prev, saved));
  return (
    <section className="space-y-3" aria-label="Delivery fees">
      <h2 className="font-display text-lg font-extrabold">Delivery Fees</h2>
      <FeeConfigCard scope="SUBSCRIPTION" config={feeConfigs.find((c) => c.applies_to === 'SUBSCRIPTION')} onSaved={onSaved} />
      <FeeConfigCard scope="ONE_TIME" config={feeConfigs.find((c) => c.applies_to === 'ONE_TIME')} onSaved={onSaved} />
    </section>
  );
}

/* ───────────────────────── CMS & policies ───────────────────────── */

type FieldDef = { name: string; label: string; kind: 'inr' | 'int' | 'text' | 'textarea' };
type ToValue = (v: Record<string, string>) => { value: Record<string, unknown> } | { error: string };

function valueOf(settings: CmsSettingRow[], key: string): Record<string, unknown> {
  const raw = settings.find((s) => s.key === key)?.value_json;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}
const strOf = (v: Record<string, unknown>, k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '');
const numStr = (v: Record<string, unknown>, k: string) => (typeof v[k] === 'number' ? String(v[k]) : '');
const inrStr = (v: Record<string, unknown>, k: string) => (typeof v[k] === 'number' ? paiseToRupeesString(v[k] as number) : '');

const intIn = (raw: string, min: number, max: number): number | null => {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
};

const walletToValue: ToValue = (v) => {
  const cap = parseInrToPaise(v.global_max_wallet_balance_paise ?? '');
  const warn = parseInrToPaise(v.type1_low_balance_warning_paise ?? '');
  if (cap === null || cap <= 0) return { error: 'Enter a valid wallet balance cap (₹ > 0).' };
  if (warn === null) return { error: 'Enter a valid low-balance warning amount (₹).' };
  return { value: { global_max_wallet_balance_paise: cap, type1_low_balance_warning_paise: warn } };
};

const codToValue: ToValue = (v) => {
  const max = parseInrToPaise(v.max_cod_order_paise ?? '');
  const open = intIn(v.max_open_cod_orders ?? '', 1, 50);
  const cooldown = intIn(v.cod_cooldown_seconds ?? '', 0, 86400);
  if (max === null || max <= 0) return { error: 'Enter a valid max COD order amount (₹ > 0).' };
  if (open === null) return { error: 'Max open COD orders must be a whole number from 1 to 50.' };
  if (cooldown === null) return { error: 'COD cooldown must be whole seconds from 0 to 86400.' };
  return { value: { max_cod_order_paise: max, max_open_cod_orders: open, cod_cooldown_seconds: cooldown } };
};

const textToValue =
  (names: string[]): ToValue =>
  (v) => ({ value: Object.fromEntries(names.map((n) => [n, (v[n] ?? '').trim()])) });

const CARE_FIELDS: FieldDef[] = [
  'legal_entity',
  'trade_name',
  'customer_care_phone',
  'customer_care_email',
  'support_hours_ist',
  'grievance_officer_name',
  'grievance_officer_email',
  'grievance_policy_path',
  'address',
].map((name) => ({ name, label: name, kind: 'text' as const }));

const BANNER_FIELDS: FieldDef[] = [
  { name: 'announcement_bar', label: 'announcement_bar', kind: 'text' },
  { name: 'hero_headline', label: 'hero_headline', kind: 'text' },
  { name: 'hero_subheadline', label: 'hero_subheadline', kind: 'textarea' },
  { name: 'doorstep_rejection_notice', label: 'doorstep_rejection_notice', kind: 'textarea' },
];

function SettingCard({
  settingKey,
  title,
  fields,
  initial,
  toValue,
  onSaved,
}: {
  settingKey: string;
  title: string;
  fields: FieldDef[];
  initial: Record<string, string>;
  toValue: ToValue;
  onSaved?: (saved: CmsSettingRow) => void;
}) {
  const [values, setValues] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const built = toValue(values);
    if ('error' in built) return setMsg({ ok: false, text: built.error });
    setBusy(true);
    setMsg(null);
    const res = await sendJson<{ setting: CmsSettingRow }>('/api/admin/cms', 'PUT', { key: settingKey, value_json: built.value });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.message });
    onSaved?.(res.data.setting);
    setMsg({ ok: true, text: 'Saved.' });
  }

  return (
    <article className={`${card} space-y-2`} data-setting={settingKey}>
      <h3 className="font-display font-extrabold">{title}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.name} className={label}>
            {f.kind === 'inr' ? `${f.label} (₹)` : f.label}
            {f.kind === 'textarea' ? (
              <textarea rows={3} value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className={field} />
            ) : (
              <input
                type="text"
                inputMode={f.kind === 'text' ? 'text' : 'decimal'}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                className={field}
              />
            )}
          </label>
        ))}
      </div>
      {msg ? (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-sm font-semibold ${msg.ok ? 'text-forest' : 'text-cutoff'}`}>
          {msg.text}
        </p>
      ) : null}
      <div className="flex justify-end">
        <button type="button" className={btnPrimary} disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : `Save ${title}`}
        </button>
      </div>
    </article>
  );
}

type PolicyDraft = { title: string; version: string; effective_date: string; markdown: string };

function PolicyEditor({ settings, onSaved }: { settings: CmsSettingRow[]; onSaved?: (saved: CmsSettingRow) => void }) {
  const [slug, setSlug] = useState<PolicySlug>('privacy');
  const [drafts, setDrafts] = useState<Record<string, PolicyDraft>>(() =>
    Object.fromEntries(
      POLICY_SLUGS.map((s) => {
        const v = valueOf(settings, `policy:${s}`);
        return [s, { title: strOf(v, 'title'), version: strOf(v, 'version'), effective_date: strOf(v, 'effective_date'), markdown: strOf(v, 'markdown') }];
      }),
    ),
  );
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = drafts[slug] ?? { title: '', version: '', effective_date: '', markdown: '' };
  const setDraft = (patch: Partial<PolicyDraft>) => setDrafts({ ...drafts, [slug]: { ...draft, ...patch } });

  async function save() {
    if (draft.title.trim() === '' || draft.version.trim() === '' || draft.markdown.trim() === '') {
      return setMsg({ ok: false, text: 'Title, version and Markdown body are required.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.effective_date)) return setMsg({ ok: false, text: 'Effective date must be YYYY-MM-DD.' });
    setBusy(true);
    setMsg(null);
    const res = await sendJson<{ setting: CmsSettingRow }>('/api/admin/cms', 'PUT', {
      key: `policy:${slug}`,
      value_json: { slug, title: draft.title.trim(), version: draft.version.trim(), effective_date: draft.effective_date, markdown: draft.markdown },
    });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.message });
    onSaved?.(res.data.setting);
    setMsg({ ok: true, text: 'Policy saved.' });
  }

  return (
    <article className={`${card} space-y-2`} data-setting="policies">
      <h3 className="font-display font-extrabold">Legal Policies</h3>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className={label}>
          Policy
          <select value={slug} onChange={(e) => { setMsg(null); setSlug(e.target.value as PolicySlug); }} className={field}>
            {POLICY_SLUGS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          title
          <input type="text" value={draft.title} onChange={(e) => setDraft({ title: e.target.value })} className={field} />
        </label>
        <label className={label}>
          version
          <input type="text" value={draft.version} onChange={(e) => setDraft({ version: e.target.value })} className={field} />
        </label>
        <label className={label}>
          effective_date
          <input type="date" value={draft.effective_date} onChange={(e) => setDraft({ effective_date: e.target.value })} className={field} />
        </label>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <label className={label}>
          Markdown
          <textarea rows={14} value={draft.markdown} onChange={(e) => setDraft({ markdown: e.target.value })} className={`${field} font-mono text-xs`} />
        </label>
        <div>
          <p className="text-xs font-bold">Live preview</p>
          <div className="mt-1 max-h-[22rem] overflow-y-auto rounded-md border border-line bg-cream p-3" data-preview>
            <SafeMarkdown content={draft.markdown} />
          </div>
        </div>
      </div>
      {msg ? (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-sm font-semibold ${msg.ok ? 'text-forest' : 'text-cutoff'}`}>
          {msg.text}
        </p>
      ) : null}
      <div className="flex justify-end">
        <button type="button" className={btnPrimary} disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save Policy'}
        </button>
      </div>
    </article>
  );
}

export function CmsPoliciesSection({
  cmsSettings: initialCmsSettings,
  onCmsSettingsChange,
}: {
  cmsSettings: CmsSettingRow[];
  onCmsSettingsChange?: (next: CmsSettingRow[]) => void;
}) {
  const [cmsSettings, applyCmsSettings] = useLiveList(initialCmsSettings, onCmsSettingsChange);
  const onSaved = (saved: CmsSettingRow) => applyCmsSettings((prev) => mergeUpdatedCmsSetting(prev, saved));
  const wallet = valueOf(cmsSettings, 'wallet_caps');
  const cod = valueOf(cmsSettings, 'cod_limits');
  const care = valueOf(cmsSettings, 'consumer_care_profile');
  const banners = valueOf(cmsSettings, 'cms_banners');
  return (
    <section className="space-y-3" aria-label="CMS and legal policies">
      <h2 className="font-display text-lg font-extrabold">CMS &amp; Legal Policies</h2>
      <SettingCard
        settingKey="wallet_caps"
        title="Wallet Caps"
        fields={[
          { name: 'global_max_wallet_balance_paise', label: 'global_max_wallet_balance', kind: 'inr' },
          { name: 'type1_low_balance_warning_paise', label: 'type1_low_balance_warning', kind: 'inr' },
        ]}
        initial={{
          global_max_wallet_balance_paise: inrStr(wallet, 'global_max_wallet_balance_paise'),
          type1_low_balance_warning_paise: inrStr(wallet, 'type1_low_balance_warning_paise'),
        }}
        toValue={walletToValue}
        onSaved={onSaved}
      />
      <SettingCard
        settingKey="cod_limits"
        title="COD Limits"
        fields={[
          { name: 'max_cod_order_paise', label: 'max_cod_order', kind: 'inr' },
          { name: 'max_open_cod_orders', label: 'max_open_cod_orders', kind: 'int' },
          { name: 'cod_cooldown_seconds', label: 'cod_cooldown_seconds', kind: 'int' },
        ]}
        initial={{
          max_cod_order_paise: inrStr(cod, 'max_cod_order_paise'),
          max_open_cod_orders: numStr(cod, 'max_open_cod_orders'),
          cod_cooldown_seconds: numStr(cod, 'cod_cooldown_seconds'),
        }}
        toValue={codToValue}
        onSaved={onSaved}
      />
      <SettingCard
        settingKey="consumer_care_profile"
        title="Consumer Care Profile"
        fields={CARE_FIELDS}
        initial={Object.fromEntries(CARE_FIELDS.map((f) => [f.name, strOf(care, f.name)]))}
        toValue={textToValue(CARE_FIELDS.map((f) => f.name))}
        onSaved={onSaved}
      />
      <SettingCard
        settingKey="cms_banners"
        title="CMS Banners"
        fields={BANNER_FIELDS}
        initial={Object.fromEntries(BANNER_FIELDS.map((f) => [f.name, strOf(banners, f.name)]))}
        toValue={textToValue(BANNER_FIELDS.map((f) => f.name))}
        onSaved={onSaved}
      />
      <PolicyEditor settings={cmsSettings} onSaved={onSaved} />
    </section>
  );
}

/* ───────────────────────── Legal profiles (append-only) ───────────────────────── */

type ProfileForm = {
  legal_name: string;
  trade_name: string;
  gstin: string;
  fssai_number: string;
  address_text: string;
  state_code: string;
};
const emptyProfile: ProfileForm = { legal_name: '', trade_name: '', gstin: '', fssai_number: '', address_text: '', state_code: '36' };

export function LegalProfilesSection({
  profiles: initialProfiles,
  activeProfileId,
  onLegalProfileCreated,
}: {
  profiles: LegalProfileRow[];
  activeProfileId: number | null;
  onLegalProfileCreated?: (created: LegalProfileRow) => void;
}) {
  const [profiles, applyProfiles] = useLiveList(initialProfiles);
  const [activeId, setActiveId] = useState(activeProfileId);
  const [form, setForm] = useState<ProfileForm>(emptyProfile);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const payload: ProfileForm = {
      legal_name: form.legal_name.trim(),
      trade_name: form.trade_name.trim(),
      gstin: form.gstin.trim().toUpperCase(),
      fssai_number: form.fssai_number.trim(),
      address_text: form.address_text.trim(),
      state_code: form.state_code.trim(),
    };
    setBusy(true);
    setMsg(null);
    const res = await sendJson<{ profile: LegalProfileRow }>('/api/admin/legal-profiles', 'POST', payload);
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.message });
    const created = res.data.profile;
    // Server stamps effective_from = NOW(), so the newly appended row is immediately the active profile.
    applyProfiles((prev) => prependLegalProfile(prev, created));
    setActiveId(created.id);
    onLegalProfileCreated?.(created);
    setForm(emptyProfile);
    setMsg({ ok: true, text: 'New legal profile appended.' });
  }

  const set = (k: keyof ProfileForm, v: string) => setForm({ ...form, [k]: v });
  const text = (k: keyof ProfileForm, name: string) => (
    <label className={label}>
      {name}
      <input type="text" value={form[k]} onChange={(e) => set(k, e.target.value)} className={field} />
    </label>
  );

  return (
    <section className="space-y-3" aria-label="Store legal profiles">
      <h2 className="font-display text-lg font-extrabold">Store Legal Profiles</h2>
      <p role="note" className="rounded-md border border-gold bg-pale-yellow p-3 text-sm font-semibold">
        Store legal profiles are strictly append-only. Saving updated details inserts a new versioned row so historical Bills of Supply remain immutable.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-muted">
              {['id', 'legal_name', 'trade_name', 'gstin', 'fssai_number', 'address_text', 'state_code', 'effective_from', 'Status'].map((h) => (
                <th key={h} className="px-2 py-1">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id} className="border-t border-line align-top" data-profile-id={p.id}>
                <td className="px-2 py-2">{p.id}</td>
                <td className="px-2 py-2 font-bold">{p.legal_name}</td>
                <td className="px-2 py-2">{p.trade_name}</td>
                <td className="px-2 py-2">{p.gstin}</td>
                <td className="px-2 py-2">{p.fssai_number}</td>
                <td className="px-2 py-2">{p.address_text}</td>
                <td className="px-2 py-2">{p.state_code}</td>
                <td className="px-2 py-2">{p.effective_from}</td>
                <td className="px-2 py-2">{p.id === activeId ? <Badge>Active</Badge> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {profiles.length === 0 ? <p className="text-sm text-muted">No legal profiles yet.</p> : null}
      </div>
      <div className={`${card} space-y-2`}>
        <h3 className="font-display font-extrabold">Append New Legal Profile</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {text('legal_name', 'legal_name')}
          {text('trade_name', 'trade_name')}
          {text('gstin', 'gstin')}
          {text('fssai_number', 'fssai_number')}
          {text('state_code', 'state_code')}
        </div>
        <p className="text-xs text-muted">
          A newly appended profile takes effect immediately: effective_from is stamped with the server timestamp.
        </p>
        <label className={label}>
          address_text
          <textarea rows={2} value={form.address_text} onChange={(e) => set('address_text', e.target.value)} className={field} />
        </label>
        {msg ? (
          <p role={msg.ok ? 'status' : 'alert'} className={`text-sm font-semibold ${msg.ok ? 'text-forest' : 'text-cutoff'}`}>
            {msg.text}
          </p>
        ) : null}
        <div className="flex justify-end">
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Append Legal Profile'}
          </button>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────── Shell ───────────────────────── */

const TABS = ['Zones', 'Delivery Slots', 'Delivery Fees', 'CMS & Legal Policies', 'Store Legal Profiles'] as const;
type Tab = (typeof TABS)[number];

export function AdminSettingsClient({
  initialZones,
  initialSlots,
  initialFeeConfigs,
  initialCmsSettings,
  initialLegalProfiles,
  activeLegalProfileId,
}: {
  initialZones: ZoneRow[];
  initialSlots: SlotRow[];
  initialFeeConfigs: FeeConfigRow[];
  initialCmsSettings: CmsSettingRow[];
  initialLegalProfiles: LegalProfileRow[];
  activeLegalProfileId: number | null;
}) {
  const [tab, setTab] = useState<Tab>('Zones');
  // Live state lifted above the tab switch: sections remount per tab, so they must seed from saved data, not SSR props.
  const [zones, setZones] = useState(initialZones);
  const [slots, setSlots] = useState(initialSlots);
  const [feeConfigs, setFeeConfigs] = useState(initialFeeConfigs);
  const [cmsSettings, setCmsSettings] = useState(initialCmsSettings);
  const [legalProfiles, setLegalProfiles] = useState(initialLegalProfiles);
  const [activeProfileId, setActiveProfileId] = useState(activeLegalProfileId);
  const onLegalProfileCreated = (created: LegalProfileRow) => {
    setLegalProfiles((prev) => prependLegalProfile(prev, created));
    setActiveProfileId(created.id);
  };
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-extrabold">Settings</h1>
      <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-md border px-3 py-1.5 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${
              tab === t ? 'border-forest bg-forest text-white' : 'border-line bg-white text-forest hover:bg-pale-green'
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'Zones' ? <ServiceZonesSection zones={zones} onZonesChange={setZones} /> : null}
      {tab === 'Delivery Slots' ? <DeliverySlotsSection slots={slots} onSlotsChange={setSlots} /> : null}
      {tab === 'Delivery Fees' ? <FeeConfigsSection feeConfigs={feeConfigs} onFeeConfigsChange={setFeeConfigs} /> : null}
      {tab === 'CMS & Legal Policies' ? <CmsPoliciesSection cmsSettings={cmsSettings} onCmsSettingsChange={setCmsSettings} /> : null}
      {tab === 'Store Legal Profiles' ? (
        <LegalProfilesSection profiles={legalProfiles} activeProfileId={activeProfileId} onLegalProfileCreated={onLegalProfileCreated} />
      ) : null}
    </div>
  );
}

export default AdminSettingsClient;
