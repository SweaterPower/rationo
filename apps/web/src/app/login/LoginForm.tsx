'use client';

/**
 * R-7.2. Password login for the self-hosted deployment.
 *
 * The API sets an HttpOnly session cookie; the browser never sees the token.
 * On success we hard-navigate to `next` (or /planner) so server-rendered pages
 * start with the cookie in place instead of rendering an anonymous shell first.
 * The error text is intentionally generic — it must not confirm whether an
 * email exists.
 */
import { useState } from 'react';
import { login } from '@/lib/auth-api';

const REASON_MESSAGES: Record<string, string> = {
  expired: 'Сессия истекла. Войдите заново.',
  required: 'Чтобы открыть эту страницу, войдите.',
};

export default function LoginForm({
  reason: rawReason,
  next: rawNextParam,
}: {
  reason?: string;
  next?: string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reason = rawReason ? REASON_MESSAGES[rawReason] : undefined;
  // Only same-site relative paths are honoured — an absolute URL here would be
  // an open redirect.
  const rawNext = rawNextParam ?? '';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/planner';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);
    const result = await login(email, password);
    if (result.ok) {
      window.location.assign(next);
      return;
    }
    setError(result.error);
    setPassword('');
    setLoading(false);
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-50">
      <div className="w-full max-w-sm bg-white rounded-xl shadow-lg p-8">
        <h1 className="text-2xl font-bold text-center mb-2">Вход</h1>
        <p className="text-sm text-center text-[var(--muted-foreground)] mb-6">
          Rationo — планировщик питания
        </p>
        {reason && !error && (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 mb-4">
            {reason}
          </p>
        )}
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="email" className="block text-sm font-medium mb-1">
              Email
            </label>
            <input
              id="email"
              name="email"
              autoComplete="username"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium mb-1">
              Пароль
            </label>
            <input
              id="password"
              name="password"
              autoComplete="current-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              placeholder="••••••••"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            {loading ? 'Входим…' : 'Войти'}
          </button>
        </form>
        <p className="text-xs text-center text-[var(--muted-foreground)] mt-4">
          Аккаунт создаётся администратором на сервере.
        </p>
      </div>
    </div>
  );
}
