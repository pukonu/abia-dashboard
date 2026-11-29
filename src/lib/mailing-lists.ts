import { query, queryOne } from "./db";

/**
 * Mailing lists for the weekly digest (migration 25_mailing_lists) and the
 * rule for who receives it. Server only.
 *
 * The digest goes to:
 *
 *   active public subscribers (digest_subscriptions, not unsubscribed)
 *   + members of every list whose "Receives the weekly digest" switch is on
 *   − any address that has unsubscribed
 *
 * one email per address, whatever the capitals. Unsubscribing always wins: an
 * address whose digest_subscriptions row has unsubscribed_at set is never
 * sent the digest, even if it sits on a list.
 */

export const MAX_LIST_MEMBERS = 2000;
export const MAX_PASTE_ADDRESSES = 500;
export const MAX_LIST_NAME = 120;

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A valid address lower-cased, or null. */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL.test(email)) return null;
  return email;
}

export type ParsedAddresses = {
  /** valid, de-duplicated, in the order pasted */
  valid: Array<{ email: string; name: string | null }>;
  /** entries that are not email addresses, as typed */
  invalid: string[];
  /** how many times a valid address appeared again in the same paste */
  repeated: number;
};

/**
 * Reads a pasted block of addresses: separated by commas, semicolons, spaces
 * or new lines, each either `someone@example.org` or `Some One <someone@example.org>`.
 */
export function parseAddresses(text: string): ParsedAddresses {
  const valid = new Map<string, { email: string; name: string | null }>();
  const invalid: string[] = [];
  let repeated = 0;

  const add = (rawEmail: string, name: string | null, shown: string) => {
    const email = normalizeEmail(rawEmail);
    if (!email) {
      invalid.push(shown.slice(0, 80));
      return;
    }
    if (valid.has(email)) {
      repeated++;
      return;
    }
    valid.set(email, { email, name: name ? name.slice(0, 120) : null });
  };

  for (const chunk of text.split(/[\n\r,;]+/)) {
    const part = chunk.trim();
    if (!part) continue;
    const named = /^(.*?)<([^<>]*)>$/.exec(part);
    if (named) {
      const name = named[1].trim().replace(/^["']+|["']+$/g, "").trim();
      add(named[2], name || null, part);
      continue;
    }
    for (const token of part.split(/\s+/)) {
      if (token) add(token.replace(/^<|>$/g, ""), null, token);
    }
  }
  return { valid: [...valid.values()], invalid, repeated };
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

export type MailingList = {
  id: string;
  name: string;
  description: string | null;
  receives_digest: boolean;
  created_at: string;
  member_count: number;
  /** members who have unsubscribed and so will not get the digest */
  unsubscribed_count: number;
};

export type MailingListMember = {
  id: string;
  list_id: string;
  email: string;
  name: string | null;
  added_at: string;
  added_by: string | null;
  /** when this address unsubscribed from the digest, if it has */
  unsubscribed_at: string | null;
};

export function listMailingLists(): Promise<MailingList[]> {
  return query<MailingList>(
    `select l.id, l.name, l.description, l.receives_digest, l.created_at,
            count(m.id)::int as member_count,
            count(m.id) filter (where d.unsubscribed_at is not null)::int as unsubscribed_count
       from mailing_lists l
       left join mailing_list_members m on m.list_id = l.id
       left join digest_subscriptions d on lower(d.email) = m.email
      group by l.id
      order by lower(l.name)`
  );
}

export function listMailingListMembers(): Promise<MailingListMember[]> {
  return query<MailingListMember>(
    `select m.id, m.list_id, m.email, m.name, m.added_at, m.added_by, d.unsubscribed_at
       from mailing_list_members m
       left join digest_subscriptions d on lower(d.email) = m.email
      order by m.email`
  );
}

/* ------------------------------------------------------------------ */
/* Who receives the digest                                             */
/* ------------------------------------------------------------------ */

/**
 * Which addresses a send covers:
 *   "weekly"  subscribers plus every list that receives the digest
 *   a list id only that list's members (a test send; the list's switch is not consulted)
 */
export type DigestAudience = "weekly" | { listId: string };

/**
 * SQL for the lower-cased addresses of an audience, before unsubscribes are
 * taken out. `$1` is the list id (null for the weekly audience).
 */
const CANDIDATES = `
  select lower(s.email) as email, s.name
    from digest_subscriptions s
   where $1::uuid is null and s.unsubscribed_at is null
  union all
  select m.email, m.name
    from mailing_list_members m
    join mailing_lists l on l.id = m.list_id
   where case when $1::uuid is null then l.receives_digest else l.id = $1::uuid end`;

function audienceParam(audience: DigestAudience): string | null {
  if (audience === "weekly") return null;
  if (!UUID.test(audience.listId)) throw new Error("Unknown mailing list.");
  return audience.listId;
}

/** How many distinct addresses a send to this audience would reach. */
export async function countDigestRecipients(audience: DigestAudience = "weekly"): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `select count(distinct c.email)::int as n
       from (${CANDIDATES}) c
      where not exists (
        select 1 from digest_subscriptions d
         where lower(d.email) = c.email and d.unsubscribed_at is not null)`,
    [audienceParam(audience)]
  );
  return row?.n ?? 0;
}

export type DigestRecipient = {
  /** digest_subscriptions row: carries the unsubscribe token and last_sent_at */
  id: string;
  email: string;
  name: string | null;
  unsubscribe_token: string;
};

/**
 * The recipients of a send, one per address, each with its own unsubscribe
 * token. List members who have no digest_subscriptions row yet are given one
 * (source 'mailing_list'); a row that exists is never changed here, so an
 * unsubscribed address stays unsubscribed.
 */
export async function resolveDigestRecipients(
  audience: DigestAudience = "weekly",
  /** keep only these addresses (a test send to one person) */
  onlyEmails?: string[]
): Promise<DigestRecipient[]> {
  const only = onlyEmails?.length ? onlyEmails.map((email) => email.trim().toLowerCase()) : null;
  const params = [audienceParam(audience), only];

  // digest_subscriptions.email is unique, so "do nothing" leaves every existing
  // row (subscribed or unsubscribed) exactly as it is.
  await query(
    `insert into digest_subscriptions (email, name, source)
     select c.email, (array_agg(c.name) filter (where c.name is not null))[1], 'mailing_list'
       from (${CANDIDATES}) c
      where not exists (select 1 from digest_subscriptions d where lower(d.email) = c.email)
        and ($2::text[] is null or c.email = any($2::text[]))
      group by c.email
     on conflict (email) do nothing`,
    params
  );

  // Read back through the subscription rows: only addresses that are not
  // unsubscribed right now, one row per address.
  return query<DigestRecipient>(
    `select distinct on (lower(d.email)) d.id, lower(d.email) as email, d.name, d.unsubscribe_token
       from digest_subscriptions d
      where d.unsubscribed_at is null
        and lower(d.email) in (select c.email from (${CANDIDATES}) c)
        and ($2::text[] is null or lower(d.email) = any($2::text[]))
        and not exists (
          select 1 from digest_subscriptions u
           where lower(u.email) = lower(d.email) and u.unsubscribed_at is not null)
      order by lower(d.email), d.subscribed_at, d.id`,
    params
  );
}
