import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Shared mock references that can be configured per-test
const mockGetConfig = vi.fn();

vi.mock('../services/index', () => ({
  LlmConfigService: vi.fn().mockImplementation(() => ({
    getConfig: mockGetConfig,
  })),
}));

vi.mock('../utils/encryption', () => ({
  decrypt: vi.fn((data: any) => {
    if (data.encrypted === 'encrypted-key') return 'sk-decrypted-key';
    return 'sk-fallback-decrypted';
  }),
}));

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

// Mock the AI SDK to avoid actual HTTP calls
vi.mock('@ai-sdk/openai', () => ({
  createOpenAI: vi.fn(() => {
    const modelFn = () => ({
      modelId: 'gpt-4o',
      spec: 'vercel',
      provider: 'openai',
    });
    return modelFn;
  }),
}));

vi.mock('ai', () => ({
  generateText: vi.fn().mockResolvedValue({
    finishReason: 'stop',
    text: 'ok',
  }),
  streamText: vi.fn(() => ({
    fullStream: {
      [Symbol.asyncIterator]: async function* () {
        yield { type: 'text-delta', textDelta: 'Hello' };
      },
    },
  })),
}));

describe('LlmProviderService', () => {
  beforeEach(() => {
    mockGetConfig.mockReset();
    // Reset env vars
    delete process.env.LLM_DEFAULT_API_KEY;
    delete process.env.LLM_DEFAULT_BASE_URL;
    delete process.env.LLM_DEFAULT_MODEL;
  });

  it('returns decrypted config from database when available', async () => {
    mockGetConfig.mockResolvedValueOnce({
      id: 'config-1',
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKeyEncrypted: 'encrypted-key',
      apiKeyNonce: 'nonce',
      apiKeyTag: 'tag',
      modelName: 'gpt-4o',
      maxTokens: 4096,
      temperature: '0.70',
    });

    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const result = await service.getConfig('user-1');

    expect(result).not.toBeNull();
    expect(result!.api_key).toBe('sk-decrypted-key');
    expect(result!.base_url).toBe('https://api.openai.com/v1');
    expect(result!.model_name).toBe('gpt-4o');
    expect(result!.max_tokens).toBe(4096);
    expect(result!.temperature).toBe(0.7);
    expect(mockGetConfig).toHaveBeenCalledWith('user-1');
  });

  it('falls back to env defaults when no DB config exists', async () => {
    mockGetConfig.mockResolvedValueOnce(null);

    process.env.LLM_DEFAULT_API_KEY = 'sk-env-key';
    process.env.LLM_DEFAULT_BASE_URL = 'https://api.env.com/v1';
    process.env.LLM_DEFAULT_MODEL = 'gpt-4o-mini';

    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const result = await service.getConfig('user-1');

    expect(result).not.toBeNull();
    expect(result!.api_key).toBe('sk-env-key');
    expect(result!.base_url).toBe('https://api.env.com/v1');
    expect(result!.model_name).toBe('gpt-4o-mini');
    expect(result!.max_tokens).toBe(4096);
    expect(result!.temperature).toBe(0.7);
  });

  it('returns null when no DB config and no env defaults', async () => {
    mockGetConfig.mockResolvedValueOnce(null);

    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const result = await service.getConfig('user-1');
    expect(result).toBeNull();
  });

  it('returns null when env defaults are partial (missing model)', async () => {
    mockGetConfig.mockResolvedValueOnce(null);

    process.env.LLM_DEFAULT_API_KEY = 'sk-env-key';
    process.env.LLM_DEFAULT_BASE_URL = 'https://api.env.com/v1';
    // model not set

    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const result = await service.getConfig('user-1');
    expect(result).toBeNull();
  });

  it('createProvider returns an object', async () => {
    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const provider = service.createProvider({
      provider: 'openai-compatible',
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
      max_tokens: 4096,
      temperature: 0.7,
    });

    expect(provider).toBeDefined();
    // Provider should be a function (createOpenAI returns a function)
    expect(typeof provider).toBe('function');
  });

  it('createStreamResult returns an object with fullStream', async () => {
    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const result = service.createStreamResult(
      {
        provider: 'openai-compatible',
        base_url: 'https://api.openai.com/v1',
        api_key: 'sk-test',
        model_name: 'gpt-4o',
        max_tokens: 4096,
        temperature: 0.7,
      },
      {
        messages: [{ role: 'user', content: 'Hello' }],
      },
    );

    expect(result).toBeDefined();
    // streamText returns an object with fullStream (async iterable)
    expect(result).toHaveProperty('fullStream');
  });

  it('testConnection returns success result', async () => {
    const { LlmProviderService } = await import('../llm/provider');
    const service = new LlmProviderService();

    const result = await service.testConnection({
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
    });

    expect(result.success).toBe(true);
    expect(result.latency_ms).toBeGreaterThanOrEqual(0);
    expect(result.model).toBe('gpt-4o');
    expect(result.supports_tool_calling).toBe(true);
  });
});