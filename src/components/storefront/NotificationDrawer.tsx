'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatIstDateTime } from './WalletClient';

export interface NotificationView {
  id: string;
  title: string;
  body: string;
  link_url: string | null;
  is_read: boolean;
  created_at: string;
}

interface NotificationsPage {
  notifications?: NotificationView[];
  unread_count?: number;
  next_cursor?: string | null;
}

interface MarkReadResponse {
  unread_count?: number;
}

/** Only same-origin absolute paths are allowed (blocks https:, javascript:, //host). */
export function sanitizeNotificationLink(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  if (!url.startsWith('/') || url.startsWith('//') || url.startsWith('/\\')) return null;
  return url;
}

export interface NotificationListViewProps {
  notifications: NotificationView[];
  unreadCount: number;
  nextCursor: string | null;
  busy?: boolean;
  error?: string | null;
  onMarkRead?: (id: string) => void;
  onMarkAllRead?: () => void;
  onLoadMore?: () => void;
}

const touch = 'inline-flex min-h-11 min-w-11 items-center justify-center';

export function NotificationListView({
  notifications,
  unreadCount,
  nextCursor,
  busy = false,
  error = null,
  onMarkRead,
  onMarkAllRead,
  onLoadMore,
}: NotificationListViewProps) {
  const sorted = [...notifications].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <div className="flex flex-col gap-2">
      {error ? (
        <p role="alert" className="rounded-[12px] bg-locked p-2 text-xs font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      {unreadCount > 0 ? (
        <button
          type="button"
          onClick={onMarkAllRead}
          disabled={busy}
          className={`${touch} self-end rounded-[16px] px-3 text-xs font-bold text-forest underline disabled:opacity-60`}
        >
          Mark all read
        </button>
      ) : null}
      {sorted.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted">No notifications yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sorted.map((n) => {
            const href = sanitizeNotificationLink(n.link_url);
            return (
              <li
                key={n.id}
                data-unread={n.is_read ? 'false' : 'true'}
                className={`flex flex-col gap-1 rounded-[12px] border p-3 ${
                  n.is_read ? 'border-line bg-white' : 'border-gold bg-pale-green'
                }`}
              >
                <div className="flex items-start gap-2">
                  {!n.is_read ? (
                    <span aria-label="Unread" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-gold" />
                  ) : null}
                  <p className="text-sm font-bold text-forest">{n.title}</p>
                </div>
                <p className="text-sm text-muted">{n.body}</p>
                <p className="text-xs text-muted">{formatIstDateTime(n.created_at)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {href ? (
                    <Link href={href} className={`${touch} px-2 text-xs font-bold text-forest underline`}>
                      View
                    </Link>
                  ) : null}
                  {!n.is_read ? (
                    <button
                      type="button"
                      onClick={() => onMarkRead?.(n.id)}
                      disabled={busy}
                      className={`${touch} px-2 text-xs font-bold text-forest underline disabled:opacity-60`}
                    >
                      Mark read
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {nextCursor !== null ? (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={busy}
          className={`${touch} self-center rounded-[16px] border border-line px-4 text-sm font-bold text-forest disabled:opacity-60`}
        >
          Load more
        </button>
      ) : null}
    </div>
  );
}

export interface NotificationDrawerProps {
  open: boolean;
  onClose: () => void;
  unreadCount: number;
  onUnreadCountChange: (count: number) => void;
}

export function NotificationDrawer({ open, onClose, unreadCount, onUnreadCountChange }: NotificationDrawerProps) {
  const [items, setItems] = useState<NotificationView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch('/api/notifications?limit=25', { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw new Error('load');
        const data = (await res.json()) as NotificationsPage;
        setItems(data.notifications ?? []);
        setNextCursor(data.next_cursor ?? null);
        if (typeof data.unread_count === 'number') onUnreadCountChange(data.unread_count);
      } catch {
        if (!controller.signal.aborted) setError('Could not load notifications. Please try again.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const loadMore = useCallback(async () => {
    if (nextCursor === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/notifications?limit=25&cursor=${encodeURIComponent(nextCursor)}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('load');
      const data = (await res.json()) as NotificationsPage;
      setItems((prev) => {
        const seen = new Set(prev.map((n) => n.id));
        return [...prev, ...(data.notifications ?? []).filter((n) => !seen.has(n.id))];
      });
      setNextCursor(data.next_cursor ?? null);
      if (typeof data.unread_count === 'number') onUnreadCountChange(data.unread_count);
    } catch {
      setError('Could not load more notifications.');
    } finally {
      setBusy(false);
    }
  }, [nextCursor, onUnreadCountChange]);

  const markRead = useCallback(
    async (payload: { notification_ids: string[] } | { mark_all: true }) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/notifications', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error('mark');
        const data = (await res.json()) as MarkReadResponse;
        const ids = 'notification_ids' in payload ? new Set(payload.notification_ids) : null;
        setItems((prev) => prev.map((n) => (ids === null || ids.has(n.id) ? { ...n, is_read: true } : n)));
        if (typeof data.unread_count === 'number') onUnreadCountChange(data.unread_count);
      } catch {
        setError('Could not update notifications. Please try again.');
      } finally {
        setBusy(false);
      }
    },
    [onUnreadCountChange],
  );

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Notifications"
      className="absolute right-2 top-full z-20 mt-2 flex max-h-[70vh] w-[min(360px,calc(100vw-16px))] flex-col gap-2 overflow-y-auto rounded-[16px] border border-line bg-white p-3"
      style={{ boxShadow: '0 8px 20px rgba(10, 54, 34, 0.14)' }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-extrabold text-forest">Notifications</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close notifications"
          className={`${touch} rounded-[16px] text-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold`}
        >
          ✕
        </button>
      </div>
      <NotificationListView
        notifications={items}
        unreadCount={unreadCount}
        nextCursor={nextCursor}
        busy={busy}
        error={error}
        onMarkRead={(id) => void markRead({ notification_ids: [id] })}
        onMarkAllRead={() => void markRead({ mark_all: true })}
        onLoadMore={() => void loadMore()}
      />
    </div>
  );
}
