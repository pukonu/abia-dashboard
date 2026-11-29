import { isDataProvisional } from "@/lib/datasource";
import { PROVISIONAL_NOTICE_BODY, PROVISIONAL_NOTICE_TITLE } from "@/lib/types";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { DataUnavailableError } from "../datasource";
import { DATA_UNAVAILABLE_MESSAGE } from "../types";
import { publicBaseUrl, type McpContext } from "./context";
import {
  LIMITS,
  NotFoundError,
  explainScoring,
  fetchDocument,
  getIndicator,
  getLga,
  getMda,
  getSector,
  getStateOverview,
  listIndicators,
  listLgas,
  listMdas,
  listSectors,
  search,
} from "./queries";

export const SERVER_NAME = "abia-state-dashboard";
export const SERVER_VERSION = "1.0.0";

const INSTRUCTIONS = [
  "Read-only access to the Abia State Dashboard, the Government of Abia State (Nigeria) public performance dashboard.",
  "Scores are 0–100 against target: >=95 Excellent, >=70 Meets expectation, >=50 Close, <50 Off track; null means not yet reported (never zero).",
  "Start with get_state_overview or list_sectors; use search or list_indicators to find ids, then get_indicator, get_sector, get_lga or get_mda for detail. Call explain_scoring before explaining how a score was derived.",
  "Always quote the unit, the reporting period and the page URL returned with a figure.",
  "If a tool reports that the data is temporarily unavailable, say so and do not estimate figures.",
].join(" ");

/**
 * Every v1 tool only reads the dashboard's own published data. The title is
 * repeated inside the annotations because Claude's connector directory reads
 * the human-readable name from `annotations.title`.
 */
const readOnly = (title: string) =>
  ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }) as const;

const ref = (what: string) => z.string().trim().min(1).max(LIMITS.queryLength).describe(what);

function ok(result: Record<string, unknown>): CallToolResult {
  // While figures await confirmation, every answer says so, so an assistant
  // does not present them as final.
  const body = isDataProvisional()
    ? { ...result, data_status: "provisional", data_note: `${PROVISIONAL_NOTICE_TITLE} ${PROVISIONAL_NOTICE_BODY}` }
    : result;
  return { content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body };
}

function fail(err: unknown): CallToolResult {
  if (err instanceof NotFoundError) {
    return { content: [{ type: "text", text: err.message }], isError: true };
  }
  // The database could not be read: say so plainly. No figures are ever substituted.
  if (!(err instanceof DataUnavailableError)) console.error("MCP tool failed:", err);
  return { content: [{ type: "text", text: DATA_UNAVAILABLE_MESSAGE }], isError: true };
}

/**
 * Builds the MCP server. `loadContext` supplies the public dataset for each
 * tool call (cached by the route; injected directly by tests). `allowCall`,
 * when given, runs before every tool call and returns a message to refuse it
 * with (the daily limits in ./limits.ts) or null to let it run.
 */
export function createDashboardMcpServer(
  loadContext: () => Promise<McpContext>,
  allowCall?: () => Promise<string | null>
): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: "Abia State Dashboard",
      version: SERVER_VERSION,
      websiteUrl: "https://dashboard.abiaworkspace.com",
    },
    { instructions: INSTRUCTIONS }
  );

  /** Wraps a tool body: refuses it when the daily allowance is spent, and turns failures into tool errors. */
  const guarded = async (body: () => Promise<Record<string, unknown>>): Promise<CallToolResult> => {
    try {
      const refusal = allowCall ? await allowCall() : null;
      if (refusal) return { content: [{ type: "text", text: refusal }], isError: true };
      return ok(await body());
    } catch (err) {
      return fail(err);
    }
  };

  /** Runs a query against the current dataset and wraps the outcome as a tool result. */
  const run = (query: (ctx: McpContext) => Record<string, unknown>): Promise<CallToolResult> =>
    guarded(async () => query(await loadContext()));

  /* ---- search / fetch: the pair ChatGPT deep research and company knowledge look for ---- */

  server.registerTool(
    "search",
    {
      title: "Search the Abia State Dashboard",
      description:
        "Search the Abia State Dashboard by keyword across indicators, sectors, Local Government Areas (LGAs), ministries/departments/agencies (MDAs) and facilities (schools, health facilities and so on). Returns up to 20 matches as {id, title, url}; pass an id to `fetch` for the full record.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(LIMITS.queryLength)
          .describe('Keywords, e.g. "maternal mortality", "Umuahia North", "primary school enrolment".'),
      }),
      outputSchema: z.object({
        results: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })),
      }),
      annotations: readOnly("Search the Abia State Dashboard"),
    },
    // Exactly {results: [...]}: the shape OpenAI's connectors expect.
    async ({ query }) => run((ctx) => ({ ...search(ctx, query) }))
  );

  server.registerTool(
    "fetch",
    {
      title: "Fetch a dashboard record",
      description:
        'Fetch the full record for an id returned by `search` ("indicator:<id>", "sector:<slug>", "lga:<id>", "mda:<id>" or "facility:<id>"). Returns {id, title, text, url, metadata}: text holds the complete record (definition, values, targets, scores, time series, breakdowns) and url is its dashboard page, for citation.',
      inputSchema: z.object({ id: ref('Record id from `search`, e.g. "sector:health".') }),
      outputSchema: z.object({
        id: z.string(),
        title: z.string(),
        text: z.string(),
        url: z.string(),
        metadata: z.record(z.string(), z.string()).optional(),
      }),
      annotations: readOnly("Fetch a dashboard record"),
    },
    async ({ id }) => run((ctx) => ({ ...fetchDocument(ctx, id) }))
  );

  /* ---- state and sectors ---- */

  server.registerTool(
    "get_state_overview",
    {
      title: "State overview",
      description:
        "Abia State's composite performance score (0–100) with its rating band, change since the previous period, the quarterly trend, and the score of every sector. The best starting point.",
      inputSchema: z.object({
        trend_points: z.number().int().min(1).max(40).optional().describe("Quarters of trend to return (default 8)."),
      }),
      annotations: readOnly("State overview"),
    },
    async ({ trend_points }) => run((ctx) => getStateOverview(ctx, { trend_points }))
  );

  server.registerTool(
    "list_sectors",
    {
      title: "List sectors",
      description:
        "All sectors of the dashboard (e.g. health, education) with slug, score, rating band, change and number of indicators.",
      annotations: readOnly("List sectors"),
    },
    async () => run((ctx) => listSectors(ctx))
  );

  server.registerTool(
    "get_sector",
    {
      title: "Sector detail",
      description:
        "One sector: its score and rating, thematic areas and domains with their scores and weights, headline indicators with latest values, key facts, and the MDAs in the sector.",
      inputSchema: z.object({ sector: ref('Sector slug from list_sectors (e.g. "health"); the name also works.') }),
      annotations: readOnly("Sector detail"),
    },
    async ({ sector }) => run((ctx) => getSector(ctx, sector))
  );

  /* ---- indicators ---- */

  server.registerTool(
    "list_indicators",
    {
      title: "List indicators",
      description:
        "List published indicators with unit, direction, target, frequency and latest value and score. Filter by sector, by text in the name/description/domain, or by where the data is collected. Paged: at most 100 per call.",
      inputSchema: z.object({
        sector: ref("Sector slug to filter by.").optional(),
        query: z.string().trim().max(LIMITS.queryLength).optional().describe("Words that must all appear."),
        collected_at: z
          .enum(["state", "lga", "facility"])
          .optional()
          .describe("Only indicators collected at this level."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.listMax)
          .optional()
          .describe(`Page size (default ${LIMITS.listDefault}, max ${LIMITS.listMax}).`),
        offset: z.number().int().min(0).max(100_000).optional().describe("Indicators to skip (default 0)."),
      }),
      annotations: readOnly("List indicators"),
    },
    async (args) => run((ctx) => listIndicators(ctx, args))
  );

  server.registerTool(
    "get_indicator",
    {
      title: "Indicator detail",
      description:
        "One indicator in full: definition, unit, direction (higher or lower is better), target and its source, reporting frequency, collection level and roll-up method, responsible MDA, latest value and score, the statewide time series, and the LGA or facility breakdown where the indicator is collected at that level.",
      inputSchema: z.object({
        id: ref("Indicator id from list_indicators or search (without the \"indicator:\" prefix)."),
        series_limit: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.seriesMax)
          .optional()
          .describe(`Most recent periods to return (default ${LIMITS.seriesDefault}).`),
        breakdown_limit: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.breakdownMax)
          .optional()
          .describe(`Max LGA or facility rows (default ${LIMITS.breakdownDefault}).`),
      }),
      annotations: readOnly("Indicator detail"),
    },
    async ({ id, series_limit, breakdown_limit }) =>
      run((ctx) => getIndicator(ctx, id.replace(/^indicator:/, ""), { series_limit, breakdown_limit }))
  );

  /* ---- places and organisations ---- */

  server.registerTool(
    "list_lgas",
    {
      title: "List LGAs",
      description:
        "Abia's Local Government Areas with zone, population, composite score, rating band and number of facilities, best score first.",
      annotations: readOnly("List LGAs"),
    },
    async () => run((ctx) => listLgas(ctx))
  );

  server.registerTool(
    "get_lga",
    {
      title: "LGA detail",
      description:
        "One Local Government Area: composite score, rank among LGAs, the latest value, target and score of each indicator measured there, and its facilities.",
      inputSchema: z.object({
        lga: ref('LGA id from list_lgas; the name (e.g. "Aba North") also works.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.breakdownMax)
          .optional()
          .describe(`Max indicators and facilities (default ${LIMITS.breakdownDefault}).`),
      }),
      annotations: readOnly("LGA detail"),
    },
    async ({ lga, limit }) => run((ctx) => getLga(ctx, lga.replace(/^lga:/, ""), { limit }))
  );

  server.registerTool(
    "list_mdas",
    {
      title: "List MDAs",
      description:
        "Ministries, departments and agencies with id, abbreviation, sector, number of facilities and score. Optionally filter by sector.",
      inputSchema: z.object({ sector: ref("Sector slug to filter by.").optional() }),
      annotations: readOnly("List MDAs"),
    },
    async ({ sector }) => run((ctx) => listMdas(ctx, { sector }))
  );

  server.registerTool(
    "get_mda",
    {
      title: "MDA detail",
      description:
        "One ministry, department or agency: sector, score, the indicators it is responsible for reporting, and its facilities with their scores.",
      inputSchema: z.object({
        mda: ref("MDA id from list_mdas or search; the abbreviation or full name also works."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.breakdownMax)
          .optional()
          .describe(`Max indicators and facilities (default ${LIMITS.breakdownDefault}).`),
      }),
      annotations: readOnly("MDA detail"),
    },
    async ({ mda, limit }) => run((ctx) => getMda(ctx, mda.replace(/^mda:/, ""), { limit }))
  );

  /* ---- method ---- */

  server.registerTool(
    "explain_scoring",
    {
      title: "Explain the scoring method",
      description:
        "How dashboard scores are calculated: 0–100 against target, higher/lower-is-better rules, weighted roll-ups, rating bands (95/70/50), how missing data is treated, LGA and facility roll-up methods, and manual overrides.",
      annotations: readOnly("Explain the scoring method"),
    },
    // The method is fixed, so this answers even when the database cannot be read.
    async () => guarded(async () => explainScoring(publicBaseUrl()))
  );

  return server;
}
