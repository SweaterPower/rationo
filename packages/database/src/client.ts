import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

let connection: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getDb(url?: string) {
  if (connection) return connection;

  const connectionUrl = url ?? process.env.DATABASE_URL;
  if (!connectionUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const sql = postgres(connectionUrl, { max: 10, prepare: false });
  connection = drizzle(sql, { schema });
  return connection;
}

export function closeDb() {
  connection = null;
}