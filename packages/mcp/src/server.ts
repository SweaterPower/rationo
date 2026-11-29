import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { RationoApiClient, RationoApiError } from './api-client.js';
import { loadConfig } from './config.js';
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_VERSION } from './server-info.js';
import { registerReadTools, type ReadClient } from './tools.js';

export interface CreateServerOptions {
  /** Overrides for tests; production code never passes these. */
  name?: string;
  version?: string;
  /**
   * Pre-built API client. Tests inject a stub; the stdio entrypoint omits it and
   * the client is built from environment configuration on first tool call
   * (secrets never come from tool arguments — `docs/llm-agent-contract.md` §2).
   */
  client?: ReadClient;
}

/**
 * Client that resolves its configuration on first use.
 *
 * The handshake must not depend on credentials: MCP clients register the server
 * before the user has logged in, and R-3.1's acceptance ("answers `initialize`
 * over stdio") still has to hold. A missing config therefore fails the tool
 * call, not the process.
 */
class DeferredClient implements ReadClient {
  private real?: RationoApiClient;

  async get<T>(path: string): Promise<T> {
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
    return this.real.get<T>(path);
  }
}

/**
 * Builds the MCP server. Side-effect free so tests can attach an in-memory
 * transport instead of stdio.
 *
 * Tool surface so far: the read tools from R-3.3. Write tools land in R-3.4 and
 * destructive ones in R-3.6, so `tools/list` only advertises what exists.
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

  registerReadTools(server, options.client ?? new DeferredClient());

  return server;
}
