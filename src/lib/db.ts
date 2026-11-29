import { readFileSync } from "node:fs";
import { Pool, types, type PoolConfig, type QueryResultRow } from "pg";

/**
 * Server-side Postgres access (the dashboard's database on RDS). Never import
 * this from client components.
 *
 * Connection, first match wins:
 *   RDS_DATABASE_URL   postgres://user:password@host:5432/database?sslmode=require
 *   PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE (+ PGSSLMODE)
 *
 * TLS: with sslmode `require` (the RDS default) the connection is encrypted.
 * Set RDS_CA_FILE to the RDS certificate bundle to also verify the server's
 * certificate; the Ansible deploy does this on the server.
 */

// Return the JSON shapes the app has always worked with (what PostgREST gave):
// numbers for numeric/bigint, "YYYY-MM-DD" for dates, ISO strings for timestamps.
const NUMERIC_ARRAY = 1231;
const parseTimestamptz = types.getTypeParser(types.builtins.TIMESTAMPTZ);
const parseTimestamp = types.getTypeParser(types.builtins.TIMESTAMP);
const parseNumericArray = types.getTypeParser(NUMERIC_ARRAY as never) as (value: string) => unknown[] | null;
types.setTypeParser(types.builtins.NUMERIC, (value) => parseFloat(value));
types.setTypeParser(types.builtins.INT8, (value) => Number(value));
types.setTypeParser(types.builtins.DATE, (value) => value);
types.setTypeParser(types.builtins.TIMESTAMPTZ, (value) => toIso(parseTimestamptz(value)));
types.setTypeParser(types.builtins.TIMESTAMP, (value) => toIso(parseTimestamp(value)));
types.setTypeParser(NUMERIC_ARRAY as never, (value: string) =>
  parseNumericArray(value)?.map((item) => (item == null ? null : Number(item)))
);

function toIso(value: unknown): unknown {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : value;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.RDS_DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE));
}

/** `ssl` option for the pool, from the sslmode in force and RDS_CA_FILE. */
function sslOption(sslmode: string | null): PoolConfig["ssl"] {
  const mode = (sslmode || "").toLowerCase();
  if (!mode || mode === "disable" || mode === "allow" || mode === "prefer") return undefined;
  const caFile = process.env.RDS_CA_FILE;
  if (caFile) return { ca: readFileSync(caFile, "utf8"), rejectUnauthorized: true };
  // Encrypted but unverified, the same guarantee libpq's `require` gives.
  return { rejectUnauthorized: false };
}

function poolConfig(): PoolConfig {
  const base: PoolConfig = {
    max: Number(process.env.PGPOOL_MAX || 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "abia-dashboard",
  };
  const url = process.env.RDS_DATABASE_URL;
  if (!url) return { ...base, ssl: sslOption(process.env.PGSSLMODE ?? null) };

  // Take sslmode out of the URL and apply it ourselves: left in, `pg` would
  // insist on verifying against Node's CA store, which lacks the RDS CA.
  const parsed = new URL(url);
  const sslmode = parsed.searchParams.get("sslmode") ?? process.env.PGSSLMODE ?? null;
  parsed.searchParams.delete("sslmode");
  return { ...base, connectionString: parsed.toString(), ssl: sslOption(sslmode) };
}

const globalForDb = globalThis as unknown as { abiaPool?: Pool };

/** One pool per process (kept on globalThis so dev hot reloads reuse it). */
export function getPool(): Pool {
  if (!isDatabaseConfigured()) {
    throw new Error("The database is not configured: set RDS_DATABASE_URL (or PGHOST, PGUSER, PGPASSWORD, PGDATABASE).");
  }
  if (!globalForDb.abiaPool) {
    globalForDb.abiaPool = new Pool(poolConfig());
    globalForDb.abiaPool.on("error", (err) => console.error("Postgres pool error:", err.message));
  }
  return globalForDb.abiaPool;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export async function query<T extends QueryResultRow = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await getPool().query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow = Row>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** True when a query failed because a table or column from a newer migration is missing. */
export function isMissingRelationError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42P01" || code === "42703";
}
