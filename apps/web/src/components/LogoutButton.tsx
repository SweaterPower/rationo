'use client';

/**
 * R-7.2. "Log out" control for the shell.
 *
 * Calls `/api/auth/logout` (which clears the HttpOnly cookie — the only place
 * the cookie can be cleared, since JS cannot touch it) and then hard-navigates
 * to /login so the next page is fetched without a session.
 */
import { useState } from 'react';
import { logout } from '@/lib/auth-api';

export function LogoutButton() {
  const [busy, setBusy] = useState(false);

  async function handleLogout() {
    if (busy) return;
    setBusy(true);
    await logout();
    window.location.assign('/login');
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={busy}
      className="w-full text-left text-sm px-3 py-2 rounded text-[var(--muted-foreground)] hover:bg-white disabled:opacity-50"
    >
      <span className="mr-2" aria-hidden="true">
        🚪
      </span>
      {busy ? 'Выходим…' : 'Выйти'}
    </button>
  );
}
