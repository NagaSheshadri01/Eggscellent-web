import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CheckoutClient,
  CheckoutConsentGate,
  CheckoutQuoteSummary,
  DoorstepRejectionDisclosure,
  buildDeliveryDateOptions,
  type CheckoutQuote,
} from '@/components/storefront/CheckoutClient';
import { formatInr } from '@/shared/utils/money';

const quote: CheckoutQuote = {
  items: [
    {
      variant_id: '11111111-1111-4111-8111-111111111111',
      product_name_snapshot: 'Farm Eggs',
      variant_label_snapshot: 'Tray of 30',
      unit_price_paise: 21000,
      quantity: 2,
      line_total_paise: 42000,
    },
  ],
  subtotal_paise: 42000,
  delivery_fee_paise: 0,
  mov_waived: true,
  express_modifier_type: 'SURCHARGE',
  express_modifier_paise: 1500,
  exempt_total_paise: 42000,
  taxable_total_paise: 0,
  cgst_total_paise: 0,
  sgst_total_paise: 0,
  total_amount_paise: 42000,
};

const FORBIDDEN = ['% Off', 'Sale', 'Organic', '/admin', '/delivery'];

describe('buildDeliveryDateOptions', () => {
  it('returns 8 inclusive dates today..today+7', () => {
    const dates = buildDeliveryDateOptions('2026-12-23', '2026-12-30');
    expect(dates).toHaveLength(8);
    expect(dates[0]).toBe('2026-12-23');
    expect(dates[7]).toBe('2026-12-30');
  });

  it('rolls over months and years', () => {
    expect(buildDeliveryDateOptions('2026-12-28', '2027-01-04')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
    ]);
  });
});

describe('CheckoutQuoteSummary', () => {
  it('renders server-supplied amounts, MOV waiver, express and tax split', () => {
    const html = renderToStaticMarkup(<CheckoutQuoteSummary quote={quote} />);
    expect(html).toContain('Farm Eggs');
    expect(html).toContain('Tray of 30');
    expect(html).toContain(formatInr(42000));
    expect(html).toContain('Free delivery applied');
    expect(html).toContain('Express slot charge');
    expect(html).toContain(formatInr(1500));
    expect(html).toContain('Exempt supplies');
    expect(html).toContain('CGST');
    expect(html).toContain('SGST');
    expect(html).toContain('Total to pay');
  });

  it('shows the delivery fee when not waived', () => {
    const html = renderToStaticMarkup(
      <CheckoutQuoteSummary
        quote={{ ...quote, mov_waived: false, delivery_fee_paise: 2500, express_modifier_type: 'NONE', express_modifier_paise: 0, total_amount_paise: 44500 }}
      />,
    );
    expect(html).toContain(formatInr(2500));
    expect(html).toContain(formatInr(44500));
    expect(html).not.toContain('Free delivery applied');
    expect(html).not.toContain('Express slot');
  });
});

describe('DoorstepRejectionDisclosure', () => {
  it('renders the CMS notice text', () => {
    const html = renderToStaticMarkup(<DoorstepRejectionDisclosure notice="Rejected parcels are charged a handling fee." />);
    expect(html).toContain('Rejected parcels are charged a handling fee.');
  });
});

describe('CheckoutConsentGate', () => {
  it('renders the data notice, links and two unbundled checkboxes with WhatsApp unchecked', () => {
    const html = renderToStaticMarkup(<CheckoutConsentGate />);
    expect(html).toContain('mobile number');
    expect(html).toContain('delivery address and GPS pin');
    expect(html).toContain('order and wallet records');
    expect(html).toContain('egg orders');
    expect(html).toContain('morning subscriptions');
    expect(html).toContain('Billing');
    expect(html).toContain('Data Protection Board of India');
    expect(html).toContain('href="/policies/grievance"');
    expect(html).toContain('href="/profile"');
    expect(html).toContain('href="/policies/terms"');
    expect(html).toContain('href="/policies/privacy"');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    const whatsapp = /<input[^>]*name="marketing_whatsapp_opt_in"[^>]*>/.exec(html)?.[0] ?? '';
    expect(whatsapp).not.toBe('');
    expect(whatsapp).not.toContain('checked');
  });
});

describe('CheckoutClient static render', () => {
  it('renders a safe loading state without a browser and with no forbidden strings', () => {
    const html = renderToStaticMarkup(
      <CheckoutClient doorstepNotice="notice" termsPolicyVersion="v1" isStubPaymentEnabled />,
    );
    expect(html).toContain('Loading');
    for (const word of FORBIDDEN) expect(html).not.toContain(word);
  });
});
