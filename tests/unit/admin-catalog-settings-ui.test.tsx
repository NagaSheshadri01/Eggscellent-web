import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: { role: 'CUSTOMER', fullName: 'Test Operator' } as { role: string; fullName: string },
  listAdminCatalog: vi.fn(),
  listAdminServiceZones: vi.fn(),
  listAdminDeliverySlots: vi.fn(),
  listAdminFeeConfigs: vi.fn(),
  listAdminCmsSettings: vi.fn(),
  listStoreLegalProfiles: vi.fn(),
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: vi.fn(async (allowed: readonly string[]) => {
    if (!allowed.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  }),
}));
vi.mock('@/server/domain/admin-catalog.service', () => ({ listAdminCatalog: h.listAdminCatalog }));
vi.mock('@/server/domain/admin-settings.service', () => ({
  listAdminServiceZones: h.listAdminServiceZones,
  listAdminDeliverySlots: h.listAdminDeliverySlots,
  listAdminFeeConfigs: h.listAdminFeeConfigs,
  listAdminCmsSettings: h.listAdminCmsSettings,
  listStoreLegalProfiles: h.listStoreLegalProfiles,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import AdminCatalogPage from '@/app/admin/catalog/page';
import AdminSettingsPage from '@/app/admin/settings/page';
import AdminLayout from '@/app/admin/layout';
import {
  AdminCatalogClient,
  CatalogParentCard,
  MAX_PRODUCT_WEBP_BYTES,
  PriceChangeNoticeBanner,
  VariantArchiveModal,
  compressProductWebp,
  filterMigrationTargets,
} from '@/components/admin/AdminCatalogClient';
import type { CatalogParent, CatalogVariant } from '@/components/admin/AdminCatalogClient';
import {
  CmsPoliciesSection,
  DeliverySlotsSection,
  FeeConfigsSection,
  LegalProfilesSection,
  ServiceZonesSection,
  ZoneReevaluationBanner,
  mergeUpdatedCmsSetting,
  mergeUpdatedFeeConfig,
  mergeUpdatedSlot,
  mergeUpdatedZone,
  prependLegalProfile,
} from '@/components/admin/AdminSettingsClient';
import type { CmsSettingRow, FeeConfigRow, LegalProfileRow, SlotRow, ZoneRow } from '@/components/admin/AdminSettingsClient';
import { buildClosedPolygonFromVertices } from '@/components/map/ServiceZoneEditorMap';

const variant = (over: Record<string, unknown>): CatalogVariant =>
  ({
    id: 'v-1',
    parent_product_id: 'p-1',
    label: 'Tray of 30',
    net_quantity: '30 eggs',
    mrp_paise: 25000,
    one_time_price_paise: 24000,
    subscription_price_paise: 22000,
    hsn_code: '04072100',
    gst_rate_bps: 0,
    one_time_stock_count: 40,
    one_time_in_stock: true,
    subscription_in_stock: true,
    allow_one_time: true,
    allow_subscription: true,
    is_archived: false,
    active_subscriber_count: 3,
    paused_subscriber_count: 2,
    ...over,
  }) as unknown as CatalogVariant;

const parentWith = (variants: CatalogVariant[]): CatalogParent =>
  ({
    id: 'p-1',
    slug: 'farm-eggs',
    name: 'Farm Eggs',
    category: 'Eggs',
    description: 'Fresh',
    batch_number: 'B-2026-77',
    compliance_notes: 'Keep refrigerated note',
    food_type_symbol: 'NON_VEG',
    shelf_life_text: '21 days',
    storage_instructions: 'Cool',
    packer_details: 'Packer',
    country_of_origin: 'India',
    image_url: '/assets/5-2377.webp',
    sort_order: 0,
    is_archived: false,
    variants,
  }) as unknown as CatalogParent;

const parent = parentWith([variant({}), variant({ id: 'v-2', label: 'Tray of 12' })]);

beforeEach(() => {
  h.session = { role: 'CUSTOMER', fullName: 'Test Operator' };
  h.listAdminCatalog.mockReset();
  for (const fn of [h.listAdminServiceZones, h.listAdminDeliverySlots, h.listAdminFeeConfigs, h.listAdminCmsSettings, h.listStoreLegalProfiles]) fn.mockReset();
});

describe('AdminLayout Phase 5 navigation', () => {
  const render = async () => renderToStaticMarkup(await AdminLayout({ children: createElement('div', null, 'child') }));
  const superOnly = ['/admin/disputes', '/admin/settings', '/admin/staff', '/admin/deletions', '/admin/campaigns', '/admin/automation'];

  it('OPERATIONS_STAFF sees only Orders, Shift COD and Catalog', async () => {
    h.session = { role: 'OPERATIONS_STAFF', fullName: 'Ops' };
    const html = await render();
    for (const href of ['/admin/orders', '/admin/cod-shifts', '/admin/catalog']) expect(html).toContain(`href="${href}"`);
    for (const href of superOnly) expect(html).not.toContain(href);
    expect(html).not.toContain('/delivery');
  });

  it('SUPER_ADMIN sees all 9 links', async () => {
    h.session = { role: 'SUPER_ADMIN', fullName: 'Boss' };
    const html = await render();
    for (const href of ['/admin/orders', '/admin/cod-shifts', '/admin/catalog', ...superOnly]) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html.match(/href="\/admin\//g)).toHaveLength(9);
    expect(html).not.toContain('/delivery');
  });

  it.each(['CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound()', async (role) => {
    h.session = { role, fullName: 'x' };
    await expect(render()).rejects.toBe(h.notFoundSentinel);
  });
});

describe('AdminCatalogPage', () => {
  it.each(['CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound() before listAdminCatalog runs', async (role) => {
    h.session = { role, fullName: 'x' };
    await expect(AdminCatalogPage()).rejects.toBe(h.notFoundSentinel);
    expect(h.listAdminCatalog).not.toHaveBeenCalled();
  });

  it.each(['OPERATIONS_STAFF', 'SUPER_ADMIN'])('%s renders cleanly', async (role) => {
    h.session = { role, fullName: 'x' };
    h.listAdminCatalog.mockResolvedValue({ parents: [parent] });
    const html = renderToStaticMarkup(await AdminCatalogPage());
    expect(h.listAdminCatalog).toHaveBeenCalledTimes(1);
    expect(html).toContain('Farm Eggs');
  });
});

describe('CatalogParentCard / AdminCatalogClient', () => {
  it('OPERATIONS_STAFF view has only read-only prices and stock toggles', () => {
    const html = renderToStaticMarkup(<AdminCatalogClient initialParents={[parent]} actorRole="OPERATIONS_STAFF" />);
    expect(html).toContain('Farm Eggs');
    expect(html).toContain('Tray of 30');
    expect(html).toContain('30 eggs');
    expect(html).toContain('₹250.00');
    expect(html).toContain('₹240.00');
    expect(html).toContain('data-field="one_time_in_stock"');
    expect(html).toContain('data-field="subscription_in_stock"');
    expect(html).not.toMatch(/Create|Edit|Upload|Archive|Campaign/);
    expect(html).not.toContain('batch_number');
    expect(html).not.toContain('compliance_notes');
    expect(html).not.toContain('B-2026-77');
    expect(html).not.toContain('/admin/campaigns');
  });

  it('SUPER_ADMIN card shows admin-only fields, counts and controls', () => {
    const html = renderToStaticMarkup(<CatalogParentCard parent={parent} actorRole="SUPER_ADMIN" />);
    expect(html).toContain('batch_number');
    expect(html).toContain('B-2026-77');
    expect(html).toContain('compliance_notes');
    expect(html).toContain('Keep refrigerated note');
    expect(html).toContain('Active subs: 3');
    expect(html).toContain('Paused subs: 2');
    expect(html).toContain('allow_one_time: true');
    expect(html).toContain('HSN 04072100');
    expect(html).toContain('GST 0 bps');
    expect(html).toContain('Edit Parent');
    expect(html).toContain('Add Variant');
    expect(html).toContain('Edit Variant');
    expect(html).toContain('Archive');
    expect(html).toContain('data-field="one_time_in_stock"');
  });

  it('SUPER_ADMIN client renders Create control', () => {
    const html = renderToStaticMarkup(<AdminCatalogClient initialParents={[parent]} actorRole="SUPER_ADMIN" />);
    expect(html).toContain('Create Parent Product');
  });
});

describe('PriceChangeNoticeBanner', () => {
  it('shows exact count and campaign href', () => {
    const html = renderToStaticMarkup(<PriceChangeNoticeBanner affectedCount={17} campaignUrl="/admin/campaigns?variant_id=v-1" />);
    expect(html).toContain('17 active subscribers');
    expect(html).toContain('href="/admin/campaigns?variant_id=v-1"');
    expect(html).toContain('Notify Subscribers in Campaign Builder');
  });
});

describe('VariantArchiveModal & filterMigrationTargets', () => {
  const source = variant({ id: 'v-src' });
  const ok = variant({ id: 'v-ok', label: 'Ok target' });
  const archived = variant({ id: 'v-arch', label: 'Archived target', is_archived: true });
  const noSub = variant({ id: 'v-nosub', label: 'No-sub target', allow_subscription: false });
  const par = parentWith([source, ok, archived, noSub]);

  it('filters out self, archived and non-subscription variants', () => {
    expect(filterMigrationTargets(par, 'v-src').map((v) => v.id)).toEqual(['v-ok']);
  });

  it('disables Confirm when subscribers exist and no target is selected', () => {
    const html = renderToStaticMarkup(<VariantArchiveModal parent={par} variant={source} migrateToId="" />);
    expect(html).toContain('5</span> subscribers');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm Archive<\/button>/);
    expect(html).toContain('Ok target');
    expect(html).not.toContain('Archived target');
    expect(html).not.toContain('No-sub target');
  });

  it('enables Confirm with a valid target', () => {
    const html = renderToStaticMarkup(<VariantArchiveModal parent={par} variant={source} migrateToId="v-ok" />);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Confirm Archive<\/button>/);
  });

  it('enables Confirm when there are zero subscribers', () => {
    const free = variant({ id: 'v-free', active_subscriber_count: 0, paused_subscriber_count: 0 });
    const html = renderToStaticMarkup(<VariantArchiveModal parent={parentWith([free])} variant={free} migrateToId="" />);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Confirm Archive<\/button>/);
  });

  it('shows a blocker and disables Confirm when no eligible target exists', () => {
    const html = renderToStaticMarkup(<VariantArchiveModal parent={parentWith([source])} variant={source} migrateToId="" />);
    expect(html).toContain('No eligible migration target');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm Archive<\/button>/);
  });
});

describe('compressProductWebp', () => {
  const input = new File([new Uint8Array(10)], 'photo.jpg', { type: 'image/jpeg' });

  it('passes WebP options without a web worker', async () => {
    const compressor = vi.fn(async (_f: File, _o: Record<string, unknown>) => new Blob([new Uint8Array(1000)], { type: 'image/webp' }));
    const out = await compressProductWebp(input, compressor);
    const opts = compressor.mock.calls[0]?.[1] ?? {};
    expect(opts.useWebWorker).toBe(false);
    expect(opts.fileType).toBe('image/webp');
    expect(opts.maxSizeMB as number).toBeLessThanOrEqual(0.15);
    expect(out.type).toBe('image/webp');
  });

  it('rejects output larger than 150 KB', async () => {
    const compressor = vi.fn(async (_f: File, _o: Record<string, unknown>) => new Blob([new Uint8Array(MAX_PRODUCT_WEBP_BYTES + 1)], { type: 'image/webp' }));
    await expect(compressProductWebp(input, compressor)).rejects.toThrow(/150 KB/);
  });
});

/* ───────────────────────── M5.6b: /admin/settings ───────────────────────── */

const slotRow = (over: Record<string, unknown>) =>
  ({
    id: 's-1',
    name: 'Morning Run',
    slot_type: 'MORNING_SUB',
    window_start: '06:00:00',
    window_end: '08:00:00',
    cutoff_time: null,
    is_express: false,
    express_modifier_type: 'NONE',
    express_modifier_paise: 0,
    is_active: true,
    sort_order: 1,
    ...over,
  }) as never;

const feeRow = (scope: string, slabs: unknown[]) =>
  ({
    id: `f-${scope}`,
    applies_to: scope,
    mov_free_above_paise: 29900,
    grace_buffer_km: 0.5,
    pricing_mode: 'SLABS',
    base_fee_paise: 0,
    per_km_fee_paise: 0,
    slabs_json: slabs,
  }) as never;

describe('AdminSettingsPage', () => {
  it.each(['OPERATIONS_STAFF', 'CUSTOMER', 'DELIVERY_PARTNER'])('%s gets notFound() before any loader runs', async (role) => {
    h.session = { role, fullName: 'x' };
    await expect(AdminSettingsPage()).rejects.toBe(h.notFoundSentinel);
    for (const fn of [h.listAdminServiceZones, h.listAdminDeliverySlots, h.listAdminFeeConfigs, h.listAdminCmsSettings, h.listStoreLegalProfiles]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('SUPER_ADMIN loads all 5 datasets and renders cleanly', async () => {
    h.session = { role: 'SUPER_ADMIN', fullName: 'Boss' };
    h.listAdminServiceZones.mockResolvedValue({
      zones: [{ id: 'z-1', name: 'Alwal Zone', is_active: true, hub_lat: 17.5, hub_lng: 78.5, polygon_geojson: {} }],
    });
    h.listAdminDeliverySlots.mockResolvedValue({ slots: [] });
    h.listAdminFeeConfigs.mockResolvedValue({ fee_configs: [] });
    h.listAdminCmsSettings.mockResolvedValue({ settings: [] });
    h.listStoreLegalProfiles.mockResolvedValue({ profiles: [], active_profile_id: null });
    const html = renderToStaticMarkup(await AdminSettingsPage());
    for (const fn of [h.listAdminServiceZones, h.listAdminDeliverySlots, h.listAdminFeeConfigs, h.listAdminCmsSettings, h.listStoreLegalProfiles]) {
      expect(fn).toHaveBeenCalledTimes(1);
    }
    expect(html).toContain('Alwal Zone');
    for (const tab of ['Zones', 'Delivery Slots', 'Delivery Fees', 'Store Legal Profiles']) expect(html).toContain(tab);
  });
});

describe('buildClosedPolygonFromVertices', () => {
  it('closes >= 3 distinct vertices', () => {
    const polygon = buildClosedPolygonFromVertices([[78.1, 17.1], [78.2, 17.1], [78.2, 17.2]]);
    const ring = polygon?.coordinates[0] ?? [];
    expect(polygon?.type).toBe('Polygon');
    expect(ring.length).toBeGreaterThanOrEqual(4);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('returns null for fewer than 3 distinct vertices', () => {
    expect(buildClosedPolygonFromVertices([])).toBeNull();
    expect(buildClosedPolygonFromVertices([[78.1, 17.1], [78.2, 17.1]])).toBeNull();
    expect(buildClosedPolygonFromVertices([[78.1, 17.1], [78.1, 17.1], [78.2, 17.1]])).toBeNull();
  });
});

describe('ServiceZonesSection / ZoneReevaluationBanner', () => {
  const summary = (n: number) =>
    ({
      totalEvaluated: 321,
      updatedCount: 12,
      serviceableCount: 300,
      unserviceableCount: 21,
      newlyUnserviceableAddressCount: n,
      newlyUnserviceableActiveSubscriberCount: n,
      affectedSubscriberUserIds: [],
    }) as never;

  it('shows totals and the exact unserviceable subscriber count when > 0', () => {
    const html = renderToStaticMarkup(<ZoneReevaluationBanner reevaluation={summary(7)} />);
    expect(html).toContain('Total evaluated: 321');
    expect(html).toContain('Updated: 12');
    expect(html).toContain('7 active subscribers now have');
    expect(html).toContain('role="alert"');
  });

  it('omits the warning when the count is 0', () => {
    const html = renderToStaticMarkup(<ZoneReevaluationBanner reevaluation={summary(0)} />);
    expect(html).toContain('Total evaluated: 321');
    expect(html).not.toContain('role="alert"');
  });

  it('lists zones with badge, hub and edit button', () => {
    const zones = [{ id: 'z-1', name: 'Alwal Zone', is_active: false, hub_lat: 17.5, hub_lng: 78.5, polygon_geojson: {} }] as never;
    const html = renderToStaticMarkup(<ServiceZonesSection zones={zones} />);
    expect(html).toContain('Alwal Zone');
    expect(html).toContain('Inactive');
    expect(html).toContain('17.5, 78.5');
    expect(html).toContain('Edit');
  });
});

describe('DeliverySlotsSection & FeeConfigsSection', () => {
  it('renders MORNING_SUB cutoff NULL indicator and window', () => {
    const html = renderToStaticMarkup(
      <DeliverySlotsSection
        slots={[slotRow({}), slotRow({ id: 's-2', name: 'Express', slot_type: 'ONE_TIME', cutoff_time: '10:00:00', is_express: true, express_modifier_type: 'SURCHARGE', express_modifier_paise: 2000 })]}
      />,
    );
    expect(html).toContain('None (Morning Cutoff)');
    expect(html).toContain('06:00–08:00');
    expect(html).toContain('10:00');
    expect(html).toContain('Express SURCHARGE ₹20.00');
  });

  it('renders both fee matrices and no warning for valid slabs', () => {
    const valid = [{ min_km: 0, max_km: 3, fee_paise: 2000 }, { min_km: 3, max_km: null, fee_paise: 4000 }];
    const html = renderToStaticMarkup(<FeeConfigsSection feeConfigs={[feeRow('SUBSCRIPTION', valid), feeRow('ONE_TIME', valid)]} />);
    expect(html).toContain('data-scope="SUBSCRIPTION"');
    expect(html).toContain('data-scope="ONE_TIME"');
    expect(html).toContain('Add Slab');
    expect(html).toContain('Remove Slab');
    expect(html).not.toContain('Slab validation');
  });

  it('warns inline on a slab gap', () => {
    const gap = [{ min_km: 0, max_km: 3, fee_paise: 2000 }, { min_km: 4, max_km: null, fee_paise: 4000 }];
    const html = renderToStaticMarkup(<FeeConfigsSection feeConfigs={[feeRow('SUBSCRIPTION', gap), feeRow('ONE_TIME', gap)]} />);
    expect(html).toContain('Slab validation: Slabs must be contiguous');
  });

  it('warns inline on a missing open-ended tail', () => {
    const closed = [{ min_km: 0, max_km: 3, fee_paise: 2000 }, { min_km: 3, max_km: 6, fee_paise: 4000 }];
    const html = renderToStaticMarkup(<FeeConfigsSection feeConfigs={[feeRow('SUBSCRIPTION', closed), feeRow('ONE_TIME', closed)]} />);
    expect(html).toContain('Final slab must be open-ended');
  });
});

describe('CmsPoliciesSection', () => {
  const policy = (markdown: string) =>
    ({ key: 'policy:privacy', value_json: { slug: 'privacy', title: 'Privacy', version: '1.0', effective_date: '2026-01-01', markdown } }) as never;

  it('offers all 6 policy slugs and the structured settings forms', () => {
    const html = renderToStaticMarkup(<CmsPoliciesSection cmsSettings={[]} />);
    for (const slug of ['privacy', 'terms', 'shipping', 'refund-policy', 'wallet-subscriptions', 'grievance']) {
      expect(html).toContain(`value="${slug}"`);
    }
    for (const key of ['wallet_caps', 'cod_limits', 'consumer_care_profile', 'cms_banners']) expect(html).toContain(`data-setting="${key}"`);
  });

  it('strips <script> in the SafeMarkdown preview', () => {
    const html = renderToStaticMarkup(<CmsPoliciesSection cmsSettings={[policy('# Heading\n\n<script>alert(1)</script>Safe text')]} />);
    const preview = html.slice(html.indexOf('data-preview'));
    expect(preview).toContain('Heading');
    expect(preview).toContain('Safe text');
    expect(html).not.toContain('<script');
    expect(preview).not.toContain('alert(1)');
  });
});

describe('LegalProfilesSection', () => {
  const profile = (id: number) =>
    ({
      id,
      legal_name: `Legal ${id}`,
      trade_name: 'Eggscellent',
      gstin: '36ABCDE1234F1Z5',
      fssai_number: '12345678901234',
      address_text: 'Alwal, Hyderabad',
      state_code: '36',
      effective_from: '2026-01-01T00:00:00Z',
    }) as never;

  it('shows the append-only notice, one Active badge, no row Edit/Delete, and the append form', () => {
    const html = renderToStaticMarkup(<LegalProfilesSection profiles={[profile(2), profile(1)]} activeProfileId={2} />);
    expect(html).toContain('strictly append-only');
    expect(html).toContain('historical Bills of Supply remain immutable');
    expect(html.match(/>Active</g)).toHaveLength(1);
    const row2 = html.slice(html.indexOf('data-profile-id="2"'), html.indexOf('data-profile-id="1"'));
    expect(row2).toContain('Active');
    const tableHtml = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    expect(tableHtml).not.toMatch(/Edit|Delete|<button/);
    expect(html).toContain('Append New Legal Profile');
    expect(html).toContain('Legal 1');
  });

  it('renders no client-controlled effective_from input and notes the server timestamp', () => {
    const html = renderToStaticMarkup(<LegalProfilesSection profiles={[profile(1)]} activeProfileId={1} />);
    const form = html.slice(html.indexOf('Append New Legal Profile'));
    expect(form).not.toContain('datetime-local');
    expect(form).not.toContain('effective_from (optional)');
    expect(form).not.toMatch(/<input[^>]*effective_from/);
    expect(form).toContain('takes effect immediately');
    expect(form).toContain('server timestamp');
  });
});

describe('AdminSettingsClient live-state merge helpers (tab switches never revert to SSR props)', () => {
  const zone = (id: string, name: string) => ({ id, name, is_active: true, hub_lat: 17.5, hub_lng: 78.5, polygon_geojson: {} }) as unknown as ZoneRow;
  const slot = (id: string, sort_order: number, name = id) => ({ id, name, sort_order }) as unknown as SlotRow;
  const fee = (applies_to: 'SUBSCRIPTION' | 'ONE_TIME', mov: number): FeeConfigRow => ({
    ...(feeRow(applies_to, [{ min_km: 0, max_km: null, fee_paise: 2000 }]) as FeeConfigRow),
    mov_free_above_paise: mov,
  });
  const setting = (key: string, value_json: unknown) => ({ key, value_json }) as unknown as CmsSettingRow;
  const lp = (id: number, effective_from: string) => ({ id, effective_from, legal_name: `L${id}` }) as unknown as LegalProfileRow;

  /** Simulates the shell: live state starts from SSR props, sections remount (re-seed) from live state per tab. */
  function simulateTabs<T>(ssr: T[], ...saves: Array<(prev: T[]) => T[]>) {
    let live = ssr;
    for (const save of saves) live = save(live); // save on a tab -> onXChange(next) -> parent setState
    const remountSeed = live; // switch away and back: section re-seeds from parent live state
    return { live: remountSeed, ssr };
  }

  it('mergeUpdatedZone replaces edits in place and appends creates without mutating SSR props', () => {
    const ssr = [zone('z1', 'Alwal'), zone('z2', 'Kompally')];
    const { live } = simulateTabs(
      ssr,
      (p) => mergeUpdatedZone(p, zone('z1', 'Alwal Renamed')),
      (p) => mergeUpdatedZone(p, zone('z3', 'Bowenpally')),
    );
    expect(live.map((z) => z.name)).toEqual(['Alwal Renamed', 'Kompally', 'Bowenpally']);
    expect(ssr.map((z) => z.name)).toEqual(['Alwal', 'Kompally']);
  });

  it('mergeUpdatedSlot keeps slots ordered by sort_order after edits and creates', () => {
    const ssr = [slot('s1', 0), slot('s2', 1)];
    const { live } = simulateTabs(
      ssr,
      (p) => mergeUpdatedSlot(p, slot('s1', 5, 'Morning edited')),
      (p) => mergeUpdatedSlot(p, slot('s3', 2)),
    );
    expect(live.map((s) => s.id)).toEqual(['s2', 's3', 's1']);
    expect(live.find((s) => s.id === 's1')?.name).toBe('Morning edited');
    expect(ssr.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('mergeUpdatedFeeConfig upserts by applies_to and the re-seeded FeeConfigsSection shows saved values', () => {
    const ssr = [fee('SUBSCRIPTION', 30000)];
    const { live } = simulateTabs(
      ssr,
      (p) => mergeUpdatedFeeConfig(p, fee('SUBSCRIPTION', 45000)),
      (p) => mergeUpdatedFeeConfig(p, fee('ONE_TIME', 20000)),
    );
    expect(live).toHaveLength(2);
    expect(live.find((c) => c.applies_to === 'SUBSCRIPTION')?.mov_free_above_paise).toBe(45000);
    expect(live.find((c) => c.applies_to === 'ONE_TIME')?.mov_free_above_paise).toBe(20000);
    expect(ssr[0]?.mov_free_above_paise).toBe(30000);
    const html = renderToStaticMarkup(<FeeConfigsSection feeConfigs={live} />);
    const sub = html.slice(html.indexOf('data-scope="SUBSCRIPTION"'), html.indexOf('data-scope="ONE_TIME"'));
    expect(sub).toContain('value="450.00"');
    expect(sub).not.toContain('value="300.00"');
    expect(html.slice(html.indexOf('data-scope="ONE_TIME"'))).toContain('value="200.00"');
  });

  it('mergeUpdatedCmsSetting upserts by key and the re-seeded CmsPoliciesSection shows saved values', () => {
    const ssr = [setting('cms_banners', { announcement_bar: 'Old', hero_headline: 'H', hero_subheadline: 'S', doorstep_rejection_notice: 'N' })];
    const { live } = simulateTabs(
      ssr,
      (p) => mergeUpdatedCmsSetting(p, setting('cms_banners', { announcement_bar: 'Fresh banner', hero_headline: 'H', hero_subheadline: 'S', doorstep_rejection_notice: 'N' })),
      (p) => mergeUpdatedCmsSetting(p, setting('cod_limits', { max_cod_order_paise: 200000, max_open_cod_orders: 2, cod_cooldown_seconds: 60 })),
    );
    expect(live.map((s) => s.key)).toEqual(['cms_banners', 'cod_limits']);
    const html = renderToStaticMarkup(<CmsPoliciesSection cmsSettings={live} />);
    expect(html).toContain('value="Fresh banner"');
    expect(html).not.toContain('value="Old"');
    expect(html).toContain('value="2000.00"');
  });

  it('prependLegalProfile puts the newly appended (server NOW) profile first and the re-seeded section marks it Active', () => {
    const ssr = [lp(2, '2026-02-01T00:00:00.000Z'), lp(1, '2026-01-01T00:00:00.000Z')];
    const created = lp(3, '2026-12-25T10:00:00.000Z');
    const { live } = simulateTabs(ssr, (p) => prependLegalProfile(p, created), (p) => prependLegalProfile(p, created));
    expect(live.map((p) => p.id)).toEqual([3, 2, 1]);
    expect(ssr.map((p) => p.id)).toEqual([2, 1]);
    const html = renderToStaticMarkup(<LegalProfilesSection profiles={live} activeProfileId={created.id} />);
    const row3 = html.slice(html.indexOf('data-profile-id="3"'), html.indexOf('data-profile-id="2"'));
    expect(row3).toContain('Active');
    expect(html.match(/>Active</g)).toHaveLength(1);
  });
});
