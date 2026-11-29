#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';
import { SERVER_NAME, SERVER_VERSION } from './server-info.js';

/**
 * stdio entry point.
 *
 * Contract with MCP clients: stdout carries JSON-RPC frames and nothing else.
 * All diagnostics go to stderr. A stray `console.log` here corrupts the stream
 * and the client reports a parse error instead of a handshake.
 */
async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();

  const shutdown = (reason: string) => {
    process.stderr.write(`${SERVER_NAME}: shutting down (${reason})\n`);
    void server.close().finally(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // The parent closing stdin is the normal end of a stdio session.
  process.stdin.on('end', () => shutdown('stdin closed'));

  process.on('uncaughtException', (error) => {
    process.stderr.write(
      `${SERVER_NAME}: uncaught exception: ${error instanceof Error ? error.stack : String(error)}\n`,
    );
    process.exit(1);
  });

  await server.connect(transport);
  process.stderr.write(`${SERVER_NAME} ${SERVER_VERSION} ready on stdio\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${SERVER_NAME}: failed to start: ${error instanceof Error ? error.stack : String(error)}\n`,
  );
  process.exit(1);
});
