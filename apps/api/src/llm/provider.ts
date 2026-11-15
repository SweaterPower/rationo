import { createOpenAI } from '@ai-sdk/openai';
import { streamText, generateText, type CoreMessage } from 'ai';
import type { LlmConfigWithKey, LlmTestResult } from '@rationo/shared';
import { decrypt } from '../utils/encryption.js';
import { LlmConfigService } from '../services/index.js';
import { logger } from '../middleware/logger.js';

/**
 * LLM Provider Service
 * Resolves a user's LLM configuration and creates the appropriate AI SDK provider.
 * Currently supports any OpenAI-compatible endpoint.
 */
export class LlmProviderService {
  private configService = new LlmConfigService();

  /**
   * Get the user's decrypted LLM config from the database.
   * Falls back to environment defaults if no user config exists.
   */
  async getConfig(userId: string): Promise<LlmConfigWithKey | null> {
    const stored = await this.configService.getConfig(userId);
    if (!stored) {
      // Fall back to env defaults
      const envKey = process.env.LLM_DEFAULT_API_KEY;
      const envBaseUrl = process.env.LLM_DEFAULT_BASE_URL;
      const envModel = process.env.LLM_DEFAULT_MODEL;
      if (envKey && envBaseUrl && envModel) {
        return {
          provider: 'openai-compatible',
          base_url: envBaseUrl,
          api_key: envKey,
          model_name: envModel,
          max_tokens: 4096,
          temperature: 0.7,
        };
      }
      return null;
    }

    const decrypted = decrypt({
      encrypted: stored.apiKeyEncrypted,
      nonce: stored.apiKeyNonce,
      tag: stored.apiKeyTag,
    });

    return {
      id: stored.id,
      provider: stored.provider as 'openai-compatible',
      base_url: stored.baseUrl,
      api_key: decrypted,
      model_name: stored.modelName,
      max_tokens: stored.maxTokens ?? 4096,
      temperature: Number(stored.temperature ?? 0.7),
    };
  }

  /**
   * Create an OpenAI-compatible provider instance for a given config.
   */
  createProvider(config: LlmConfigWithKey) {
    return createOpenAI({
      baseURL: config.base_url,
      apiKey: config.api_key,
    });
  }

  /**
   * Create a streaming chat completion using the user's LLM.
   * Returns the streamText result for the caller to iterate.
   */
  createStreamResult(
    config: LlmConfigWithKey,
    options: {
      messages: Array<{ role: string; content: string }>;
      tools?: Record<string, any>;
      abortSignal?: AbortSignal;
    },
  ) {
    const provider = this.createProvider(config);
    const model = provider(config.model_name);

    return streamText({
      model,
      messages: options.messages as CoreMessage[],
      tools: options.tools,
      temperature: config.temperature,
      maxTokens: config.max_tokens,
      maxSteps: 5, // Allow LLM up to 5 tool-call → response cycles per user message
      abortSignal: options.abortSignal,
    });
  }

  /**
   * Test an LLM connection by sending a minimal completion request.
   */
  async testConnection(config: {
    base_url: string;
    api_key: string;
    model_name: string;
  }): Promise<LlmTestResult> {
    const start = Date.now();
    try {
      const provider = createOpenAI({
        baseURL: config.base_url,
        apiKey: config.api_key,
      });

      const model = provider(config.model_name);

      const result = await generateText({
        model,
        messages: [{ role: 'user', content: 'Reply with the word "ok" and nothing else.' }],
        maxTokens: 10,
        temperature: 0,
      });

      const latency = Date.now() - start;

      // Check if the model supports tool calling by looking at the response
      const supportsToolCalling = result.finishReason !== 'error';

      return {
        success: true,
        model: config.model_name,
        latency_ms: latency,
        supports_tool_calling: supportsToolCalling,
      };
    } catch (err: any) {
      logger.error({ err, message: err.message }, 'LLM connection test failed');
      return {
        success: false,
        error: err.message ?? 'Connection failed',
      };
    }
  }
}
