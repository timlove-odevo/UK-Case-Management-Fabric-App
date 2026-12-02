import {
    UserDataFunctions,
    UserDataFunctionError,
    UserThrownError,
    type RayfinContext,
} from "@microsoft/fabric-user-data-functions";

const udf = new UserDataFunctions();

/**
 * Run a function body so any failure reaches the caller with its real message.
 * The UDF runtime only forwards the message of a UserThrownError; a plain Error
 * (or a fetch/JSON failure) is replaced by a generic "internal execution error".
 */
async function surfaceErrors<T>(label: string, body: () => Promise<T>): Promise<T> {
    try {
        return await body();
    } catch (e) {
        if (e instanceof UserDataFunctionError) throw e;
        const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        console.error(`${label} failed:`, e);
        throw new UserThrownError(`${label} failed — ${msg}`.slice(0, 2000));
    }
}

const POSTHOG_QUERY_URL = "https://eu.posthog.com/api/projects/135596/query/";

/** One aggregated row per domain (organisation slug) × month. */
export interface AiStatRow {
    domain: string;
    month: string;
    accepted: number;
    edited: number;
    rejected: number;
    handled_cases: number;
}

// AI verdict/proposal model from PostHog events:
//   proposals  = case_agent.case_processed / case_skipped (actioned)
//   verdicts   = case_agent.feedback_received (explicit per-proposal + execution-
//                inherited, latest wins) → accept / edit / reject
//   handled    = distinct cases the AI proposed on (Suggestion Rate numerator)
// Monthly buckets, rolling 13 months, UK domains only. Combined with UNION ALL
// (not a FULL OUTER JOIN, which fills unmatched Date with the 1970 default).
const HOGQL = `
WITH
proposal_counts AS (
    SELECT domain, snapshot_id, action_type, count() AS n_proposals
    FROM (
        SELECT properties.domain AS domain,
            coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') AS snapshot_id,
            splitByChar('/', replaceAll(arrayJoin(JSONExtractArrayRaw(coalesce(toString(properties.actions), '[]'))), '"', ''))[1] AS action_type
        FROM events
        WHERE event IN ('case_agent.case_processed', 'case_agent.case_skipped')
          AND properties.stage = 'prod'
          AND properties.domain IN ('rr','encore','daunton','faraday','hml')
          AND properties.actioned = true
          AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH - INTERVAL 30 DAY
          AND timestamp <= now()
    )
    GROUP BY domain, snapshot_id, action_type
),
graded AS (
    SELECT properties.domain AS domain,
           coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') AS snapshot_id,
           properties.action_proposal_type AS action_type,
           properties.agent_execution_id AS ex, properties.action_proposal_id AS pr,
           argMax(properties.value, timestamp) AS verdict, toStartOfMonth(max(timestamp)) AS month
    FROM events
    WHERE event = 'case_agent.feedback_received' AND properties.stage = 'prod'
      AND properties.domain IN ('rr','encore','daunton','faraday','hml') AND properties.scope = 'action'
      AND properties.feedback_type IN ('adoption', 'outcome') AND isNotNull(properties.value)
      AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH AND timestamp <= now()
    GROUP BY domain, snapshot_id, action_type, ex, pr
),
explicit_counts AS (
    SELECT domain, snapshot_id, action_type, count() AS n_explicit FROM graded GROUP BY domain, snapshot_id, action_type
),
explicit_monthly AS (
    SELECT domain, month, toInt(countIf(verdict = 'accept')) AS a, toInt(countIf(verdict = 'edit')) AS e, toInt(countIf(verdict = 'reject')) AS r
    FROM graded GROUP BY domain, month
),
exec_verdict AS (
    SELECT properties.domain AS domain,
           coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') AS snapshot_id,
           argMax(properties.value, timestamp) AS verdict, toStartOfMonth(max(timestamp)) AS month
    FROM events
    WHERE event = 'case_agent.feedback_received' AND properties.stage = 'prod'
      AND properties.domain IN ('rr','encore','daunton','faraday','hml') AND properties.scope = 'execution'
      AND properties.feedback_type IN ('adoption', 'outcome') AND isNotNull(properties.value)
      AND coalesce(nullIf(toString(properties.snapshot_id), ''), nullIf(toString(properties.agent_execution_id), ''), '') != ''
      AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH AND timestamp <= now()
    GROUP BY domain, snapshot_id
),
inherited_monthly AS (
    SELECT v.domain AS domain, v.month AS month,
           toInt(sumIf(greatest(0, p.n_proposals - coalesce(e2.n_explicit, 0)), v.verdict = 'accept')) AS a,
           toInt(0) AS e,
           toInt(sumIf(greatest(0, p.n_proposals - coalesce(e2.n_explicit, 0)), v.verdict = 'reject')) AS r
    FROM proposal_counts AS p
    LEFT JOIN explicit_counts AS e2 ON p.snapshot_id = e2.snapshot_id AND p.action_type = e2.action_type AND p.domain = e2.domain
    INNER JOIN exec_verdict AS v ON p.snapshot_id = v.snapshot_id AND p.domain = v.domain
    GROUP BY v.domain, v.month
),
verdicts AS (
    SELECT domain, month, sum(a) AS accepted, sum(e) AS edited, sum(r) AS rejected
    FROM (SELECT domain, month, a, e, r FROM explicit_monthly
          UNION ALL SELECT domain, month, a, e, r FROM inherited_monthly)
    GROUP BY domain, month
),
handled AS (
    SELECT properties.domain AS domain, toStartOfMonth(timestamp) AS month,
           count(DISTINCT coalesce(nullIf(toString(properties.external_case_id), ''), nullIf(toString(properties.case_id), ''))) AS handled_cases
    FROM events
    WHERE event IN ('case_agent.case_processed', 'case_agent.case_skipped')
      AND properties.stage = 'prod'
      AND properties.domain IN ('rr','encore','daunton','faraday','hml')
      AND properties.actioned = true
      AND timestamp >= toStartOfMonth(now()) - INTERVAL 13 MONTH AND timestamp <= now()
    GROUP BY domain, month
)
SELECT domain, month,
       sum(accepted) AS accepted, sum(edited) AS edited, sum(rejected) AS rejected, sum(handled_cases) AS handled_cases
FROM (SELECT domain, month, accepted, edited, rejected, 0 AS handled_cases FROM verdicts
      UNION ALL SELECT domain, month, 0 AS accepted, 0 AS edited, 0 AS rejected, handled_cases FROM handled)
GROUP BY domain, month
ORDER BY domain, month
LIMIT 1000
`;

/**
 * Returns per-OpCo-domain × month AI verdict + proposal counts from PostHog.
 * The frontend maps domain → OpCo, computes the acceptance ratios, and divides
 * handled_cases by ticket cases-opened for the Suggestion Rate.
 */
const LOVABLE_COMPLAINTS_URL =
    "https://customerexperienceos.lovable.app/api/public/complaints-export";

/** One complaints row per month × team from the Vegner Lovable app. */
export interface VegnerComplaintRow {
    /** ISO month, "YYYY-MM-01". */
    month: string;
    team: string;
    /** e.g. "managing_agent" | "office". */
    teamType: string;
    complaints: number;
}

/**
 * Returns Vegner complaints per month × team from the Lovable app
 * ("customerexperienceos"). The API key is a server-side secret, sent as the
 * `x-api-key` header — it never reaches the browser. The frontend sums teams to
 * a monthly total for the Vegner / All-OpCos Complaints KPI.
 */
udf.func(
    "vegnerComplaints",
    async (ctx: RayfinContext): Promise<VegnerComplaintRow[]> => surfaceErrors("Lovable complaints query", async () => {
        const res = await fetch(LOVABLE_COMPLAINTS_URL, {
            headers: { "x-api-key": ctx.Secrets.LOVABLE_API_KEY },
        });
        if (!res.ok) {
            throw new Error(
                `Lovable complaints query failed: ${res.status} ${await res.text()}`,
            );
        }
        const data = (await res.json()) as Array<{
            month: string;
            team: string;
            complaints: number;
            team_type: string;
        }>;
        return (data ?? []).map((r) => ({
            month: String(r.month).slice(0, 10),
            team: String(r.team ?? ""),
            teamType: String(r.team_type ?? ""),
            complaints: Number(r.complaints) || 0,
        }));
    }),
    [],
);

udf.func(
    "caseAiStats",
    async (ctx: RayfinContext): Promise<AiStatRow[]> => surfaceErrors("PostHog query", async () => {
        const res = await fetch(POSTHOG_QUERY_URL, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${ctx.Secrets.POSTHOG_API_KEY}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ query: { kind: "HogQLQuery", query: HOGQL } }),
        });
        if (!res.ok) {
            throw new Error(`PostHog query failed: ${res.status} ${await res.text()}`);
        }
        const data = (await res.json()) as { results: unknown[][]; columns: string[] };
        const col = (name: string) => data.columns.indexOf(name);
        const di = col("domain");
        const mi = col("month");
        const ai = col("accepted");
        const ei = col("edited");
        const ri = col("rejected");
        const hi = col("handled_cases");
        return (data.results ?? []).map((row) => ({
            domain: String(row[di]),
            month: String(row[mi]).slice(0, 10),
            accepted: Number(row[ai]) || 0,
            edited: Number(row[ei]) || 0,
            rejected: Number(row[ri]) || 0,
            handled_cases: Number(row[hi]) || 0,
        }));
    }),
    [],
);
