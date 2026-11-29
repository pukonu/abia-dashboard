import { readFileSync } from "node:fs";
import { Pool, types, type PoolClient, type PoolConfig, type QueryResultRow } from "pg";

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

type Queryable = Pick<PoolClient, "query">;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export async function query<T extends QueryResultRow = Row>(
  text: string,
  params: unknown[] = [],
  db: Queryable = getPool()
): Promise<T[]> {
  const result = await db.query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow = Row>(
  text: string,
  params: unknown[] = [],
  db: Queryable = getPool()
): Promise<T | null> {
  const rows = await query<T>(text, params, db);
  return rows[0] ?? null;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Error message for UI flashes (keeps Postgres' own wording). */
export function dbErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** True when a query failed because a table/column from a newer migration is missing. */
export function isMissingRelationError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42P01" || code === "42703";
}

/* ------------------------------------------------------------------ */
/* Row helpers for the manage console's generic table forms            */
/* ------------------------------------------------------------------ */

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export function ident(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return `"${name}"`;
}

const jsonColumnCache = new Map<string, Promise<Set<string>>>();

/** json/jsonb columns of a table: their values are sent as JSON text, not Postgres arrays. */
function jsonColumns(table: string, db: Queryable): Promise<Set<string>> {
  let cached = jsonColumnCache.get(table);
  if (!cached) {
    cached = query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = current_schema() and table_name = $1 and data_type in ('json', 'jsonb')`,
      [table],
      db
    ).then((rows) => new Set(rows.map((r) => r.column_name)));
    cached.catch(() => jsonColumnCache.delete(table));
    jsonColumnCache.set(table, cached);
  }
  return cached;
}

async function encodeValues(table: string, row: Row, db: Queryable): Promise<[string[], unknown[]]> {
  const json = await jsonColumns(table, db);
  const columns = Object.keys(row).filter((key) => row[key] !== undefined);
  const values = columns.map((column) => {
    const value = row[column];
    return json.has(column) && value !== null ? JSON.stringify(value) : value;
  });
  return [columns, values];
}

function whereClause(where: Row, offset: number): [string, unknown[]] {
  const parts: string[] = [];
  const params: unknown[] = [];
  for (const [column, value] of Object.entries(where)) {
    if (value === null) {
      parts.push(`${ident(column)} is null`);
    } else {
      params.push(value);
      parts.push(`${ident(column)} = $${offset + params.length}`);
    }
  }
  if (!parts.length) throw new Error("Refusing to run an unfiltered update/delete.");
  return [parts.join(" and "), params];
}

export async function insertRow<T extends QueryResultRow = Row>(
  table: string,
  row: Row,
  db: Queryable = getPool()
): Promise<T> {
  const [columns, values] = await encodeValues(table, row, db);
  const placeholders = values.map((_, i) => `$${i + 1}`);
  const sql = columns.length
    ? `insert into ${ident(table)} (${columns.map(ident).join(", ")}) values (${placeholders.join(", ")}) returning *`
    : `insert into ${ident(table)} default values returning *`;
  const rows = await query<T>(sql, values, db);
  return rows[0];
}

/** Insert, or update the given columns when `conflictColumns` already match a row. */
export async function upsertRow<T extends QueryResultRow = Row>(
  table: string,
  row: Row,
  conflictColumns: string[],
  db: Queryable = getPool()
): Promise<T> {
  const [columns, values] = await encodeValues(table, row, db);
  const placeholders = values.map((_, i) => `$${i + 1}`);
  const updates = columns
    .filter((column) => !conflictColumns.includes(column))
    .map((column) => `${ident(column)} = excluded.${ident(column)}`);
  const onConflict = updates.length ? `do update set ${updates.join(", ")}` : "do nothing";
  const rows = await query<T>(
    `insert into ${ident(table)} (${columns.map(ident).join(", ")}) values (${placeholders.join(", ")})
     on conflict (${conflictColumns.map(ident).join(", ")}) ${onConflict} returning *`,
    values,
    db
  );
  return rows[0];
}

/** Updates matching rows; a null in `where` matches IS NULL. Returns the updated rows. */
export async function updateRows<T extends QueryResultRow = Row>(
  table: string,
  changes: Row,
  where: Row,
  db: Queryable = getPool()
): Promise<T[]> {
  const [columns, values] = await encodeValues(table, changes, db);
  if (!columns.length) return [];
  const sets = columns.map((column, i) => `${ident(column)} = $${i + 1}`);
  const [filter, filterParams] = whereClause(where, values.length);
  return query<T>(
    `update ${ident(table)} set ${sets.join(", ")} where ${filter} returning *`,
    [...values, ...filterParams],
    db
  );
}

export async function deleteRows(table: string, where: Row, db: Queryable = getPool()): Promise<number> {
  const [filter, params] = whereClause(where, 0);
  const result = await db.query(`delete from ${ident(table)} where ${filter}`, params);
  return result.rowCount ?? 0;
}
