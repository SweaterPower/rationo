'use client';

interface SessionListProps {
  sessions: Array<{ id: string; status: string; context: any }>;
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  loading: boolean;
}

export function SessionList({ sessions, activeId, onSelect, onNew, loading }: SessionListProps) {
  return (
    <div className="flex-1 flex flex-col">
      <div className="p-3 border-b border-[var(--border)]">
        <button
          onClick={onNew}
          disabled={loading}
          className="w-full py-2 px-4 bg-[var(--primary)] text-white rounded-lg text-sm font-medium hover:bg-[var(--primary-hover)] disabled:opacity-50"
        >
          + New Meal Plan
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {sessions.length === 0 && (
          <div className="p-4 text-center text-xs text-[var(--muted-foreground)]">
            No sessions yet
          </div>
        )}

        {sessions.map((session) => {
          const context = session.context as any;
          const recipeCount = context?.recipes ? Object.keys(context.recipes).length : 0;

          return (
            <button
              key={session.id}
              onClick={() => onSelect(session.id)}
              className={`w-full text-left p-3 border-b border-[var(--border)] hover:bg-white transition-colors ${
                activeId === session.id ? 'bg-white' : ''
              }`}
            >
              <div className="text-sm font-medium truncate">
                Meal Plan{' '}
                {session.status === 'completed'
                  ? '(Completed)'
                  : session.status === 'planning'
                    ? '(Planning)'
                    : '(Chatting)'}
              </div>
              <div className="text-xs text-[var(--muted-foreground)] mt-1">
                {recipeCount} recipe{recipeCount !== 1 ? 's' : ''} · {session.status}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
