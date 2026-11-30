/**
 * @rationo/mcp — thin MCP adapter over the Rationo REST API.
 *
 * Scope note: R-3.1 established the package and the stdio transport, R-3.3
 * added the read tools, R-3.4/R-3.5 the write tools, R-3.6 the destructive
 * tools behind the confirmation gate.
 */
export const PACKAGE_NAME = '@rationo/mcp';
export const SERVER_NAME = 'rationo-mcp';
export const SERVER_VERSION = '0.1.0';

/**
 * Human-readable instructions advertised during `initialize`.
 * Kept free of secrets and of REST paths the agent does not need.
 */
export const SERVER_INSTRUCTIONS =
  'Rationo MCP server. Read and manage meal plans, recipes and shopping lists for the ' +
  'authenticated Rationo user. Destructive tools (delete_recipe, delete_meal_plan, ' +
  'remove_meal_plan_item, regenerate_shopping_list) are gated: called without `previewId` ' +
  'they execute nothing and return a preview of what would be affected; only after the ' +
  'human explicitly confirms ("yes" / "подтверждаю") may you call them again with the ' +
  'single-use previewId. Never ask the user for API tokens: credentials are configured ' +
  'on the server side.';
