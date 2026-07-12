import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { LlmConfigService } from '../services/index.js';
import { LlmProviderService } from '../llm/provider.js';
import { encrypt } from '../utils/encryption.js';
import { llmConfigSchema, llmTestSchema } from '../types/validation.js';

const router = new Hono();

const configService = new LlmConfigService();
const providerService = new LlmProviderService();

// GET /api/llm/config
router.get('/config', async (c) => {
  const userId = c.get('userId') as string;
  const config = await configService.getConfig(userId);

  if (!config) {
    return c.json({ success: true, data: null });
  }

  // Mask the API key — show only last 4 characters
  const maskedKey = config.apiKeyEncrypted.length > 4
    ? `****${config.apiKeyEncrypted.slice(-4)}`
    : '****';

  return c.json({
    success: true,
    data: {
      id: config.id,
      provider: config.provider,
      base_url: config.baseUrl,
      api_key_masked: maskedKey,
      model_name: config.modelName,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
    },
  });
});

// PUT /api/llm/config
router.put('/config', zValidator('json', llmConfigSchema), async (c) => {
  const userId = c.get('userId') as string;
  const data = c.req.valid('json');

  const encrypted = encrypt(data.api_key);

  const config = await configService.upsertConfig(userId, {
    provider: data.provider,
    baseUrl: data.base_url,
    apiKeyEncrypted: encrypted.encrypted,
    apiKeyNonce: encrypted.nonce,
    apiKeyTag: encrypted.tag,
    modelName: data.model_name,
    maxTokens: data.max_tokens,
    temperature: data.temperature,
  });

  return c.json({
    success: true,
    data: {
      id: config.id,
      provider: config.provider,
      base_url: config.baseUrl,
      model_name: config.modelName,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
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