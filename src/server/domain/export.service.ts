import 'server-only';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type {
  CodShiftQuery,
  FilingSummaryQuery,
  Gstr1ExportQuery,
  SettleShiftCodInput,
  ShiftSheetQuery,
} from '@/shared/schemas/ops';
import { serializeCsv } from '@/shared/utils/csv';
import { addIstDays, formatIstDate } from '@/shared/utils/istTime';
import { paiseToRupeesString } from '@/shared/utils/money';

export const EXPORT_KEYSET_PAGE_SIZE = 500 as const;
export const EXPORT_IN_CHUNK_SIZE = 100 as const;
export const EXPORT_ITEMS_PAGE_SIZE = 500 as const;
export const PLACE_OF_SUPPLY = '36-Telangana' as const;
const MAX_EXPORT_PAGES = 200;

export const GSTR1_CSV_HEADERS = [
  'invoice_number',
  'order_number',
  'delivered_date_ist',
  'place_of_supply',
  'payment_mode',
  'hsn_code',
  'total_packs',
  'items_subtotal_inr',
  'delivery_fee_inr',
  'exempt_total_inr',
  'taxable_total_inr',
  'cgst_inr',
  'sgst_inr',
  'bill_total_inr',
] as const;

export const SHIFT_SHEET_CSV_HEADERS = [
  'route_sequence',
  'order_number',
  'status',
  'slot_name',
  'partner_name',
  'customer_name',
  'customer_phone',
  'flat_floor',
  'building_street',
  'landmark',
  'pincode',
  'handover_mode',
  'payment_mode',
  'cod_collectible_inr',
  'total_packs',
  'items_summary',
] as const;

const RPC_STATUS: Record<string, number> = {
  OPEN_SHIFT_ORDERS: 409,
  NO_UNSETTLED_COD: 409,
  INVALID_ORDER_STATE: 409,
  CONFLICT: 409,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
};

const RPC_MESSAGE: Record<string, string> = {
  OPEN_SHIFT_ORDERS: 'Open orders remain ASSIGNED or OUT_FOR_DELIVERY in this shift.',
  NO_UNSETTLED_COD: 'There is no unsettled COD in this shift.',
  INVALID_ORDER_STATE: 'An order in this shift is in an invalid state.',
  CONFLICT: 'The request conflicts with the current state.',
  VALIDATION_ERROR: 'Request validation failed.',
  NOT_FOUND: 'The requested record was not found.',
  FORBIDDEN: 'You do not have access to this action.',
};

export function mapExportRpcError(error: { message?: string } | null | undefined): HttpError {
  const message = error?.message ?? '';
  const token = /^([A-Z_]+):/.exec(message)?.[1];
  const status = token ? RPC_STATUS[token] : undefined;
  if (token && status !== undefined) {
    let details: Record<string, unknown> | undefined;
    if (token === 'OPEN_SHIFT_ORDERS') {
      const count = /^OPEN_SHIFT_ORDERS:\s*(\d+)\s/.exec(message)?.[1];
      if (count !== undefined) details = { open_order_count: Number(count) };
    }
    return new HttpError(status, token, RPC_MESSAGE[token] ?? 'Request failed.', details ? { details } : {});
  }
  logError('export/cod RPC failed', error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

function dbError(error: unknown): HttpError {
  logError('export service query failed', error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

/** Inclusive IST dates -> `[from 00:00 IST, (to + 1d) 00:00 IST)` as UTC ISO instants. */
export function istDateRangeToUtcBounds(fromDateIst: string, toDateIst: string): { start: string; endExclusive: string } {
  return {
    start: new Date(`${fromDateIst}T00:00:00+05:30`).toISOString(),
    endExclusive: new Date(`${addIstDays(toDateIst, 1)}T00:00:00+05:30`).toISOString(),
  };
}

interface AuditEntry {
  action: string;
  actor_user_id: string;
  target_type: string;
  target_id?: string;
  metadata: Record<string, string | number | null>;
  ipAddress?: string | null;
}

export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  try {
    const { error } = await getAdminClient()
      .from('security_audit_logs')
      .insert({
        action: entry.action,
        actor_user_id: entry.actor_user_id,
        target_type: entry.target_type,
        metadata_json: entry.metadata,
        ...(entry.target_id ? { target_id: entry.target_id } : {}),
        ...(entry.ipAddress ? { ip_address: entry.ipAddress } : {}),
      });
    if (error) logError('audit log insert failed', error);
  } catch (err) {
    logError('audit log insert threw', err);
  }
}

/* ───────────── Multi-wave shift COD ───────────── */

const OPEN_STATUSES = ['ASSIGNED', 'OUT_FOR_DELIVERY'] as const;

export async function getShiftCodOverview(query: Pick<CodShiftQuery, 'partner_id' | 'shift_date' | 'slot_id'>) {
  const db = getAdminClient();
  const [partnerRes, slotRes] = await Promise.all([
    db.from('users').select('id, full_name, phone, is_active').eq('id', query.partner_id).eq('role', 'DELIVERY_PARTNER').maybeSingle(),
    db.from('delivery_slots').select('id, name, slot_type, window_start, window_end').eq('id', query.slot_id).maybeSingle(),
  ]);
  if (partnerRes.error) throw dbError(partnerRes.error);
  if (slotRes.error) throw dbError(slotRes.error);
  if (!partnerRes.data || !slotRes.data) throw new HttpError(404, 'NOT_FOUND', RPC_MESSAGE.NOT_FOUND ?? 'Not found.');

  const orderRes = await db
    .from('orders')
    .select('id, order_number, status, payment_mode, total_amount_paise, version, invoice_number, delivered_at, cod_settlement_id')
    .eq('assigned_partner_id', query.partner_id)
    .eq('delivery_date', query.shift_date)
    .eq('slot_id', query.slot_id)
    .in('status', ['ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  if (orderRes.error) throw dbError(orderRes.error);
  const orders = orderRes.data ?? [];

  const open_orders = orders
    .filter((o) => (OPEN_STATUSES as readonly string[]).includes(o.status))
    .map((o) => ({
      id: o.id,
      order_number: o.order_number,
      status: o.status,
      payment_mode: o.payment_mode,
      total_amount_paise: o.total_amount_paise,
      version: o.version,
    }));
  const unsettled_cod_orders = orders
    .filter((o) => o.status === 'DELIVERED' && o.payment_mode === 'COD' && o.cod_settlement_id === null)
    .map((o) => ({
      id: o.id,
      order_number: o.order_number,
      invoice_number: o.invoice_number,
      total_amount_paise: o.total_amount_paise,
      delivered_at: o.delivered_at,
    }));
  const unsettled_cod_total_paise = unsettled_cod_orders.reduce((sum, o) => sum + o.total_amount_paise, 0);

  const waveRes = await db
    .from('shift_cod_settlements')
    .select('id, partner_id, shift_date, slot_id, calculated_cod_paise, collected_cod_paise, status, shortfall_note, settled_by, settled_at')
    .eq('partner_id', query.partner_id)
    .eq('shift_date', query.shift_date)
    .eq('slot_id', query.slot_id)
    .order('settled_at', { ascending: false })
    .order('id', { ascending: false });
  if (waveRes.error) throw dbError(waveRes.error);
  const waves = waveRes.data ?? [];

  const settlerIds = [...new Set(waves.map((w) => w.settled_by))];
  const settlers = new Map<string, string>();
  if (settlerIds.length > 0) {
    for (const ids of chunkArray(settlerIds, EXPORT_IN_CHUNK_SIZE)) {
      const res = await db.from('users').select('id, full_name').in('id', ids);
      if (res.error) throw dbError(res.error);
      for (const u of res.data ?? []) settlers.set(u.id, u.full_name);
    }
  }
  const settlement_waves = waves.map((w) => ({ ...w, settled_by_name: settlers.get(w.settled_by) ?? null }));

  return {
    partner: partnerRes.data,
    slot: slotRes.data,
    shift_date: query.shift_date,
    can_settle: open_orders.length === 0 && unsettled_cod_orders.length > 0,
    open_order_count: open_orders.length,
    open_orders,
    unsettled_cod_count: unsettled_cod_orders.length,
    unsettled_cod_total_paise,
    unsettled_cod_orders,
    settlement_waves,
  };
}

export async function settleShiftCodWave(actorId: string, input: SettleShiftCodInput, ipAddress?: string | null) {
  const { data, error } = await getAdminClient().rpc('rpc_settle_shift_cod', {
    p_actor_user_id: actorId,
    p_partner_id: input.partner_id,
    p_shift_date: input.shift_date,
    p_slot_id: input.slot_id,
    p_collected_cod_paise: input.collected_paise,
    ...(input.shortfall_note ? { p_shortfall_note: input.shortfall_note } : {}),
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapExportRpcError(error);
  return data;
}

/* ───────────── Filing summary ───────────── */

export async function getAdminFilingSummary(actorId: string, input: FilingSummaryQuery, ipAddress?: string | null) {
  const mode = input.mode ?? 'GST';
  const { data, error } = await getAdminClient().rpc('rpc_admin_filing_summary', {
    p_from_date: input.from_date,
    p_to_date: input.to_date,
    p_mode: mode,
  });
  if (error) throw mapExportRpcError(error);
  await writeAuditLog({
    action: 'FILING_SUMMARY_VIEWED',
    actor_user_id: actorId,
    target_type: 'filing_summary',
    metadata: { from_date: input.from_date, to_date: input.to_date, mode },
    ipAddress,
  });
  return data;
}

/* ───────────── Shared keyset helpers ───────────── */

interface CsvExportResult {
  csv: string;
  filename: string;
  row_count: number;
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

interface ItemRow {
  order_id: string;
  hsn_code_snapshot: string;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  quantity: number;
  oos_refunded_qty: number;
}

type LoadedItem = Partial<ItemRow> & { order_id: string; quantity: number; oos_refunded_qty: number };

async function loadOrderItems(orderIds: string[], columns: string): Promise<LoadedItem[]> {
  const out: LoadedItem[] = [];
  const db = getAdminClient();
  for (const ids of chunkArray([...new Set(orderIds)], EXPORT_IN_CHUNK_SIZE)) {
    let lastItemId: string | null = null;
    for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
      let q = db.from('order_items').select(`id, ${columns}`).in('order_id', ids);
      if (lastItemId !== null) q = q.gt('id', lastItemId);
      const res = await q.order('id', { ascending: true }).limit(EXPORT_ITEMS_PAGE_SIZE);
      if (res.error) throw dbError(res.error);
      const rows = (res.data ?? []) as unknown as Array<LoadedItem & { id?: string }>;
      out.push(...rows);
      if (rows.length < EXPORT_ITEMS_PAGE_SIZE) break;
      const trailing: string | undefined = rows[rows.length - 1]?.id;
      if (typeof trailing !== 'string') break;
      lastItemId = trailing;
    }
  }
  return out;
}

/* ───────────── GSTR-1 CSV ───────────── */

export async function generateGstr1CsvExport(
  actorId: string,
  input: Pick<Gstr1ExportQuery, 'from_date' | 'to_date'>,
  ipAddress?: string | null,
): Promise<CsvExportResult> {
  const { start, endExclusive } = istDateRangeToUtcBounds(input.from_date, input.to_date);
  const collected: Array<{ date: string; invoice: string; cells: Array<string | number> }> = [];
  let lastId: string | null = null;

  for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
    let q = getAdminClient()
      .from('orders')
      .select(
        'id, invoice_number, order_number, delivered_at, payment_mode, subtotal_paise, delivery_fee_paise, exempt_total_paise, taxable_total_paise, cgst_total_paise, sgst_total_paise, total_amount_paise',
      )
      .eq('status', 'DELIVERED')
      .not('invoice_number', 'is', null)
      .gte('delivered_at', start)
      .lt('delivered_at', endExclusive);
    if (lastId !== null) q = q.gt('id', lastId);
    const res = await q.order('id', { ascending: true }).limit(EXPORT_KEYSET_PAGE_SIZE);
    if (res.error) throw dbError(res.error);
    const rows = res.data ?? [];
    if (rows.length === 0) break;

    const items = await loadOrderItems(
      rows.map((r) => r.id),
      'order_id, hsn_code_snapshot, quantity, oos_refunded_qty',
    );
    const packs = new Map<string, number>();
    const hsn = new Map<string, Set<string>>();
    for (const it of items) {
      packs.set(it.order_id, (packs.get(it.order_id) ?? 0) + (it.quantity - it.oos_refunded_qty));
      const set = hsn.get(it.order_id) ?? new Set<string>();
      set.add(String(it.hsn_code_snapshot ?? ''));
      hsn.set(it.order_id, set);
    }

    for (const r of rows) {
      if (r.invoice_number === null || r.delivered_at === null) continue;
      const date = formatIstDate(new Date(r.delivered_at));
      collected.push({
        date,
        invoice: r.invoice_number,
        cells: [
          r.invoice_number,
          r.order_number,
          date,
          PLACE_OF_SUPPLY,
          r.payment_mode,
          [...(hsn.get(r.id) ?? [])].sort().join('; '),
          packs.get(r.id) ?? 0,
          paiseToRupeesString(r.subtotal_paise),
          paiseToRupeesString(r.delivery_fee_paise),
          paiseToRupeesString(r.exempt_total_paise),
          paiseToRupeesString(r.taxable_total_paise),
          paiseToRupeesString(r.cgst_total_paise),
          paiseToRupeesString(r.sgst_total_paise),
          paiseToRupeesString(r.total_amount_paise),
        ],
      });
    }
    if (rows.length < EXPORT_KEYSET_PAGE_SIZE) break;
    lastId = rows[rows.length - 1]?.id ?? null;
    if (lastId === null) break;
  }

  collected.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.invoice < b.invoice ? -1 : a.invoice > b.invoice ? 1 : 0));
  const csv = serializeCsv(GSTR1_CSV_HEADERS, collected.map((c) => c.cells));
  await writeAuditLog({
    action: 'GSTR1_CSV_EXPORTED',
    actor_user_id: actorId,
    target_type: 'gstr1_export',
    metadata: { from_date: input.from_date, to_date: input.to_date, row_count: collected.length },
    ipAddress,
  });
  return { csv, filename: `gstr1-export-${input.from_date}-to-${input.to_date}.csv`, row_count: collected.length };
}

/* ───────────── Morning shift sheet CSV ───────────── */

interface SheetRow {
  slot: string;
  partner: string;
  seq: number | null;
  orderNumber: string;
  cells: Array<string | number>;
}

export async function generateShiftSheetCsvExport(
  actorId: string,
  input: Pick<ShiftSheetQuery, 'delivery_date' | 'slot_id'>,
  ipAddress?: string | null,
): Promise<CsvExportResult> {
  const db = getAdminClient();
  const collected: SheetRow[] = [];
  let lastId: string | null = null;

  for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
    let q = db
      .from('orders')
      .select(
        'id, order_number, status, slot_id, assigned_partner_id, user_id, route_sequence, address_snapshot, handover_mode, payment_mode, total_amount_paise',
      )
      .eq('delivery_date', input.delivery_date)
      .in('status', ['CONFIRMED', 'ASSIGNED', 'OUT_FOR_DELIVERY']);
    if (input.slot_id !== undefined) q = q.eq('slot_id', input.slot_id);
    if (lastId !== null) q = q.gt('id', lastId);
    const res = await q.order('id', { ascending: true }).limit(EXPORT_KEYSET_PAGE_SIZE);
    if (res.error) throw dbError(res.error);
    const rows = res.data ?? [];
    if (rows.length === 0) break;

    const items = await loadOrderItems(
      rows.map((r) => r.id),
      'order_id, product_name_snapshot, variant_label_snapshot, quantity, oos_refunded_qty',
    );
    const slotIds = [...new Set(rows.map((r) => r.slot_id))];
    const personIds = [...new Set(rows.flatMap((r) => [r.user_id, r.assigned_partner_id]).filter((x): x is string => !!x))];
    const slots = new Map<string, string>();
    const people = new Map<string, { id: string; full_name: string; phone: string }>();
    for (const ids of chunkArray(slotIds, EXPORT_IN_CHUNK_SIZE)) {
      const slotRes = await db.from('delivery_slots').select('id, name').in('id', ids);
      if (slotRes.error) throw dbError(slotRes.error);
      for (const s of slotRes.data ?? []) slots.set(s.id, s.name);
    }
    for (const ids of chunkArray(personIds, EXPORT_IN_CHUNK_SIZE)) {
      const peopleRes = await db.from('users').select('id, full_name, phone').in('id', ids);
      if (peopleRes.error) throw dbError(peopleRes.error);
      for (const u of peopleRes.data ?? []) people.set(u.id, u);
    }

    for (const r of rows) {
      const lines = items.filter((i) => i.order_id === r.id);
      let packs = 0;
      const summary: string[] = [];
      for (const i of lines) {
        const net = i.quantity - i.oos_refunded_qty;
        if (net <= 0) continue;
        packs += net;
        summary.push(`${i.product_name_snapshot} (${i.variant_label_snapshot}) x${net}`);
      }
      const addr = (r.address_snapshot ?? {}) as Record<string, unknown>;
      const str = (k: string) => (typeof addr[k] === 'string' ? (addr[k] as string) : '');
      const customer = people.get(r.user_id);
      const partner = r.assigned_partner_id ? people.get(r.assigned_partner_id) : undefined;
      const slotName = slots.get(r.slot_id) ?? '';
      const partnerName = partner?.full_name ?? '';
      collected.push({
        slot: slotName,
        partner: partnerName,
        seq: r.route_sequence,
        orderNumber: r.order_number,
        cells: [
          r.route_sequence ?? '',
          r.order_number,
          r.status,
          slotName,
          partnerName,
          customer?.full_name ?? '',
          customer?.phone ?? '',
          str('flat_floor'),
          str('building_street'),
          str('landmark'),
          str('pincode'),
          r.handover_mode,
          r.payment_mode,
          r.payment_mode === 'COD' ? paiseToRupeesString(r.total_amount_paise) : '0.00',
          packs,
          summary.join('; '),
        ],
      });
    }
    if (rows.length < EXPORT_KEYSET_PAGE_SIZE) break;
    lastId = rows[rows.length - 1]?.id ?? null;
    if (lastId === null) break;
  }

  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  collected.sort(
    (a, b) =>
      cmp(a.slot, b.slot) ||
      cmp(a.partner, b.partner) ||
      (a.seq === null ? (b.seq === null ? 0 : 1) : b.seq === null ? -1 : a.seq - b.seq) ||
      cmp(a.orderNumber, b.orderNumber),
  );
  const csv = serializeCsv(SHIFT_SHEET_CSV_HEADERS, collected.map((c) => c.cells));
  await writeAuditLog({
    action: 'SHIFT_SHEET_CSV_EXPORTED',
    actor_user_id: actorId,
    target_type: 'shift_sheet_export',
    metadata: { delivery_date: input.delivery_date, slot_id: input.slot_id ?? null, row_count: collected.length },
    ipAddress,
  });
  return { csv, filename: `shift-sheet-${input.delivery_date}.csv`, row_count: collected.length };
}
