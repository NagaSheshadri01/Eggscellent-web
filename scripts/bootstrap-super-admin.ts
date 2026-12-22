/**
 * One-time Super Admin bootstrap (PRD-010).
 * Usage: npx tsx --conditions=react-server scripts/bootstrap-super-admin.ts
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PIN_ENCRYPTION_KEY_V1,
 *      BOOTSTRAP_ADMIN_PHONE, BOOTSTRAP_ADMIN_PIN, optional BOOTSTRAP_ADMIN_NAME.
 */
import { getAdminClient } from '../src/server/supabase/adminClient';
import { encryptPin } from '../src/server/auth/pinCrypto';
import { maskIndianPhone, normalizeIndianPhone } from '../src/shared/utils/phone';

async function main(): Promise<void> {
  const phone = normalizeIndianPhone(process.env.BOOTSTRAP_ADMIN_PHONE ?? '');
  if (!phone) throw new Error('BOOTSTRAP_ADMIN_PHONE must be a valid Indian mobile number.');
  const pin = process.env.BOOTSTRAP_ADMIN_PIN ?? '';
  if (!/^\d{6}$/.test(pin)) throw new Error('BOOTSTRAP_ADMIN_PIN must be exactly 6 digits.');
  const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Super Admin';

  const db = getAdminClient();
  const { data: existing, error: findErr } = await db
    .from('users')
    .select('id')
    .eq('phone', phone)
    .maybeSingle();
  if (findErr) throw new Error(`User lookup failed: ${findErr.message}`);

  let userId: string;
  if (existing) {
    userId = existing.id;
    const { error } = await db
      .from('users')
      .update({
        role: 'SUPER_ADMIN',
        is_active: true,
        full_name: name,
        pin_encrypted: await encryptPin(pin, userId),
        pin_failed_attempts: 0,
        pin_locked_until: null,
      })
      .eq('id', userId);
    if (error) throw new Error(`User update failed: ${error.message}`);
    const now = new Date().toISOString();
    const s = await db.from('user_sessions').update({ revoked_at: now }).eq('user_id', userId).is('revoked_at', null);
    if (s.error) throw new Error(`Session revoke failed: ${s.error.message}`);
    const c = await db.from('pin_gate_challenges').update({ consumed_at: now }).eq('user_id', userId).is('consumed_at', null);
    if (c.error) throw new Error(`PIN challenge revoke failed: ${c.error.message}`);
  } else {
    userId = crypto.randomUUID();
    const { error } = await db.from('users').insert({
      id: userId,
      phone,
      full_name: name,
      role: 'SUPER_ADMIN',
      is_active: true,
      pin_encrypted: await encryptPin(pin, userId),
    });
    if (error) throw new Error(`User insert failed: ${error.message}`);
  }

  const { error: walletErr } = await db
    .from('wallets')
    .upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true });
  if (walletErr) throw new Error(`Wallet ensure failed: ${walletErr.message}`);

  console.info(`Super Admin ready: ${maskIndianPhone(phone)} (${existing ? 'promoted/updated' : 'created'}).`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : 'Bootstrap failed.');
  process.exit(1);
});
