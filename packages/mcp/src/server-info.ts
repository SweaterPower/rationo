/**
 * @rationo/mcp — thin MCP adapter over the Rationo REST API.
 *
 * Scope note (task R-3.1): this module only establishes the package, the stdio
 * transport, and a server that answers `initialize`. Tools arrive in R-3.3+.
 */
export const PACKAGE_NAME = '@rationo/mcp';
export const SERVER_NAME = 'rationo-mcp';
export const SERVER_VERSION = '0.1.0';

/**
 * Human-readable instructions advertised during `initialize`.
 * Kept free of secrets and of any REST detail that has not landed yet.
 */
export const SERVER_INSTRUCTIONS =
  'Rationo MCP server. Read and write meal plans, recipes and shopping lists for the ' +
  'authenticated Rationo user. Tools are registered in later revisions; today only the ' +
  'protocol handshake is available.';
