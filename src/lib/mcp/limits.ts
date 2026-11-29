import { createHash } from "node:crypto";
import { isDatabaseConfigured, isMissingRelationError, query } from "../db";

/**
 * Daily caps on MCP tool calls (migration 23, table mcp_usage_daily).
 *
 * The connector is public and has no sign-in, so the server cannot tell one
 * Claude or ChatGPT user from another: those products call from their own
 * servers and send no user identity. What it can do is cap tool calls per day:
 *
 *   - for everyone together                      (MCP_DAILY_CALL_LIMIT, 5000)
 *   - per product: Claude, ChatGPT, everything else, so one cannot use the
 *     whole day's allowance                       (MCP_DAILY_CLIENT_SHARE, 0.6)
 *   - per address, for callers that reach the endpoint directly — scripts,
 *     Claude Code, API users                      (MCP_DAILY_CALL_LIMIT_PER_IP, 250)
 *
 * These are tool calls, not questions: one question usually takes three to
 * six calls, so 5000 calls is roughly 1000 questions and 250 roughly 50.
 * Only `tools/call` is counted; connecting and listing tools are free.
 *
 * Per-person limits inside Claude or ChatGPT need sign-in (OAuth); see
 * docs/mcp.md.
 */

export type ClientProduct = "claude" | "chatgpt" | "other";

export interface UsageLimits {
  total: number;
  perClient: number;
  perIp: number;
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  const value = raw == null || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function usageLimits(): UsageLimits {
  const total = Math.floor(envNumber("MCP_DAILY_CALL_LIMIT", 5000, 1, 10_000_000));
  const share = envNumber("MCP_DAILY_CLIENT_SHARE", 0.6, 0.05, 1);
  return {
    total,
    perClient: Math.max(1, Math.floor(total * share)),
    perIp: Math.floor(envNumber("MCP_DAILY_CALL_LIMIT_PER_IP", 250, 1, 10_000_000)),
  };
}

/* ------------------------------------------------------------------ */
/* Who is calling                                                      */
/* ------------------------------------------------------------------ */

/**
 * The caller's address as the reverse proxy saw it. nginx sets X-Real-IP and
 * appends the address to X-Forwarded-For, so the LAST entry is the one a
 * client cannot forge; earlier entries are whatever the client sent.
 */
export function clientIp(headers: Headers): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").at(-1)?.trim();
  return last || null;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

/** IPv4 only; an IPv4-mapped IPv6 address (::ffff:1.2.3.4) is unwrapped first. */
export function ipInCidr(ip: string, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split("/");
  const bits = bitsRaw == null ? 32 : Number(bitsRaw);
  const a = ipv4ToInt(ip.replace(/^::ffff:/i, ""));
  const b = ipv4ToInt(range);
  if (a == null || b == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  if (bits === 0) return true;
  const size = 2 ** (32 - bits);
  return Math.floor(a / size) === Math.floor(b / size);
}

/** Anthropic's published outbound range for connectors (claude.com/docs/connectors, checked 29 Nov 2026). */
const ANTHROPIC_CIDRS = ["160.79.104.0/21"];

/**
 * OpenAI publishes the addresses ChatGPT's connectors call from. The list has
 * several hundred entries and changes weekly, so it is fetched (at most once
 * a day per server instance) rather than copied here. Until it has loaded, or
 * if it cannot be fetched, ChatGPT is recognised by its User-Agent instead.
 */
const OPENAI_RANGES_URL = "https://openai.com/chatgpt-connectors.json";
const RANGES_TTL_MS = 24 * 60 * 60_000;
const RANGES_RETRY_MS = 10 * 60_000;

let openaiRanges: { cidrs: string[]; nextFetch: number; loading: boolean } = {
  cidrs: [],
  nextFetch: 0,
  loading: false,
};

function refreshOpenaiRanges(): void {
  if (openaiRanges.loading || Date.now() < openaiRanges.nextFetch) return;
  openaiRanges.loading = true;
  fetch(OPENAI_RANGES_URL, { signal: AbortSignal.timeout(8000) })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then((body: { prefixes?: Array<{ ipv4Prefix?: string }> }) => {
      const cidrs = (body.prefixes ?? [])
        .map((p) => p.ipv4Prefix)
        .filter((p): p is string => typeof p === "string" && p.length <= 18)
        .slice(0, 5000);
      if (!cidrs.length) throw new Error("no prefixes");
      openaiRanges = { cidrs, nextFetch: Date.now() + RANGES_TTL_MS, loading: false };
    })
    .catch((err) => {
      console.error("MCP limits: could not load OpenAI's address list:", err instanceof Error ? err.message : err);
      openaiRanges = { cidrs: openaiRanges.cidrs, nextFetch: Date.now() + RANGES_RETRY_MS, loading: false };
    });
}

/** Extra platform ranges, e.g. `MCP_PLATFORM_CIDRS="chatgpt=1.2.3.0/24,claude=5.6.7.0/24"`. */
function configuredCidrs(product: ClientProduct): string[] {
  return (process.env.MCP_PLATFORM_CIDRS ?? "")
    .split(",")
    .map((entry) => entry.trim().split("="))
    .filter(([name, cidr]) => name === product && Boolean(cidr))
    .map(([, cidr]) => cidr);
}

/**
 * Which product a call comes from. Claude and ChatGPT are recognised by the
 * addresses their owners publish, which a script cannot fake; ChatGPT falls
 * back to its User-Agent only while OpenAI's list is unavailable. Claude Code
 * and other tools running on a person's own machine are "other".
 */
export function clientProduct(ip: string | null, userAgent: string | null): ClientProduct {
  refreshOpenaiRanges();
  if (ip) {
    if ([...ANTHROPIC_CIDRS, ...configuredCidrs("claude")].some((cidr) => ipInCidr(ip, cidr))) return "claude";
    if ([...openaiRanges.cidrs, ...configuredCidrs("chatgpt")].some((cidr) => ipInCidr(ip, cidr))) return "chatgpt";
  }
  if (!openaiRanges.cidrs.length && /openai|chatgpt/i.test(userAgent ?? "")) return "chatgpt";
  return "other";
}

/* ------------------------------------------------------------------ */
/* Counting                                                            */
/* ------------------------------------------------------------------ */

/** The calendar day in Nigeria (UTC+1 all year), as YYYY-MM-DD. */
export function lagosDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 60 * 60_000).toISOString().slice(0, 10);
}

/**
 * A caller's bucket for one day. Salted with the day, so nothing that could
 * identify an address is kept and yesterday's bucket cannot be linked to
 * today's. IPv6 callers are grouped by /64, the size of one home or office.
 */
export function ipBucket(ip: string, day: string): string {
  const mapped = ip.replace(/^::ffff:/i, "");
  const key = mapped.includes(":") ? mapped.toLowerCase().split(":").slice(0, 4).join(":") : mapped;
  return `ip:${createHash("sha256").update(`${day}|${key}`).digest("hex").slice(0, 24)}`;
}

/** Adds one call to each bucket and returns the new counts. */
export type UsageStore = (day: string, buckets: string[]) => Promise<Map<string, number>>;

const KEEP_DAYS = 60;
let lastCleanupDay = "";

const databaseStore: UsageStore = async (day, buckets) => {
  const rows = await query<{ bucket: string; calls: number }>(
    `insert into mcp_usage_daily (day, bucket, calls)
       select $1::date, b, 1 from unnest($2::text[]) as b
     on conflict (day, bucket) do update set calls = mcp_usage_daily.calls + 1
     returning bucket, calls`,
    [day, buckets]
  );
  if (lastCleanupDay !== day) {
    lastCleanupDay = day;
    query(`delete from mcp_usage_daily where day < $1::date - ${KEEP_DAYS}`, [day]).catch(() => {});
  }
  return new Map(rows.map((r) => [r.bucket, Number(r.calls)]));
};

export interface Caller {
  ip: string | null;
  product: ClientProduct;
}

export function identifyCaller(request: Request | undefined): Caller {
  const ip = request ? clientIp(request.headers) : null;
  return { ip, product: clientProduct(ip, request?.headers.get("user-agent") ?? null) };
}

const TRY_TOMORROW = "It resets at midnight Nigerian time (WAT); please try again tomorrow.";

let warned = false;

/**
 * Counts one tool call and says whether it may run: null when it may,
 * otherwise the message to give the caller.
 *
 * If the counters cannot be read or written (database down, migration 23 not
 * applied yet) the call is allowed: the limit is a courtesy cap on a public
 * read-only service, not a security boundary, and the data tools report the
 * outage themselves.
 */
export async function consumeAllowance(
  caller: Caller,
  opts: { store?: UsageStore; limits?: UsageLimits; now?: Date } = {}
): Promise<string | null> {
  const limits = opts.limits ?? usageLimits();
  const day = lagosDay(opts.now);
  const clientKey = `client:${caller.product}`;
  // Claude and ChatGPT share a few addresses among all their users, so the
  // per-address cap applies only to callers that reach the endpoint directly.
  const ipKey = caller.product === "other" && caller.ip ? ipBucket(caller.ip, day) : null;
  const overIp = `You have reached today's limit of ${limits.perIp} requests to the Abia State Dashboard connector from this network. ${TRY_TOMORROW}`;
  const overAll = `The Abia State Dashboard connector has reached its daily limit of requests. ${TRY_TOMORROW} The same figures are on the website: https://dashboard.abiaworkspace.com`;

  try {
    if (!opts.store && !isDatabaseConfigured()) return null;
    const store = opts.store ?? databaseStore;
    // Narrowest counter first, stopping at the first one that is spent, so a
    // refused call never uses up the allowance everyone else shares.
    if (ipKey && ((await store(day, [ipKey])).get(ipKey) ?? 0) > limits.perIp) return overIp;
    if (((await store(day, [clientKey])).get(clientKey) ?? 0) > limits.perClient) return overAll;
    if (((await store(day, ["total"])).get("total") ?? 0) > limits.total) return overAll;
    return null;
  } catch (err) {
    if (!warned) {
      warned = true;
      console.error(
        isMissingRelationError(err)
          ? "MCP limits are not enforced: table mcp_usage_daily is missing (apply migration 23_mcp_usage)."
          : "MCP limits are not enforced: the usage counters could not be updated.",
        err instanceof Error ? err.message : err
      );
    }
    return null;
  }
}
