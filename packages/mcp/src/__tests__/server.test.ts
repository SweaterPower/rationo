import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../server.js';
import { SERVER_NAME, SERVER_VERSION } from '../server-info.js';

const openConnections: Array<{ close: () => Promise<void> }> = [];

async function connectClient(): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer();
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

  it('advertises no tool capability until the catalog is registered', async () => {
    const client = await connectClient();

    const capabilities = client.getServerCapabilities();
    // The SDK only announces `tools` once the first tool is registered, so an
    // empty server must not claim the capability. R-3.3 flips this assertion
    // when the read tools land.
    expect(capabilities?.tools).toBeUndefined();
    expect(capabilities?.resources).toBeUndefined();
    expect(capabilities?.prompts).toBeUndefined();
  });

  it('rejects tools/list instead of returning a misleading empty catalog', async () => {
    const client = await connectClient();

    await expect(client.listTools()).rejects.toThrow(/Method not found/);
  });
});
