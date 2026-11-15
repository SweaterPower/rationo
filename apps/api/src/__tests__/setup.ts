/**
 * Test setup for API package.
 * Sets environment variables required by modules under test.
 */
process.env.ENCRYPTION_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
