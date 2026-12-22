import type { ReactNode } from 'react';

/**
 * Strict, zero-HTML Markdown renderer for CMS legal policies (PRD-035, PRD-137, PRD-182).
 * Raw HTML is stripped before parsing and output is built only from React elements, so
 * nothing from the source is ever injected as markup.
 */

const SCRIPT_BLOCK = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const STYLE_BLOCK = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;

const INTERNAL_PATH = /^\/policies\/[a-z0-9-]+(?:#[a-z0-9-]+)?$/;

function hasControlOrSpace(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) return true;
  }
  return false;
}

/** Returns a safe href (`https:`, `mailto:`, `tel:` or an internal `/policies/...` path) or `null`. */
export function sanitizeMarkdownHref(rawUrl: string): string | null {
  const url = rawUrl.trim();
  if (!url || hasControlOrSpace(url) || url.includes('\\')) return null;
  if (url.startsWith('/')) {
    return INTERNAL_PATH.test(url) ? url : null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === 'https:') return parsed.hostname ? parsed.href : null;
  if (parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') return url;
  return null;
}

export function stripRawHtml(source: string): string {
  return source
    .replace(SCRIPT_BLOCK, '')
    .replace(STYLE_BLOCK, '')
    .replace(HTML_COMMENT, '')
    .replace(HTML_TAG, '');
}

// ---------------------------------------------------------------- inline

const INLINE_TOKEN =
  /`([^`]+)`|\*\*([^*]+?)\*\*|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*([^*\s][^*]*?)\*/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const match of text.matchAll(INLINE_TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    const key = `${keyPrefix}-${i++}`;
    const [, code, bold, label, href, italic] = match;
    if (code !== undefined) {
      nodes.push(
        <code key={key} className="rounded bg-pale-green px-1 py-0.5 text-[0.85em] text-forest">
          {code}
        </code>,
      );
    } else if (bold !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-forest">
          {renderInline(bold, key)}
        </strong>,
      );
    } else if (label !== undefined && href !== undefined) {
      const safe = sanitizeMarkdownHref(href);
      if (safe === null) {
        nodes.push(<span key={key}>{renderInline(label, key)}</span>);
      } else {
        const external = safe.startsWith('https:');
        nodes.push(
          <a
            key={key}
            href={safe}
            {...(external ? { rel: 'noopener noreferrer', target: '_blank' } : {})}
            className="font-semibold text-forest underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            {renderInline(label, key)}
          </a>,
        );
      }
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{renderInline(italic, key)}</em>);
    }
    last = index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

// ---------------------------------------------------------------- blocks

const HEADING = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const HR = /^(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BLOCKQUOTE = /^>\s?(.*)$/;
const UL_ITEM = /^\s*[-*]\s+(.*)$/;
const OL_ITEM = /^\s*\d+\.\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function isBlockStart(line: string, next: string | undefined): boolean {
  return (
    HEADING.test(line) ||
    HR.test(line) ||
    BLOCKQUOTE.test(line) ||
    UL_ITEM.test(line) ||
    OL_ITEM.test(line) ||
    (TABLE_ROW.test(line) && next !== undefined && TABLE_SEPARATOR.test(next))
  );
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

const HEADING_CLASS: Record<number, string> = {
  1: 'font-display text-2xl font-extrabold text-forest',
  2: 'font-display text-lg font-bold text-forest',
  3: 'font-display text-base font-bold text-forest',
  4: 'text-sm font-bold text-forest',
};

const MAX_BLOCKQUOTE_DEPTH = 6;

function renderBlocks(source: string, depth = 0): ReactNode[] {
  const lines = source.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const key = `b${i}`;
    if (!line.trim()) {
      i++;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading?.[1] && heading[2]) {
      const level = heading[1].length;
      const Tag = (['h1', 'h2', 'h3', 'h4'] as const)[level - 1] ?? 'h4';
      blocks.push(
        <Tag key={key} className={HEADING_CLASS[level]}>
          {renderInline(heading[2], key)}
        </Tag>,
      );
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push(<hr key={key} className="border-line" />);
      i++;
      continue;
    }

    if (TABLE_ROW.test(line) && TABLE_SEPARATOR.test(lines[i + 1] ?? '')) {
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) {
        rows.push(splitRow(lines[i] ?? ''));
        i++;
      }
      blocks.push(
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                {header.map((cell, c) => (
                  <th key={c} className="border border-line bg-pale-green px-2 py-1 font-semibold text-forest">
                    {renderInline(cell, `${key}-h${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} className="border border-line px-2 py-1">
                      {renderInline(cell, `${key}-${r}-${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (BLOCKQUOTE.test(line)) {
      const parts: string[] = [];
      while (i < lines.length) {
        const m = BLOCKQUOTE.exec(lines[i] ?? '');
        if (!m) break;
        parts.push(m[1] ?? '');
        i++;
      }
      blocks.push(
        <blockquote key={key} className="border-l-4 border-gold bg-pale-yellow px-3 py-2 text-sm">
          {depth >= MAX_BLOCKQUOTE_DEPTH
            ? parts.map((part, n) => (
                <p key={n} className="text-sm leading-relaxed">
                  {renderInline(part, `${key}-q${n}`)}
                </p>
              ))
            : renderBlocks(parts.join('\n'), depth + 1)}
        </blockquote>,
      );
      continue;
    }

    const listPattern = UL_ITEM.test(line) ? UL_ITEM : OL_ITEM.test(line) ? OL_ITEM : null;
    if (listPattern) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = listPattern.exec(lines[i] ?? '');
        if (!m) break;
        items.push(m[1] ?? '');
        i++;
      }
      const children = items.map((item, n) => <li key={n}>{renderInline(item, `${key}-${n}`)}</li>);
      blocks.push(
        listPattern === UL_ITEM ? (
          <ul key={key} className="list-disc space-y-1 pl-5 text-sm">
            {children}
          </ul>
        ) : (
          <ol key={key} className="list-decimal space-y-1 pl-5 text-sm">
            {children}
          </ol>
        ),
      );
      continue;
    }

    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (!next.trim() || isBlockStart(next, lines[i + 1])) break;
      para.push(next.trim());
      i++;
    }
    blocks.push(
      <p key={key} className="text-sm leading-relaxed">
        {renderInline(para.join(' '), key)}
      </p>,
    );
  }
  return blocks;
}

export function SafeMarkdown({ content, className }: { content: string; className?: string }) {
  const clean = stripRawHtml(content.replace(/\r\n?/g, '\n'));
  return <div className={`flex flex-col gap-3 text-forest ${className ?? ''}`.trim()}>{renderBlocks(clean)}</div>;
}
