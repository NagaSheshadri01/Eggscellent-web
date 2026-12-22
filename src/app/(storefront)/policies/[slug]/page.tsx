import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { SafeMarkdown } from '@/components/storefront/SafeMarkdown';
import { getPolicyDocumentBySlug } from '@/server/domain/storefront.service';
import { formatIstDate } from '@/shared/utils/istTime';

export const dynamic = 'force-dynamic';

const POLICY_LINKS = [
  { href: '/policies/privacy', label: 'Privacy' },
  { href: '/policies/terms', label: 'Terms' },
  { href: '/policies/shipping', label: 'Shipping' },
  { href: '/policies/refund-policy', label: 'Refunds' },
  { href: '/policies/wallet-subscriptions', label: 'Wallet & Subscriptions' },
  { href: '/policies/grievance', label: 'Grievance' },
] as const;

const loadPolicy = cache(getPolicyDocumentBySlug);

/** The page renders the title itself, so drop a leading `# Title` line that repeats it. */
function withoutLeadingTitle(markdown: string, title: string): string {
  const match = /^\s*#\s+(.+?)\s*(?:\r?\n|$)/.exec(markdown);
  return match?.[1] === title ? markdown.slice(match[0].length) : markdown;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const doc = await loadPolicy(slug);
  if (!doc) return {};
  return { title: `${doc.title} · Eggscellent` };
}

export default async function PolicyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const doc = await loadPolicy(slug);
  if (!doc) notFound();

  return (
    <article className="storefront-section flex flex-col gap-4 py-4">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-forest underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      >
        ← Back to storefront
      </Link>
      <header className="space-y-1">
        <h1 className="font-display text-2xl font-extrabold text-forest">{doc.title}</h1>
        <p className="text-xs text-muted">Last updated: {formatIstDate(new Date(doc.updatedAt))} (IST)</p>
      </header>
      <div className="rounded-[16px] border border-line bg-white p-4">
        <SafeMarkdown content={withoutLeadingTitle(doc.markdown, doc.title)} />
      </div>
      <nav aria-label="Policies" className="border-t border-line pt-3">
        <ul className="flex flex-wrap gap-2">
          {POLICY_LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={link.href === `/policies/${doc.slug}` ? 'page' : undefined}
                className="inline-flex min-h-11 items-center rounded-[16px] border border-line bg-pale-green px-3 text-xs font-semibold text-forest hover:bg-pale-green-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold aria-[current=page]:bg-forest aria-[current=page]:text-white"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </article>
  );
}
