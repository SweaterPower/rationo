import { describe, it, expect } from 'vitest';

describe('encryption', () => {
  it('encrypts and decrypts a string correctly', async () => {
    const { encrypt, decrypt } = await import('../utils/encryption');
    const plaintext = 'sk-my-secret-api-key-12345';
    const encrypted = encrypt(plaintext);

    expect(encrypted.encrypted).toBeDefined();
    expect(encrypted.nonce).toBeDefined();
    expect(encrypted.tag).toBeDefined();
    expect(typeof encrypted.encrypted).toBe('string');
    expect(typeof encrypted.nonce).toBe('string');
    expect(typeof encrypted.tag).toBe('string');
    expect(encrypted.encrypted).not.toBe(plaintext);

    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it('produces different ciphertexts for the same input (random IV)', async () => {
    const { encrypt } = await import('../utils/encryption');
    const plaintext = 'same-key-every-time';
    const a = encrypt(plaintext);
    const b = encrypt(plaintext);
    expect(a.encrypted).not.toBe(b.encrypted);
    expect(a.nonce).not.toBe(b.nonce);
  });

  it('throws if ENCRYPTION_KEY is missing or wrong length', async () => {
    const key = process.env.ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    const { encrypt } = await import('../utils/encryption');
    expect(() => encrypt('test')).toThrow('ENCRYPTION_KEY');
    process.env.ENCRYPTION_KEY = key;
  });

  it('handles special characters in plaintext', async () => {
    const { encrypt, decrypt } = await import('../utils/encryption');
    const special = 'sk-!@#$%^&*()_+-=[]{}|;:,.<>?/`~🚀\n\t';
    const encrypted = encrypt(special);
    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(special);
  });

  it('returns EncryptedData with correct structure', async () => {
    const { encrypt } = await import('../utils/encryption');
    const result = encrypt('test-value');
    expect(result).toHaveProperty('encrypted');
    expect(result).toHaveProperty('nonce');
    expect(result).toHaveProperty('tag');
    expect(result.encrypted.length).toBeGreaterThan(0);
    expect(result.nonce.length).toBeGreaterThan(0);
    expect(result.tag.length).toBeGreaterThan(0);
  });
});
