import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { WriteClient } from '../tools.js';
import { createServer } from '../server.js';
import { SERVER_NAME, SERVER_VERSION } from '../server-info.js';

const openConnections: Array<{ close: () => Promise<void> }> = [];

/**
 * The read tools never fire during the handshake, so a client that would throw
 * on any request is enough here. Behaviour per tool is covered in
 * `read-tools.test.ts`.
 */
const unusedClient = {
  get: () => Promise.reject(new Error('no network in handshake test')),
  post: () => Promise.reject(new Error('no network in handshake test')),
  patch: () => Promise.reject(new Error('no network in handshake test')),
  delete: () => Promise.reject(new Error('no network in handshake test')),
} as unknown as WriteClient;

async function connectClient(): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer({ client: unusedClient });
  await server.connect(serverTransport);

  const client = new Client({ name: 'rationo-mcp-test', version: '0.0.0' });
  await client.connect(clientTransport);

  openConnections.push(client, server);
  return client;
}

afterEach(async () => {
  while (openConnections.length > 0) {
    const connection = openConnections.pop();
    await connection?.close();
  }
});

describe('createServer', () => {
  it('completes the initialize handshake', async () => {
    const client = await connectClient();

    const version = client.getServerVersion();
    expect(version?.name).toBe(SERVER_NAME);
    expect(version?.version).toBe(SERVER_VERSION);
  });

  it('announces the tools capability now that the read catalog is registered', async () => {
    const client = await connectClient();

    const capabilities = client.getServerCapabilities();
    expect(capabilities?.tools).toBeDefined();
    // Resources and prompts stay undeclared until something implements them.
    expect(capabilities?.resources).toBeUndefined();
    expect(capabilities?.prompts).toBeUndefined();
  });

  it('starts without credentials and fails only the tool call', async () => {
    const saved = {
      user: process.env.RATIONO_USER_ID,
      token: process.env.RATIONO_AGENT_TOKEN,
    };
    delete process.env.RATIONO_USER_ID;
    delete process.env.RATIONO_AGENT_TOKEN;

    try {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      // No injected client: the default one reads the environment lazily.
      const server = createServer();
      await server.connect(serverTransport);
      const client = new Client({ name: 'rationo-mcp-test', version: '0.0.0' });
      await client.connect(clientTransport);
      openConnections.push(client, server);

      expect(client.getServerCapabilities()?.tools).toBeDefined();

      const result = await client.callTool({ name: 'list_recipes', arguments: {} });
      expect(result.isError).toBe(true);
      const payload = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
      expect(payload.error.code).toBe('unauthorized');
      expect(payload.error.message).toMatch(/RATIONO_USER_ID|RATIONO_AGENT_TOKEN/);
    } finally {
      if (saved.user !== undefined) process.env.RATIONO_USER_ID = saved.user;
      if (saved.token !== undefined) process.env.RATIONO_AGENT_TOKEN = saved.token;
    }
  });
});
