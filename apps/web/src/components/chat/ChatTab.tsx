'use client';

import { useState, useRef, useEffect } from 'react';
import { useAppStore } from '@/stores/app-store';
import { MealPlanPreviewCard } from '@/components/meal-plan/MealPlanPreviewCard';

interface ChatTabProps {
  session: {
    id: string;
    status: string;
    context: any;
    messages: Array<{ role: string; content: string }>;
    tabState: { recipesEnabled: boolean; mealPlanEnabled: boolean };
  };
}

export function ChatTab({ session }: ChatTabProps) {
  const [input, setInput] = useState('');
  const { sendMessage, startPlanning, applyPlan, loading, streamingMessage } = useAppStore();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages.length, streamingMessage]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    await sendMessage(input);
    setInput('');
  };

  const isPlanning = session.status === 'planning';
  const hasRecipes = session.context?.recipes && Object.keys(session.context.recipes).length > 0;

  return (
    <div className="flex flex-col h-full">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {session.messages.length === 0 && !streamingMessage && (
          <div className="text-center text-[var(--muted-foreground)] mt-20">
            <p className="text-lg mb-2">Start your meal plan conversation</p>
            <p className="text-sm">
              Tell the AI about your dietary preferences, goals, and time period
            </p>
            {isPlanning && (
              <p className="text-sm mt-2 text-[var(--primary)]">
                Phase: Planning — ask the AI to create a meal plan with your selected recipes
              </p>
            )}
          </div>
        )}

        {session.messages.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[80%] rounded-lg px-4 py-2 text-sm whitespace-pre-wrap ${
                msg.role === 'user'
                  ? 'bg-[var(--primary)] text-white'
                  : 'bg-[var(--muted)] text-[var(--foreground)]'
              }`}
            >
              {msg.content}
            </div>
          </div>
        ))}

        {/* Live streaming message */}
        {streamingMessage !== null && (
          <div className="flex justify-start">
            <div className="max-w-[80%] rounded-lg px-4 py-2 text-sm bg-[var(--muted)] text-[var(--foreground)]">
              {streamingMessage}
              <span className="inline-block w-1.5 h-4 bg-[var(--primary)] ml-0.5 animate-pulse" />
            </div>
          </div>
        )}

        {/* Meal Plan Preview — shown when AI proposes a plan */}
        {session.context?.tentativePlan && !session.context?.appliedPlan && (
          <div className="max-w-lg mx-auto">
            <MealPlanPreviewCard
              plan={session.context.tentativePlan}
              recipes={session.context.recipes ?? {}}
              onApply={() => applyPlan()}
              onModify={() => {
                // Pre-fill the chat input so the user can describe the change.
                setInput('Please modify the plan: ');
                inputRef.current?.focus();
              }}
              loading={loading}
            />
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Phase actions */}
      <div className="px-6 pb-2 flex gap-2">
        {!isPlanning && session.messages.length > 0 && hasRecipes && (
          <button
            onClick={startPlanning}
            disabled={loading}
            className="text-sm px-4 py-2 rounded bg-[var(--success)] text-white hover:bg-green-700 disabled:opacity-50"
          >
            Start Planning →
          </button>
        )}
      </div>

      {/* Input */}
      <form onSubmit={handleSubmit} className="p-4 border-t border-[var(--border)]">
        <div className="flex gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              loading
                ? 'AI is thinking...'
                : isPlanning
                  ? 'Ask AI to create a meal plan...'
                  : 'Describe your meal preferences...'
            }
            disabled={loading}
            className="flex-1 px-4 py-2 border border-[var(--border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)] disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            Send
          </button>
        </div>
      </form>
    </div>
  );
}