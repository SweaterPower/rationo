'use client';

import { useEffect, useState } from 'react';
import { useAppStore } from '@/stores/app-store';
import { api } from '@/lib/api';
import { ChatTab } from '@/components/chat/ChatTab';
import { RecipeListTab } from '@/components/recipes/RecipeListTab';
import { MealPlanTab } from '@/components/meal-plan/MealPlanTab';
import { SessionList } from '@/components/chat/SessionList';
import { LlmConfigPrompt } from '@/components/settings/LlmConfigPrompt';
import { ErrorBoundary } from '@/components/ErrorBoundary';

type Tab = 'chat' | 'recipes' | 'meal-plan';

export default function HomePage() {
  const {
    sessions,
    activeSessionId,
    hasLlmConfig,
    loading,
    error,
    notice,
    loadSessions,
    createSession,
    loadSession,
    setActiveSession,
    setHasLlmConfig,
    setError,
    setNotice,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<Tab>('chat');
  const [checkingLlm, setCheckingLlm] = useState(true);

  // Check LLM config on mount
  useEffect(() => {
    async function check() {
      const res = await api.getLlmStatus();
      setHasLlmConfig(Boolean((res.data as any)?.configured));
      setCheckingLlm(false);
    }
    check();
    loadSessions();
  }, []);

  // Auto-dismiss transient notices (toast-like behavior).
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);

  const session = sessions.find((s) => s.id === activeSessionId);
  const tabState = session?.tabState;

  if (checkingLlm) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  // If no LLM configured, show setup prompt
  if (!hasLlmConfig) {
    return <LlmConfigPrompt onConfigured={() => setHasLlmConfig(true)} />;
  }

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Sidebar */}
      <div className="w-72 border-r border-[var(--border)] flex flex-col bg-[var(--muted)]">
        <div className="p-4 border-b border-[var(--border)] flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold">Rationo</h1>
            <p className="text-xs text-[var(--muted-foreground)] mt-1">AI Meal Planning</p>
          </div>
        </div>

        <SessionList
          sessions={sessions}
          activeId={activeSessionId}
          onSelect={(id) => {
            setActiveSession(id);
            loadSession(id);
          }}
          onNew={() => createSession()}
          loading={loading}
        />

        {/* Bottom nav */}
        <div className="border-t border-[var(--border)] p-3 space-y-1">
          <a
            href="/planner"
            className="block text-sm px-3 py-2 rounded hover:bg-white text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            📋 Meal Planner
          </a>
          <a
            href="/profile"
            className="block text-sm px-3 py-2 rounded hover:bg-white text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            ⚙ Profile & Preferences
          </a>
          <a
            href="/settings"
            className="block text-sm px-3 py-2 rounded hover:bg-white text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            🔑 LLM Settings
          </a>
          <a
            href="/meal-plans"
            className="block text-sm px-3 py-2 rounded hover:bg-white text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            📋 All Meal Plans
          </a>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col">
        {/* Tab Bar */}
        <div className="flex border-b border-[var(--border)] bg-white">
          {(['chat', 'recipes', 'meal-plan'] as Tab[]).map((tab) => {
            const label = tab === 'chat' ? 'Chat' : tab === 'recipes' ? 'Recipes' : 'Meal Plan';
            const disabled =
              tab === 'recipes'
                ? !tabState?.recipesEnabled
                : tab === 'meal-plan'
                  ? !tabState?.mealPlanEnabled
                  : false;

            return (
              <button
                key={tab}
                onClick={() => !disabled && setActiveTab(tab)}
                disabled={disabled}
                className={`px-6 py-3 text-sm font-medium border-b-2 transition-colors ${
                  activeTab === tab
                    ? 'border-[var(--primary)] text-[var(--primary)]'
                    : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                } ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Error banner */}
        {error && (
          <div className="bg-red-50 border-b border-red-200 px-6 py-2 text-sm text-red-700 flex justify-between">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="font-medium hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Notice banner */}
        {notice && (
          <div className="bg-blue-50 border-b border-blue-200 px-6 py-2 text-sm text-blue-700 flex justify-between">
            <span>{notice}</span>
            <button onClick={() => setNotice(null)} className="font-medium hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Tab Content */}
        <div className="flex-1 overflow-hidden">
          {!session ? (
            <div className="flex items-center justify-center h-full text-[var(--muted-foreground)]">
              <div className="text-center">
                <p className="text-lg mb-2">No session selected</p>
                <p className="text-sm">Create a new meal plan or select an existing one</p>
              </div>
            </div>
          ) : (
            <ErrorBoundary>
              {activeTab === 'chat' && <ChatTab session={session} />}
              {activeTab === 'recipes' && <RecipeListTab session={session} />}
              {activeTab === 'meal-plan' && <MealPlanTab session={session} />}
            </ErrorBoundary>
          )}
        </div>
      </div>
    </div>
  );
}
