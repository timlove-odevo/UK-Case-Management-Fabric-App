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
        const detail = e instanceof Error ? e.message : String(e);
        console.error(`${label} failed:`, e);
        const msg = detail.startsWith(label) ? detail : `${label} failed: ${detail}`;
        throw new UserThrownError(msg.slice(0, 2000));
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

// The AI verdict/proposal aggregation is too heavy to run live (the PostHog
// query API caps execution at 10 s), so PostHog materializes it on a schedule
// as the view `case_ai_stats_monthly`. Its definition lives in
// rayfin/posthog/case_ai_stats_monthly.sql — edit it there and in PostHog together.
const HOGQL = `
SELECT domain, month, accepted, edited, rejected, handled_cases
FROM case_ai_stats_monthly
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
