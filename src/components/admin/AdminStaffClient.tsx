'use client';

import { useCallback, useState } from 'react';
import type { listAdminUsers } from '@/server/domain/admin-staff.service';

export type AdminUserRow = Awaited<ReturnType<typeof listAdminUsers>>['users'][number];
export type StaffRole = 'DELIVERY_PARTNER' | 'OPERATIONS_STAFF' | 'SUPER_ADMIN';

const STAFF_ROLES: readonly StaffRole[] = ['DELIVERY_PARTNER', 'OPERATIONS_STAFF', 'SUPER_ADMIN'];

const btn =
  'rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60';
const btnPrimary =
  'rounded-md bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:bg-disabled';
const field = 'mt-1 w-full rounded-md border border-line bg-white px-2 py-2 text-sm font-normal';
const badge = 'inline-block rounded-md px-2 py-0.5 text-xs font-bold';

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  const code = body?.error?.code;
  const message = body?.error?.message ?? 'Request failed. Please try again.';
  return code ? `${code}: ${message}` : message;
}

export function StaffTable({
  staff,
  currentAdminUserId,
  onEdit,
  onReveal,
}: {
  staff: readonly AdminUserRow[];
  currentAdminUserId: string;
  onEdit?: (row: AdminUserRow) => void;
  onReveal?: (row: AdminUserRow) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-pale-green text-xs uppercase">
          <tr>
            <th className="p-2">Name</th>
            <th className="p-2">Phone</th>
            <th className="p-2">Role</th>
            <th className="p-2">Status</th>
            <th className="p-2">Actions</th>
          </tr>
        </thead>
        <tbody>
          {staff.map((row) => {
            const failed = Number(row.pin_failed_attempts ?? 0);
            return (
              <tr key={row.id} data-user-id={row.id} className="border-t border-line">
                <td className="p-2 font-semibold">
                  {row.full_name}
                  {row.id === currentAdminUserId ? (
                    <span className={`${badge} ml-2 bg-pale-yellow text-forest`}>Current Account</span>
                  ) : null}
                </td>
                <td className="p-2">{row.phone}</td>
                <td className="p-2">
                  <span className={`${badge} bg-pale-green text-forest`}>{row.role}</span>
                </td>
                <td className="p-2">
                  <span className={`${badge} ${row.is_active ? 'bg-pale-green text-forest' : 'bg-skipped text-muted'}`}>
                    {row.is_active ? 'Active' : 'Inactive'}
                  </span>
                  {row.is_pin_locked ? (
                    <span className={`${badge} ml-1 bg-locked text-cutoff`}>PIN Locked</span>
                  ) : failed > 0 ? (
                    <span className={`${badge} ml-1 bg-locked text-cutoff`}>{failed} failed attempts</span>
                  ) : null}
                </td>
                <td className="p-2">
                  <div className="flex gap-2">
                    <button type="button" className={btn} onClick={() => onEdit?.(row)}>
                      Edit
                    </button>
                    <button type="button" className={btn} onClick={() => onReveal?.(row)}>
                      Reveal PIN
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {staff.length === 0 ? (
            <tr>
              <td colSpan={5} className="p-3 text-muted">
                No staff accounts.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function PinRevealModal({
  target,
  revealedPin = null,
  submitting = false,
  error = null,
  onConfirm,
  onClose,
}: {
  target: Pick<AdminUserRow, 'id' | 'full_name'>;
  revealedPin?: string | null;
  submitting?: boolean;
  error?: string | null;
  onConfirm?: () => void;
  onClose?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="pin-reveal-title" className="w-full max-w-md rounded-md bg-white p-4 shadow-lg">
        <h2 id="pin-reveal-title" className="font-display text-lg font-extrabold">
          Reveal PIN: {target.full_name}
        </h2>
        <p role="alert" className="mt-2 rounded-md bg-pale-yellow p-2 text-sm font-semibold">
          Revealing a staff PIN writes a permanent STAFF_PIN_REVEALED entry to security_audit_logs.
        </p>
        {revealedPin ? (
          <p className="mt-3 text-center font-mono text-3xl font-extrabold tracking-widest" data-revealed-pin>
            {revealedPin}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-sm font-semibold text-cutoff">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={btn} onClick={onClose}>
            Close
          </button>
          {revealedPin ? null : (
            <button type="button" className={btnPrimary} onClick={onConfirm} disabled={submitting}>
              {submitting ? 'Revealing…' : 'Confirm & Reveal PIN'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function CustomerCodSection({
  customers,
  query = '',
  reasonById = {},
  busyId = null,
  error = null,
  onQueryChange,
  onSearch,
  onReasonChange,
  onToggle,
}: {
  customers: readonly AdminUserRow[];
  query?: string;
  reasonById?: Record<string, string>;
  busyId?: string | null;
  error?: string | null;
  onQueryChange?: (q: string) => void;
  onSearch?: () => void;
  onReasonChange?: (id: string, reason: string) => void;
  onToggle?: (row: AdminUserRow, nextBlocked: boolean) => void;
}) {
  return (
    <section aria-label="Customer COD Controls" className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch?.();
        }}
      >
        <input
          type="search"
          value={query}
          onChange={(e) => onQueryChange?.(e.target.value)}
          placeholder="Search customers by name or phone"
          className={field}
        />
        <button type="submit" className={btnPrimary}>
          Search
        </button>
      </form>
      {error ? (
        <p role="alert" className="text-sm font-semibold text-cutoff">
          {error}
        </p>
      ) : null}
      <ul className="space-y-2">
        {customers.map((c) => {
          const reason = reasonById[c.id] ?? '';
          const blocked = c.cod_blocked === true;
          const reasonOk = reason.trim().length >= 3;
          return (
            <li key={c.id} data-customer-id={c.id} className="rounded-md border border-line bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{c.full_name}</span>
                <span className="text-sm text-muted">{c.phone}</span>
                <span className={`${badge} ${blocked ? 'bg-locked text-cutoff' : 'bg-pale-green text-forest'}`}>
                  {blocked ? 'COD Blocked' : 'COD Allowed'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="flex-1 text-xs font-bold">
                  Reason (min 3 characters)
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => onReasonChange?.(c.id, e.target.value)}
                    className={field}
                    maxLength={500}
                  />
                </label>
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={!reasonOk || busyId === c.id}
                  onClick={() => onToggle?.(c, !blocked)}
                >
                  {blocked ? 'Unblock COD' : 'Block COD'}
                </button>
              </div>
            </li>
          );
        })}
        {customers.length === 0 ? <li className="text-sm text-muted">No customers found.</li> : null}
      </ul>
    </section>
  );
}

type FormState = { full_name: string; phone: string; role: StaffRole; pin: string; is_active: boolean };
const emptyForm: FormState = { full_name: '', phone: '', role: 'DELIVERY_PARTNER', pin: '', is_active: true };

export function AdminStaffClient({
  initialStaff,
  initialCustomers,
  currentAdminUserId,
}: {
  initialStaff: readonly AdminUserRow[];
  initialCustomers: readonly AdminUserRow[];
  currentAdminUserId: string;
}) {
  const [tab, setTab] = useState<'staff' | 'cod'>('staff');
  const [staff, setStaff] = useState<readonly AdminUserRow[]>(initialStaff);
  const [customers, setCustomers] = useState<readonly AdminUserRow[]>(initialCustomers);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [edit, setEdit] = useState<{ full_name: string; role: StaffRole; pin: string; is_active: boolean }>({
    full_name: '',
    role: 'DELIVERY_PARTNER',
    pin: '',
    is_active: true,
  });
  const [revealTarget, setRevealTarget] = useState<AdminUserRow | null>(null);
  const [revealedPin, setRevealedPin] = useState<string | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [codError, setCodError] = useState<string | null>(null);

  const jsonInit = (method: string, body: unknown): RequestInit => ({
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const reloadStaff = useCallback(async () => {
    const res = await fetch('/api/admin/staff?view=staff', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(await readError(res));
    const data = (await res.json()) as { users: AdminUserRow[] };
    setStaff(data.users);
  }, []);

  const reloadCustomers = useCallback(async (q: string) => {
    const params = new URLSearchParams({ view: 'customers', limit: '50' });
    if (q.trim() !== '') params.set('q', q.trim());
    const res = await fetch(`/api/admin/staff?${params.toString()}`, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(await readError(res));
    const data = (await res.json()) as { users: AdminUserRow[] };
    setCustomers(data.users);
  }, []);

  const submitCreate = async () => {
    setError(null);
    setCreating(true);
    try {
      const res = await fetch('/api/admin/staff', jsonInit('POST', form));
      if (res.status !== 201) {
        setError(await readError(res));
        return;
      }
      setForm(emptyForm);
      await reloadStaff();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (row: AdminUserRow) => {
    setEditing(row);
    setError(null);
    setEdit({ full_name: row.full_name, role: row.role as StaffRole, pin: '', is_active: row.is_active === true });
  };

  const submitEdit = async () => {
    if (!editing) return;
    setError(null);
    const payload: Record<string, unknown> = { full_name: edit.full_name, role: edit.role, is_active: edit.is_active };
    if (edit.pin !== '') payload.pin = edit.pin;
    try {
      const res = await fetch(`/api/admin/staff/${editing.id}`, jsonInit('PATCH', payload));
      if (!res.ok) {
        setError(await readError(res));
        return;
      }
      setEditing(null);
      await reloadStaff();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    }
  };

  const openReveal = (row: AdminUserRow) => {
    setRevealTarget(row);
    setRevealedPin(null);
    setRevealError(null);
  };
  const closeReveal = () => {
    setRevealedPin(null);
    setRevealTarget(null);
    setRevealError(null);
  };
  const confirmReveal = async () => {
    if (!revealTarget) return;
    setRevealBusy(true);
    setRevealError(null);
    try {
      const res = await fetch(`/api/admin/staff/${revealTarget.id}/reveal-pin`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setRevealError(await readError(res));
        return;
      }
      const data = (await res.json()) as { pin: string };
      setRevealedPin(data.pin);
    } catch (e) {
      setRevealError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setRevealBusy(false);
    }
  };

  const toggleCod = async (row: AdminUserRow, nextBlocked: boolean) => {
    setCodError(null);
    setBusyId(row.id);
    try {
      const res = await fetch(
        `/api/admin/staff/${row.id}`,
        jsonInit('PATCH', { cod_blocked: nextBlocked, reason: (reasons[row.id] ?? '').trim() }),
      );
      if (!res.ok) {
        setCodError(await readError(res));
        return;
      }
      setReasons((r) => ({ ...r, [row.id]: '' }));
      await reloadCustomers(query);
    } catch (e) {
      setCodError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusyId(null);
    }
  };

  const editingSelf = editing !== null && editing.id === currentAdminUserId;

  return (
    <div className="space-y-4 p-4">
      <h1 className="font-display text-2xl font-extrabold text-forest">Staff &amp; Customers</h1>
      <div role="tablist" className="flex gap-2">
        <button type="button" role="tab" aria-selected={tab === 'staff'} className={tab === 'staff' ? btnPrimary : btn} onClick={() => setTab('staff')}>
          Staff &amp; Riders
        </button>
        <button type="button" role="tab" aria-selected={tab === 'cod'} className={tab === 'cod' ? btnPrimary : btn} onClick={() => setTab('cod')}>
          Customer COD Controls
        </button>
      </div>

      {tab === 'staff' ? (
        <div className="space-y-4">
          {error ? (
            <p role="alert" className="rounded-md bg-locked p-2 text-sm font-semibold text-cutoff">
              {error}
            </p>
          ) : null}
          <StaffTable staff={staff} currentAdminUserId={currentAdminUserId} onEdit={startEdit} onReveal={openReveal} />

          <form
            className="grid gap-3 rounded-md border border-line bg-white p-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submitCreate();
            }}
          >
            <h2 className="font-display text-lg font-extrabold sm:col-span-2">Create Staff</h2>
            <label className="text-xs font-bold">
              Full name
              <input className={field} value={form.full_name} maxLength={100} required onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
            </label>
            <label className="text-xs font-bold">
              Phone (10-digit or +91)
              <input className={field} value={form.phone} inputMode="tel" required onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </label>
            <label className="text-xs font-bold">
              Role
              <select className={field} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as StaffRole })}>
                {STAFF_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold">
              6-digit PIN
              <input className={field} value={form.pin} inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="off" onChange={(e) => setForm({ ...form, pin: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-xs font-bold">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              Active
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className={btnPrimary} disabled={creating}>
                {creating ? 'Creating…' : 'Create Staff'}
              </button>
            </div>
          </form>

          {editing ? (
            <form
              className="grid gap-3 rounded-md border-2 border-gold bg-white p-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submitEdit();
              }}
            >
              <h2 className="font-display text-lg font-extrabold sm:col-span-2">Edit Staff: {editing.full_name}</h2>
              <label className="text-xs font-bold">
                Full name
                <input className={field} value={edit.full_name} maxLength={100} required onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} />
              </label>
              <label className="text-xs font-bold">
                Role
                <select className={field} value={edit.role} disabled={editingSelf} onChange={(e) => setEdit({ ...edit, role: e.target.value as StaffRole })}>
                  {STAFF_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold">
                New 6-digit PIN (optional)
                <input className={field} value={edit.pin} inputMode="numeric" maxLength={6} autoComplete="off" onChange={(e) => setEdit({ ...edit, pin: e.target.value })} />
              </label>
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={edit.is_active} disabled={editingSelf} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />
                Active
              </label>
              <p className="text-xs text-muted sm:col-span-2">
                Updating PIN, role, or deactivating immediately revokes active sessions and clears any 15-minute lockout
              </p>
              {editingSelf ? (
                <p className="text-xs font-semibold text-cutoff sm:col-span-2">You cannot deactivate or demote your own account.</p>
              ) : null}
              <div className="flex gap-2 sm:col-span-2">
                <button type="submit" className={btnPrimary}>
                  Save Changes
                </button>
                <button type="button" className={btn} onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : (
        <CustomerCodSection
          customers={customers}
          query={query}
          reasonById={reasons}
          busyId={busyId}
          error={codError}
          onQueryChange={setQuery}
          onSearch={() => {
            setCodError(null);
            reloadCustomers(query).catch((e: unknown) => setCodError(e instanceof Error ? e.message : 'Request failed.'));
          }}
          onReasonChange={(id, reason) => setReasons((r) => ({ ...r, [id]: reason }))}
          onToggle={(row, next) => void toggleCod(row, next)}
        />
      )}

      {revealTarget ? (
        <PinRevealModal
          target={revealTarget}
          revealedPin={revealedPin}
          submitting={revealBusy}
          error={revealError}
          onConfirm={() => void confirmReveal()}
          onClose={closeReveal}
        />
      ) : null}
    </div>
  );
}
