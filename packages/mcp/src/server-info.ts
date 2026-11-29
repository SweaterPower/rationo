/**
 * @rationo/mcp — thin MCP adapter over the Rationo REST API.
 *
 * Scope note: R-3.1 established the package and the stdio transport, R-3.3 adds
 * the read tools. Write tools arrive in R-3.4+.
 */
export const PACKAGE_NAME = '@rationo/mcp';
export const SERVER_NAME = 'rationo-mcp';
export const SERVER_VERSION = '0.1.0';

/**
 * Human-readable instructions advertised during `initialize`.
 * Kept free of secrets and of REST paths the agent does not need.
 */
export const SERVER_INSTRUCTIONS =
  'Rationo MCP server. Read meal plans, recipes and shopping lists for the ' +
  'authenticated Rationo user. Read tools are available now (list_recipes, get_recipe, ' +
  'list_meal_plans, get_meal_plan, list_shopping_list); write tools arrive in a later revision. ' +
  'Never ask the user for API tokens: credentials are configured on the server side.';
