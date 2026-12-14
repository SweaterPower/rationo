'use client';

/**
 * R-5.10. The sidebar shell used to live inside `app/planner/layout.tsx`, so
 * `/profile` — which sits outside `/planner` — rendered without it: no skip
 * link, no navigation, no `aria-current`. It lives here now and both routes
 * mount it, so the landmarks cannot drift apart again.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AuthGuard } from './AuthGuard';
import { LogoutButton } from './LogoutButton';

const NAV = [
  { href: '/planner', label: 'Meal Plans', icon: '📋' },
  { href: '/planner/recipes', label: 'Recipes', icon: '🍲' },
  { href: '/planner/deleted', label: 'Recently deleted', icon: '🗑' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex h-screen overflow-hidden">
      {/* First tab stop: keyboard users can jump past the sidebar. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:px-3 focus:py-2 focus:bg-white focus:rounded focus:border focus:border-[var(--border)] focus:text-sm"
      >
        Skip to main content
      </a>

      <aside className="w-60 border-r border-[var(--border)] bg-[var(--muted)] flex flex-col">
        <div className="p-4 border-b border-[var(--border)]">
          <Link href="/planner" className="text-lg font-bold">
            Rationo
          </Link>
          <p className="text-xs text-[var(--muted-foreground)] mt-1">Meal planner</p>
        </div>

        <nav aria-label="Main" className="p-3 space-y-1 flex-1">
          {NAV.map((item) => {
            const active =
              item.href === '/planner'
                ? pathname === '/planner' || pathname.startsWith('/planner/plans')
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`block text-sm px-3 py-2 rounded ${
                  active
                    ? 'bg-white font-medium text-[var(--foreground)] shadow-sm'
                    : 'text-[var(--muted-foreground)] hover:bg-white'
                }`}
              >
                {/* The emoji is decoration: the label already names the link. */}
                <span className="mr-2" aria-hidden="true">
                  {item.icon}
                </span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border)] p-3 space-y-1">
          <nav aria-label="Account">
            <Link
              href="/profile"
              aria-current={pathname.startsWith('/profile') ? 'page' : undefined}
              className="block text-sm px-3 py-2 rounded text-[var(--muted-foreground)] hover:bg-white"
            >
              <span className="mr-2" aria-hidden="true">
                ⚙
              </span>
              Profile
            </Link>
            {/* R-7.2: clears the HttpOnly session cookie, then leaves for /login. */}
            <LogoutButton />
          </nav>
        </div>
      </aside>

      <main id="main-content" className="flex-1 overflow-y-auto">
        {/* R-7.2: no page inside the shell renders before the session is known. */}
        <AuthGuard>{children}</AuthGuard>
      </main>
    </div>
  );
}
