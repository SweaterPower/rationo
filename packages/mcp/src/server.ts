import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_VERSION } from './server-info.js';

export interface CreateServerOptions {
  /** Overrides for tests; production code never passes these. */
  name?: string;
  version?: string;
}

/**
 * Builds the MCP server. Deliberately side-effect free so tests can attach an
 * in-memory transport instead of stdio.
 *
 * No tools are registered yet: the tool catalog lands in R-3.3 (read) and
 * R-3.4 (write). Registering an empty surface now keeps `initialize` and
 * `tools/list` honest instead of advertising tools that do not exist.
 */
export function createServer(options: CreateServerOptions = {}): McpServer {
  return new McpServer(
    {
      name: options.name ?? SERVER_NAME,
      version: options.version ?? SERVER_VERSION,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    },
  );
}
