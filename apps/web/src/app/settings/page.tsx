'use client';

import { useState, useEffect } from 'react';
import { api } from '@/lib/api';

export default function SettingsPage() {
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [modelName, setModelName] = useState('gpt-4o');
  const [maxTokens, setMaxTokens] = useState(4096);
  const [temperature, setTemperature] = useState(0.7);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasConfig, setHasConfig] = useState(false);

  useEffect(() => {
    async function load() {
      const res = await api.getLlmConfig();
      if (res.success && res.data) {
        const config = res.data as any;
        setBaseUrl(config.base_url ?? 'https://api.openai.com/v1');
        setModelName(config.model_name ?? 'gpt-4o');
        setMaxTokens(config.max_tokens ?? 4096);
        setTemperature(Number(config.temperature ?? 0.7));
        setHasConfig(true);
      }
    }
    load();
  }, []);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await api.testLlmConnection({
      base_url: baseUrl,
      api_key: apiKey,
      model_name: modelName,
    });
    setTesting(false);
    if (res.success && res.data) {
      const data = res.data as any;
      setTestResult(data.success ? `✅ Connected — ${data.latency_ms}ms` : `❌ ${data.error}`);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    const payload: Record<string, unknown> = {
      base_url: baseUrl,
      model_name: modelName,
      max_tokens: maxTokens,
      temperature,
    };
    // Only send api_key if the user entered a new one (preserve existing on blank)
    if (apiKey.trim().length > 0) {
      payload.api_key = apiKey;
    }
    const res = await api.saveLlmConfig(payload);
    setSaving(false);
    if (res.success) {
      setSuccessMsg('LLM config saved');
      setHasConfig(true);
    } else {
      setError(res.error ?? 'Failed to save');
    }
  };

  const handleDelete = async () => {
    await api.deleteLlmConfig();
    setHasConfig(false);
    setBaseUrl('https://api.openai.com/v1');
    setModelName('gpt-4o');
    setApiKey('');
    setSuccessMsg('LLM config removed');
  };

  return (
    <div className="max-w-2xl mx-auto p-6">
      <h1 className="text-2xl font-bold mb-6">Settings</h1>

      <section className="mb-8">
        <h2 className="text-lg font-semibold mb-4">LLM Provider</h2>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Base URL</label>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">API Key</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={hasConfig ? 'Leave blank to keep existing' : 'sk-...'}
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Model Name</label>
            <input
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Max Tokens</label>
              <input
                type="number"
                value={maxTokens}
                onChange={(e) => setMaxTokens(Number(e.target.value))}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Temperature</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm"
              />
            </div>
          </div>
        </div>

        {testResult && (
          <div
            className={`mt-3 text-sm p-3 rounded ${testResult.startsWith('✅') ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}
          >
            {testResult}
          </div>
        )}
        {successMsg && (
          <div className="mt-3 text-sm p-3 rounded bg-green-50 text-green-700">{successMsg}</div>
        )}
        {error && <div className="mt-3 text-sm p-3 rounded bg-red-50 text-red-700">{error}</div>}

        <div className="flex gap-3 mt-4">
          <button
            onClick={handleTest}
            disabled={testing || !apiKey}
            className="px-4 py-2 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)] disabled:opacity-50"
          >
            {testing ? 'Testing...' : 'Test Connection'}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 bg-[var(--primary)] text-white rounded-lg text-sm hover:bg-[var(--primary-hover)] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
          {hasConfig && (
            <button
              onClick={handleDelete}
              className="px-4 py-2 border border-red-200 text-red-600 rounded-lg text-sm hover:bg-red-50"
            >
              Remove Config
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
