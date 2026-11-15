import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { UserProfileService } from '../services/index.js';
import { updateProfileSchema } from '../types/validation.js';

const router = new Hono<{ Variables: { userId: string } }>();

const profileService = new UserProfileService();

// GET /api/profile
router.get('/', async (c) => {
  const userId = c.get('userId') as string;
  const profile = await profileService.getProfile(userId);
  return c.json({ success: true, data: profile ?? null });
});

// PATCH /api/profile
router.patch('/', zValidator('json', updateProfileSchema), async (c) => {
  const userId = c.get('userId') as string;
  const data = c.req.valid('json');
  const profile = await profileService.updateProfile(userId, data as any);
  return c.json({ success: true, data: profile });
});

export default router;
