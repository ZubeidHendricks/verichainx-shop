import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

type Db = PostgresJsDatabase<typeof schema>;

// One client per process. Next dev reloads modules, so it lives on globalThis.
const g = globalThis as unknown as { __vcxDb?: { url: string; db: Db; sql: postgres.Sql } };

export function db(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!g.__vcxDb || g.__vcxDb.url !== url) {
    // prepare: false keeps it compatible with Neon's pooled (pgbouncer) endpoint.
    const sql = postgres(url, { prepare: false, max: 5, onnotice: () => {} });
    g.__vcxDb = { url, sql, db: drizzle(sql, { schema }) };
  }
  return g.__vcxDb.db;
}

export async function closeDb() {
  await g.__vcxDb?.sql.end();
  g.__vcxDb = undefined;
}

export { schema };
