import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export async function runMigration(url?: string) {
  const connectionUrl = url ?? process.env.DATABASE_URL;
  if (!connectionUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const sql = postgres(connectionUrl, { max: 1 });
  const db = drizzle(sql);

  try {
    await migrate(db, { migrationsFolder: resolve(__dirname, '../drizzle') });
  } finally {
    await sql.end();
  }
}
