'use client';

import { useState } from 'react';
import { api } from '@/lib/api';

interface LlmConfigPromptProps {
  onConfigured: () => void;
}

export function LlmConfigPrompt({ onConfigured }: LlmConfigPromptProps) {
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [modelName, setModelName] = useState('gpt-4o');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);

    const res = await api.testLlmConnection({
      base_url: baseUrl,
      api_key: apiKey,
      model_name: modelName,
    });
    setTesting(false);

    if (res.success && res.data) {
      const data = res.data as any;
      setTestResult(
        data.success
          ? `✅ Connected — ${data.latency_ms}ms${data.supports_tool_calling ? ' (supports tools)' : ''}`
          : `❌ Failed: ${data.error}`,
      );
    } else {
      setTestResult(`❌ Failed: ${res.error ?? 'Unknown error'}`);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    const res = await api.saveLlmConfig({
      base_url: baseUrl,
      api_key: apiKey,
      model_name: modelName,
    });
    setSaving(false);

    if (res.success) {
      onConfigured();
    } else {
      setError(res.error ?? 'Failed to save config');
    }
  };

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-50">
      <div className="w-full max-w-md bg-white rounded-xl shadow-lg p-8">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold">Rationo</h1>
          <p className="text-sm text-[var(--muted-foreground)] mt-2">
            Configure your LLM provider to get started
          </p>
          <p className="text-xs text-[var(--muted-foreground)] mt-1">
            You bring your own AI — any OpenAI-compatible endpoint works
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Base URL</label>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">API Key</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Model Name</label>
            <input
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="gpt-4o"
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            />
          </div>

          {testResult && (
            <div
              className={`text-sm p-3 rounded ${testResult.startsWith('✅') ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}
            >
              {testResult}
            </div>
          )}

          {error && <div className="text-sm p-3 rounded bg-red-50 text-red-700">{error}</div>}

          <div className="flex gap-3 pt-2">
            <button
              onClick={handleTest}
              disabled={testing || !baseUrl || !apiKey}
              className="flex-1 px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)] disabled:opacity-50"
            >
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !baseUrl || !apiKey || !modelName}
              className="flex-1 px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save & Continue'}
            </button>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-[var(--border)] text-xs text-[var(--muted-foreground)]">
          <p>Supported providers:</p>
          <p className="mt-1">
            OpenAI, Azure OpenAI, Ollama, vLLM, Groq, Together AI, Fireworks, Perplexity, DeepSeek —
            any OpenAI-compatible API
          </p>
        </div>
      </div>
    </div>
  );
}
