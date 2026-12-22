import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UnbundledConsentStep } from '@/components/auth/OtpLoginForm';
import { PinGateForm, formatLockoutRemaining } from '@/components/auth/PinGateForm';
import { SafeMarkdown, sanitizeMarkdownHref } from '@/components/storefront/SafeMarkdown';

const render = (content: string) => renderToStaticMarkup(<SafeMarkdown content={content} />);

describe('sanitizeMarkdownHref', () => {
  it('allows https, mailto, tel and internal policy paths', () => {
    expect(sanitizeMarkdownHref(' https://consumerhelpline.gov.in ')).toBe('https://consumerhelpline.gov.in/');
    expect(sanitizeMarkdownHref('mailto:grievance@eggscellent.in')).toBe('mailto:grievance@eggscellent.in');
    expect(sanitizeMarkdownHref('tel:+919000000000')).toBe('tel:+919000000000');
    expect(sanitizeMarkdownHref('/policies/grievance')).toBe('/policies/grievance');
  });

  it('rejects dangerous or non-allowlisted URLs', () => {
    for (const url of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,boom',
      'vbscript:msgbox(1)',
      'http://example.com',
      '//evil.test/x',
      'https://exa\u0000mple.com',
      'java\tscript:alert(1)',
      '/admin',
      '/policies/../admin',
      '',
    ]) {
      expect(sanitizeMarkdownHref(url)).toBeNull();
    }
  });
});

describe('SafeMarkdown', () => {
  it('renders headings, lists, emphasis, code, blockquotes, rules and tables', () => {
    const html = render(
      [
        '# Title',
        '## Section',
        'Intro with **bold**, *italic* and `code`.',
        '- first',
        '- second',
        '1. one',
        '2. two',
        '> quoted',
        '---',
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |',
      ].join('\n'),
    );
    expect(html).toContain('<h1');
    expect(html).toContain('<h2');
    expect(html).toContain('<strong');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('>code</code>');
    expect(html).toMatch(/<ul[^>]*><li>first<\/li><li>second<\/li><\/ul>/);
    expect(html).toMatch(/<ol[^>]*><li>one<\/li><li>two<\/li><\/ol>/);
    expect(html).toContain('<blockquote');
    expect(html).toContain('<hr');
    expect(html).toContain('<table');
  });

  it('renders allowed links, with noopener on external https links', () => {
    const html = render(
      '[NCH](https://consumerhelpline.gov.in) [Mail](mailto:support@eggscellent.in) [Call](tel:+919000000000) [Grievance](/policies/grievance)',
    );
    expect(html).toContain('href="https://consumerhelpline.gov.in/"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="mailto:support@eggscellent.in"');
    expect(html).toContain('href="tel:+919000000000"');
    expect(html).toContain('href="/policies/grievance"');
  });

  it('strips raw HTML and neutralizes dangerous links', () => {
    const html = render(
      [
        'Hello <script>alert(1)</script> world',
        '<img src=x onerror=alert(1)>',
        '<iframe src="https://evil.test"></iframe>',
        '<style>body{display:none}</style>',
        '[click](javascript:alert(1)) and [boom](data:text/html,boom)',
      ].join('\n\n'),
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert(1)</');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<style');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:');
    expect(html).not.toContain('<a');
    expect(html).toContain('click');
    expect(html).toContain('boom');
  });
});

describe('UnbundledConsentStep', () => {
  const html = renderToStaticMarkup(<UnbundledConsentStep onDone={() => undefined} />);

  it('renders two separate checkboxes with Terms/Privacy links', () => {
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain('I agree to the');
    expect(html).toContain('href="/policies/terms"');
    expect(html).toContain('href="/policies/privacy"');
    expect(html).toContain('Receive promotional offers &amp; updates on WhatsApp');
  });

  it('leaves both checkboxes, including WhatsApp opt-in, unchecked by default', () => {
    const whatsapp = /<input[^>]*id="consent-whatsapp"[^>]*>/.exec(html)?.[0] ?? '';
    const terms = /<input[^>]*id="consent-terms"[^>]*>/.exec(html)?.[0] ?? '';
    expect(whatsapp).not.toBe('');
    expect(whatsapp).not.toContain('checked');
    expect(terms).toContain('required');
    expect(terms).not.toContain('checked');
  });
});

describe('PinGateForm', () => {
  it('renders a clean 6-digit PIN form without hints', () => {
    const html = renderToStaticMarkup(<PinGateForm />);
    expect(html).toContain('type="password"');
    expect(html).toMatch(/inputmode="numeric"/i);
    expect(html).toMatch(/maxlength="6"/i);
    expect(html).toMatch(/autocomplete="off"/i);
    expect(html).toContain('value=""');
    expect(html).not.toMatch(/\d{6}/);
    expect(html).not.toContain('/admin');
    expect(html).not.toContain('/delivery');
  });

  it('formats lockout durations as mm:ss clamped at 00:00', () => {
    expect(formatLockoutRemaining(900000)).toBe('15:00');
    expect(formatLockoutRemaining(65000)).toBe('01:05');
    expect(formatLockoutRemaining(0)).toBe('00:00');
    expect(formatLockoutRemaining(-5000)).toBe('00:00');
  });
});

describe('SafeMarkdown edge cases', () => {
  it('neutralizes nested and unclosed raw tags', () => {
    const nested = render('<scr<script>ipt>alert(1)');
    expect(nested).not.toContain('<script');
    expect(nested).not.toContain('<scr');
    const unclosed = render('<img src=x onerror=alert(1)');
    expect(unclosed).not.toContain('<img');
    expect(unclosed).toContain('&lt;img');
  });

  it('strips multiline raw tags including event handlers', () => {
    const html = render('<div\n onclick="x">text</div>');
    expect(html).not.toContain('onclick');
    expect(html).toContain('text');
  });

  it('renders malformed or disallowed links as plain text', () => {
    for (const source of ['[a](http://x', '[a](//evil.example)', '[a](JaVaScRiPt:alert(1))']) {
      const html = render(source);
      expect(html).not.toContain('<a ');
      expect(html.toLowerCase()).not.toContain('href=');
      expect(html.toLowerCase()).not.toContain('javascript:');
    }
  });

  it('caps blockquote nesting so long > runs do not overflow the stack', () => {
    let html = '';
    expect(() => {
      html = render('> '.repeat(50) + 'nested');
    }).not.toThrow();
    expect(html).toContain('nested');
    expect((html.match(/<blockquote/g) ?? []).length).toBeLessThanOrEqual(7);
    expect(() => render('>'.repeat(20000) + 'x')).not.toThrow();
  });
});
