'use client';

import Link from 'next/link';
import type { getOrderBillOfSupply } from '@/server/domain/orders.service';
import { formatInr } from '@/shared/utils/money';
import { formatIstDeliveryDate, formatIstStamp } from '@/components/storefront/OrdersClient';

export type OrderBillOfSupply = Awaited<ReturnType<typeof getOrderBillOfSupply>>['bill'];

function snapshotString(snapshot: unknown, key: string): string {
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const v = (snapshot as Record<string, unknown>)[key];
    if (typeof v === 'string') return v.trim();
  }
  return '';
}

export function BillOfSupplyView({ bill }: { bill: OrderBillOfSupply }) {
  const p = bill.legal_profile;
  const exemptOnly = bill.taxable_total_paise === 0;
  const items = bill.items.filter((i) => i.net_quantity > 0);
  const addressLines = [
    snapshotString(bill.address_snapshot, 'recipient_name'),
    [snapshotString(bill.address_snapshot, 'flat_floor'), snapshotString(bill.address_snapshot, 'building_street')]
      .filter(Boolean)
      .join(', '),
    snapshotString(bill.address_snapshot, 'landmark'),
    [snapshotString(bill.address_snapshot, 'city'), snapshotString(bill.address_snapshot, 'pincode')]
      .filter(Boolean)
      .join(' - '),
    snapshotString(bill.address_snapshot, 'state'),
  ].filter(Boolean);
  const handover = bill.handover_mode === 'DOORSTEP_DROP' ? 'Doorstep Drop' : 'Hand-to-Hand';

  return (
    <div className="flex flex-col gap-3">
      <div className="no-print flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => window.print()}
          className="min-h-[44px] min-w-[44px] rounded-[19px] bg-forest px-4 text-sm font-bold text-white"
        >
          Print / Save Bill of Supply
        </button>
        <Link
          href="/orders"
          className="inline-flex min-h-[44px] min-w-[44px] items-center rounded-[19px] border border-line px-4 text-sm font-semibold text-forest"
        >
          Back to Orders
        </Link>
      </div>

      <article className="bill-of-supply-sheet rounded-[16px] border border-line bg-white p-4 text-forest">
        <header className="bill-block text-center">
          <h2 className="font-display text-base font-extrabold">
            {p.trade_name} ({p.legal_name})
          </h2>
          <p className="text-xs">GSTIN: {p.gstin}</p>
          <p className="text-xs">FSSAI No.: {p.fssai_number}</p>
          <p className="text-xs">{p.address_text}</p>
          <p className="text-xs">
            State: Telangana · State Code: {p.state_code}
          </p>
        </header>

        <section className="bill-block mt-3 text-center">
          <h1 className="font-display text-lg font-extrabold">BILL OF SUPPLY</h1>
          {exemptOnly ? <p className="text-[11px]">Exempt Supply — 0% GST · HSN 0407</p> : null}
        </section>

        <section className="bill-block bill-meta-grid mt-3 grid grid-cols-2 gap-2 text-xs">
          <p>
            <span className="font-semibold">Invoice No.:</span> {bill.invoice_number}
          </p>
          <p>
            <span className="font-semibold">Order No.:</span> {bill.order_number}
          </p>
          <p>
            <span className="font-semibold">Delivery Date:</span> {formatIstDeliveryDate(bill.delivery_date)}
          </p>
          <p>
            <span className="font-semibold">Delivered:</span> {formatIstStamp(bill.delivered_at)}
          </p>
          <p>
            <span className="font-semibold">Place of Supply:</span> {bill.place_of_supply}
          </p>
          <p>
            <span className="font-semibold">Payment Mode:</span> {bill.payment_mode}
          </p>
          <p>
            <span className="font-semibold">Handover:</span> {handover}
          </p>
          {addressLines.length > 0 ? (
            <div className="col-span-2">
              <p className="font-semibold">Billing / Delivery Address:</p>
              {addressLines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null}
        </section>

        <table className="mt-3 w-full text-left text-xs">
          <thead>
            <tr>
              <th>Item</th>
              <th>HSN</th>
              <th className="text-right">MRP</th>
              <th className="text-right">Rate</th>
              <th className="text-right">Qty</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  {item.product_name_snapshot} · {item.variant_label_snapshot}
                </td>
                <td>{item.hsn_code_snapshot}</td>
                <td className="text-right">{formatInr(item.mrp_paise_snapshot)}</td>
                <td className="text-right">{formatInr(item.unit_price_paise)}</td>
                <td className="text-right">{item.net_quantity}</td>
                <td className="text-right">
                  {formatInr(item.line_total_paise)}
                  <span className="block text-[10px]">{item.taxable_amount_paise > 0 ? 'Taxable' : 'Exempt'}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="bill-block mt-3 flex flex-col gap-1 text-xs">
          <div className="flex justify-between">
            <dt>Items Subtotal</dt>
            <dd>{formatInr(bill.subtotal_paise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Delivery Fee</dt>
            <dd>{formatInr(bill.delivery_fee_paise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Exempt Supply Total{exemptOnly ? ' (delivery fee bundled as composite supply)' : ''}</dt>
            <dd>{formatInr(bill.exempt_total_paise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Taxable Value</dt>
            <dd>{formatInr(bill.taxable_total_paise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>CGST</dt>
            <dd>{formatInr(bill.cgst_total_paise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>SGST</dt>
            <dd>{formatInr(bill.sgst_total_paise)}</dd>
          </div>
          <div className="flex justify-between border-t border-line pt-1 text-sm font-extrabold">
            <dt>Grand Total</dt>
            <dd>{formatInr(bill.total_amount_paise)}</dd>
          </div>
        </dl>

        <footer className="bill-block mt-4 text-center text-[11px]">
          Computer-generated Bill of Supply — no signature required.
        </footer>
      </article>
    </div>
  );
}
