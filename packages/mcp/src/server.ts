import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { RationoApiClient, RationoApiError } from './api-client.js';
import { loadConfig } from './config.js';
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_VERSION } from './server-info.js';
import {
  registerDestructiveTools,
  registerReadTools,
  registerWriteTools,
  type WriteClient,
} from './tools.js';
import { registerDiscoveryTools } from './discovery-tools.js';
import type { MutationOptions } from './tools.js';

export interface CreateServerOptions {
  /** Overrides for tests; production code never passes these. */
  name?: string;
  version?: string;
  /**
   * Pre-built API client. Tests inject a stub; the stdio entrypoint omits it and
   * the client is built from environment configuration on first tool call
   * (secrets never come from tool arguments — `docs/llm-agent-contract.md` §2).
   */
  client?: WriteClient;
}

/**
 * Client that resolves its configuration on first use.
 *
 * The handshake must not depend on credentials: MCP clients register the server
 * before the user has logged in, and R-3.1's acceptance ("answers `initialize`
 * over stdio") still has to hold. A missing config therefore fails the tool
 * call, not the process.
 */
class DeferredClient implements WriteClient {
  private real?: RationoApiClient;

  private async resolve(): Promise<RationoApiClient> {
    if (!this.real) {
      try {
        this.real = new RationoApiClient(loadConfig());
      } catch (error) {
        throw new RationoApiError(
          'unauthorized',
          error instanceof Error ? error.message : 'Rationo MCP is not configured.',
          0,
        );
      }
    }
    return this.real;
  }

  async get<T>(path: string): Promise<T> {
    return (await this.resolve()).get<T>(path);
  }

  async post<T>(path: string, body?: unknown, options?: MutationOptions): Promise<T> {
    return (await this.resolve()).post<T>(path, body, options);
  }

  async patch<T>(
    path: string,
    body?: unknown,
    version?: number,
    options?: MutationOptions,
  ): Promise<T> {
    return (await this.resolve()).patch<T>(path, body, version, options);
  }

  async delete<T>(path: string, options?: MutationOptions): Promise<T> {
    return (await this.resolve()).delete<T>(path, options);
  }
}

/**
 * Builds the MCP server. Side-effect free so tests can attach an in-memory
 * transport instead of stdio.
 *
 * Tool surface so far: read tools (R-3.3), the non-destructive writes (R-3.4)
 * and the destructive delete/regenerate tools behind the confirmation gate
 * (R-3.6), so `tools/list` only advertises what exists.
 */
export function createServer(options: CreateServerOptions = {}): McpServer {
  const server = new McpServer(
    {
      name: options.name ?? SERVER_NAME,
      version: options.version ?? SERVER_VERSION,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  const client = options.client ?? new DeferredClient();
  registerReadTools(server, client);
  registerWriteTools(server, client);
  registerDestructiveTools(server, client);
  registerDiscoveryTools(server, client);

  return server;
}
