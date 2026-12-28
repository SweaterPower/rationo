import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

let connection: ReturnType<typeof drizzle<typeof schema>> | null = null;
let sqlClient: ReturnType<typeof postgres> | null = null;

export function getDb(url?: string) {
  if (connection) return connection;

  const connectionUrl = url ?? process.env.DATABASE_URL;
  if (!connectionUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  sqlClient = postgres(connectionUrl, { max: 10, prepare: false });
  connection = drizzle(sqlClient, { schema });
  return connection;
}

export async function closeDb(): Promise<void> {
  const current = sqlClient;
  sqlClient = null;
  connection = null;
  if (current) {
    await current.end().catch(() => {
      // Closing a pool that already errored must not throw during shutdown.
    });
  }
}
