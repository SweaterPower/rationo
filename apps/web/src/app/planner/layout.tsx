'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  { href: '/planner', label: 'Meal Plans', icon: '📋' },
  { href: '/planner/recipes', label: 'Recipes', icon: '🍲' },
];

export default function PlannerLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="w-60 border-r border-[var(--border)] bg-[var(--muted)] flex flex-col">
        <div className="p-4 border-b border-[var(--border)]">
          <Link href="/planner" className="text-lg font-bold">
            Rationo
          </Link>
          <p className="text-xs text-[var(--muted-foreground)] mt-1">Meal planner</p>
        </div>

        <nav className="p-3 space-y-1 flex-1">
          {NAV.map((item) => {
            const active =
              item.href === '/planner'
                ? pathname === '/planner' || pathname.startsWith('/planner/plans')
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`block text-sm px-3 py-2 rounded ${
                  active
                    ? 'bg-white font-medium text-[var(--foreground)] shadow-sm'
                    : 'text-[var(--muted-foreground)] hover:bg-white'
                }`}
              >
                <span className="mr-2">{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border)] p-3 space-y-1">
          <Link
            href="/"
            className="block text-sm px-3 py-2 rounded text-[var(--muted-foreground)] hover:bg-white"
          >
            💬 AI Assistant
          </Link>
          <Link
            href="/profile"
            className="block text-sm px-3 py-2 rounded text-[var(--muted-foreground)] hover:bg-white"
          >
            ⚙ Profile
          </Link>
          <Link
            href="/settings"
            className="block text-sm px-3 py-2 rounded text-[var(--muted-foreground)] hover:bg-white"
          >
            🔑 LLM Settings
          </Link>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
