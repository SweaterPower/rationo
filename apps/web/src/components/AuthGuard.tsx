'use client';

/**
 * R-7.2. Client-side session gate for the authenticated shell.
 *
 * The server does not know whether the visitor holds a session cookie it can
 * verify (only the API does), so the gate asks `/api/auth/session` once and
 * redirects to `/login` when the answer is "no". Three states are rendered
 * differently so nobody sees a flash of the app before being bounced:
 *
 *   checking -> a quiet placeholder (no navigation, no data fetches)
 *   anonymous -> null while `router.replace` runs
 *   authenticated -> the children
 *
 * Rendering (not fetching) is blocked until the session is known, so a page
 * inside the shell never fires an authenticated request without a cookie.
 */
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { fetchSession } from '@/lib/auth-api';

type Status = 'checking' | 'authenticated' | 'anonymous';

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('checking');
  const [expired, setExpired] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;
    fetchSession().then((state) => {
      if (cancelled) return;
      if (state.status === 'authenticated') {
        setStatus('authenticated');
        return;
      }
      setStatus('anonymous');
      setExpired(state.expired);
      const reason = state.expired ? '?reason=expired' : '';
      router.replace('/login' + reason);
    });
    return () => {
      cancelled = true;
    };
  }, [router, pathname]);

  if (status !== 'authenticated') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-center min-h-screen text-sm text-[var(--muted-foreground)]"
      >
        {status === 'anonymous' && expired
          ? 'Сессия истекла — перенаправляем на вход…'
          : 'Проверяем вход…'}
      </div>
    );
  }

  return <>{children}</>;
}
