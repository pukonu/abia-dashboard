#!/usr/bin/env node
/**
 * Create a Manage account, or reset its password, and make it a Super Admin.
 *
 *   node scripts/set-admin-login.mjs you@example.com          # asks for the password
 *   node scripts/set-admin-login.mjs you@example.com --check  # only reports; changes nothing
 *
 * The password is typed at a hidden prompt, so it never appears in shell
 * history or in a file; only its bcrypt hash is stored (table app_users).
 * Setting a password signs the account out everywhere.
 *
 * Reads RDS_DATABASE_URL (and optionally RDS_CA_FILE) from the environment or
 * from webapp/.env. This acts on whichever database that points at, normally
 * the live one. Needs migration 24_app_auth to have been applied.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));

function loadEnv() {
  const env = { ...process.env };
  try {
    for (const line of readFileSync(join(here, "..", ".env"), "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match || env[match[1]] !== undefined) continue;
      env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    // no .env — rely on the environment
  }
  return env;
}

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

/** Reads one line without echoing it. */
function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) fail("Run this in a terminal so the password can be typed at a hidden prompt.");
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const email = (args.find((arg) => !arg.startsWith("--")) ?? "").trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  fail("Give the account's email: node scripts/set-admin-login.mjs you@example.com");
}

const env = loadEnv();
const databaseUrl = env.RDS_DATABASE_URL;
if (!databaseUrl) fail("RDS_DATABASE_URL must be set (webapp/.env).");

// Same TLS handling as src/lib/db.ts: sslmode is taken out of the URL and applied here.
let parsed;
try {
  parsed = new URL(databaseUrl);
} catch {
  fail("RDS_DATABASE_URL is not a valid connection URL.");
}
const sslmode = (parsed.searchParams.get("sslmode") ?? env.PGSSLMODE ?? "").toLowerCase();
parsed.searchParams.delete("sslmode");
const ssl =
  !sslmode || ["disable", "allow", "prefer"].includes(sslmode)
    ? undefined
    : env.RDS_CA_FILE
      ? { ca: readFileSync(env.RDS_CA_FILE, "utf8"), rejectUnauthorized: true }
      : { rejectUnauthorized: false };

const client = new pg.Client({ connectionString: parsed.toString(), ssl, connectionTimeoutMillis: 15000 });
try {
  await client.connect();
} catch (error) {
  fail(`Could not connect to the database: ${error.message}`);
}

async function finish(code) {
  await client.end().catch(() => {});
  process.exit(code);
}

let existing = null;
let role = null;
try {
  const found = await client.query(
    "select id, password_hash is not null as has_password from app_users where lower(email) = $1",
    [email]
  );
  existing = found.rows[0] ?? null;
  if (existing) {
    const roles = await client.query("select role from manage_user_roles where user_id = $1", [existing.id]);
    role = roles.rows[0]?.role ?? null;
  }
} catch (error) {
  await client.end().catch(() => {});
  fail(
    error.code === "42P01"
      ? "The app_users table does not exist yet. Apply the database migrations first (yarn db:deploy)."
      : `Could not read accounts: ${error.message}`
  );
}

console.log(`\nDatabase: ${parsed.hostname}${parsed.pathname}`);
console.log(`Account:  ${email} — ${existing ? "exists" : "does not exist yet"}`);
if (existing) {
  console.log(`Role:     ${role ?? "none (treated as Guest)"}`);
  console.log(`Password: ${existing.has_password ? "set" : "none (Microsoft sign-in only)"}`);
}

if (checkOnly) {
  console.log("\nCheck only — nothing was changed.\n");
  await finish(0);
}

const password = await askHidden(`\nNew password for ${email}: `);
if (password.length < 8) {
  await client.end().catch(() => {});
  fail("Use at least 8 characters. Nothing was changed.");
}
if (Buffer.byteLength(password, "utf8") > 72) {
  await client.end().catch(() => {});
  fail("Use at most 72 characters. Nothing was changed.");
}
const again = await askHidden("Type it again: ");
if (again !== password) {
  await client.end().catch(() => {});
  fail("The two entries did not match. Nothing was changed.");
}

const hash = await bcrypt.hash(password, 10);
try {
  // All or nothing: the password, the Super Admin role and the sign-out.
  await client.query("begin");
  let userId = existing?.id;
  if (existing) {
    await client.query("update app_users set password_hash = $2, updated_at = now() where id = $1", [userId, hash]);
    await client.query("delete from app_sessions where user_id = $1", [userId]);
  } else {
    const created = await client.query("insert into app_users (email, password_hash) values ($1, $2) returning id", [
      email,
      hash,
    ]);
    userId = created.rows[0].id;
  }
  await client.query(
    `insert into manage_user_roles (user_id, role, updated_at) values ($1, 'super_admin', now())
     on conflict (user_id) do update set role = excluded.role, updated_at = excluded.updated_at`,
    [userId]
  );
  await client.query("commit");
} catch (error) {
  await client.query("rollback").catch(() => {});
  await client.end().catch(() => {});
  fail(`Nothing was changed: ${error.message}`);
}

console.log(`\n✓ ${existing ? "Password reset" : "Account created"} for ${email}, with the Super Admin role.`);
console.log("  Sign in at /login with that email and the password you just typed.\n");
await finish(0);
