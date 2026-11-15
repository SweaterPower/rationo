import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { LlmConfigService } from '../services/index.js';
import { LlmProviderService } from '../llm/provider.js';
import { encrypt } from '../utils/encryption.js';
import { llmConfigSchema, llmTestSchema } from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';

const router = new Hono<{ Variables: { userId: string } }>();

const configService = new LlmConfigService();
const providerService = new LlmProviderService();

// GET /api/llm/config
router.get('/config', async (c) => {
  const userId = c.get('userId') as string;
  const config = await configService.getConfig(userId);

  if (!config) {
    return c.json({ success: true, data: null });
  }

  // API key is encrypted at rest — never expose any part of it
  return c.json({
    success: true,
    data: {
      id: config.id,
      provider: config.provider,
      base_url: config.baseUrl,
      api_key_masked: '****',
      model_name: config.modelName,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
    },
  });
});

// GET /api/llm/status
// Reports whether an LLM is usable at all — either the user's stored config or
// the LLM_DEFAULT_* env fallback. Used by the web shell to decide whether to
// show the "configure your LLM" prompt.
router.get('/status', async (c) => {
  const userId = c.get('userId') as string;
  const userConfig = await configService.getConfig(userId);
  const resolved = await providerService.getConfig(userId);

  return c.json({
    success: true,
    data: {
      configured: Boolean(resolved),
      source: userConfig ? 'user' : resolved ? 'env' : null,
    },
  });
});

// PUT /api/llm/config
router.put('/config', zValidator('json', llmConfigSchema), async (c) => {
  const userId = c.get('userId') as string;
  const data = c.req.valid('json');

  const existing = await configService.getConfig(userId);

  let apiKeyEncrypted: string;
  let apiKeyNonce: string;
  let apiKeyTag: string;

  if (data.api_key && data.api_key.trim().length > 0) {
    // New key provided — encrypt it
    const encrypted = encrypt(data.api_key);
    apiKeyEncrypted = encrypted.encrypted;
    apiKeyNonce = encrypted.nonce;
    apiKeyTag = encrypted.tag;
  } else if (existing) {
    // Preserve the existing encrypted key
    apiKeyEncrypted = existing.apiKeyEncrypted;
    apiKeyNonce = existing.apiKeyNonce;
    apiKeyTag = existing.apiKeyTag;
  } else {
    throw new HTTPException(400, { message: 'API key is required when creating an LLM config' });
  }

  const config = await configService.upsertConfig(userId, {
    provider: data.provider,
    baseUrl: data.base_url,
    apiKeyEncrypted,
    apiKeyNonce,
    apiKeyTag,
    modelName: data.model_name,
    maxTokens: data.max_tokens,
    temperature: data.temperature,
  });

  return c.json({
    success: true,
    data: {
      id: config!.id,
      provider: config!.provider,
      base_url: config!.baseUrl,
      model_name: config!.modelName,
      max_tokens: config!.maxTokens,
      temperature: config!.temperature,
    },
  });
});

// DELETE /api/llm/config
router.delete('/config', async (c) => {
  const userId = c.get('userId') as string;
  await configService.deleteConfig(userId);
  return c.json({ success: true });
});

// POST /api/llm/test
router.post('/test', zValidator('json', llmTestSchema), async (c) => {
  const data = c.req.valid('json');
  const result = await providerService.testConnection(data);
  return c.json({ success: result.success, data: result });
});

export default router;
