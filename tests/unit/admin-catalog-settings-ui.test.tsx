import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  notFoundSentinel: new Error('NEXT_NOT_FOUND'),
  session: { role: 'CUSTOMER', fullName: 'Test Operator' } as { role: string; fullName: string },
  listAdminCatalog: vi.fn(),
}));

vi.mock('@/server/auth/guards', () => ({
  requireRole: vi.fn(async (allowed: readonly string[]) => {
    if (!allowed.includes(h.session.role)) throw h.notFoundSentinel;
    return h.session;
  }),
}));
vi.mock('@/server/domain/admin-catalog.service', () => ({ listAdminCatalog: h.listAdminCatalog }));

import AdminCatalogPage from '@/app/admin/catalog/page';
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
