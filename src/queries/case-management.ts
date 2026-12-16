//-----------------------------------------------------------------------
// DAX query builders + result parsers for the SM_UK_CaseMgt semantic model.
//
// The model is a single fact table (fact_incidents) + a date dimension
// (dim_calendar). There are no stored measures, so each KPI is computed
// inline from the raw count columns (ratios re-aggregate correctly across
// months and OpCos). Filters are injected as SUMMARIZECOLUMNS filter
// arguments (TREATAS) so the ratios recompute in the right filter context.
//
// Hierarchy is OpCo → Month (the model has no managing-agent dimension).
//-----------------------------------------------------------------------

import type { QueryTable } from "@microsoft/fabric-app-data";
import { DATA_SOURCE } from "@/data-source";

/** Connection alias registered in fabric.yaml / fabric.generated.ts. */
export const CONNECTION = "casemgt";

export interface Filters {
    /** opco_name, or null for all OpCos. */
    opco: string | null;
    /** managing_agent_name, or null for all agents. Only used by the snapshot source. */
    agent: string | null;
    /** report_start_date ISO string (month start), or null for all months. */
    month: string | null;
    /** task_source, or null for all sources. Only used by the snapshot source. */
    source: string | null;
}

export const EMPTY_FILTERS: Filters = { opco: null, agent: null, month: null, source: null };

/** An OpCo / managing-agent pair (snapshot filter options). */
export interface OpcoAgent {
    opco: string;
    agent: string;
}

/* ------------------------------------------------------------------ */
/* KPI + case-flow metric definitions (computed from fact columns)     */
/* ------------------------------------------------------------------ */

/** KPI ids in display order (mirrors lib/kpi.ts KPIS). */
const KPI_IDS = [1, 2, 3, 4, 5, 6] as const;

/**
 * DAX expression per KPI id. Percentages are fractions (0–1) so they match
 * the KpiMeta convention (formatKpiValue multiplies by 100). Denominators
 * were verified against the model's stored *_pct columns:
 *   FPOC / reopened → cases_closed;  complaints / portal → cases_opened.
 */
const KPI_EXPR: Record<number, string> = {
    // Avg resolution days — volume-weighted by closed cases (a plain number).
    1: "DIVIDE(SUMX(fact_incidents, fact_incidents[average_case_resolution_days] * fact_incidents[cases_closed_count]), SUM(fact_incidents[cases_closed_count]))",
    // Complaint cases as a share of cases opened.
    2: "DIVIDE(SUM(fact_incidents[complaints_opened_count]), SUM(fact_incidents[cases_opened_count]))",
    // Cases reopened as a share of cases closed.
    3: "DIVIDE(SUM(fact_incidents[cases_reopened_count]), SUM(fact_incidents[cases_closed_count]))",
    // First-point-of-contact resolutions as a share of cases closed.
    4: "DIVIDE(SUM(fact_incidents[first_point_resolution_count]), SUM(fact_incidents[cases_closed_count]))",
    // Cases opened via the portal as a share of cases opened.
    5: "DIVIDE(SUM(fact_incidents[portal_cases_opened_count]), SUM(fact_incidents[cases_opened_count]))",
    // Avg resolution days (90d raised): not in SM_UK_CaseMgt, so blank on this legacy path.
    6: "BLANK()",
};

/** `"k1", <expr>, "k2", <expr>, …` for the SUMMARIZECOLUMNS measure list. */
function kpiMeasures(): string {
    return KPI_IDS.map((id) => `"k${id}", ${KPI_EXPR[id]}`).join(", ");
}

export type FlowKey = "openStart" | "opened" | "closed" | "reopened" | "openEnd";

/** Case-flow count metrics shown below the trend graph, in display order. */
export const FLOW_METRICS: { key: FlowKey; name: string; short: string; col: string }[] = [
    { key: "openStart", name: "Cases open at start of period", short: "Open at start", col: "cases_opened_start_period_count" },
    { key: "opened", name: "Cases opened in period", short: "Opened", col: "cases_opened_count" },
    { key: "closed", name: "Cases closed in period", short: "Closed", col: "cases_closed_count" },
    { key: "reopened", name: "Cases reopened in period", short: "Reopened", col: "cases_reopened_count" },
    { key: "openEnd", name: "Cases open at end of period", short: "Open at end", col: "cases_open_end_period_count" },
];

export const FLOW_BY_KEY: Record<FlowKey, { key: FlowKey; name: string; short: string; col: string }> =
    Object.fromEntries(FLOW_METRICS.map((f) => [f.key, f])) as Record<
        FlowKey,
        { key: FlowKey; name: string; short: string; col: string }
    >;

/** `"openStart", SUM(...), "opened", SUM(...), …` for the measure list. */
function flowMeasures(): string {
    return FLOW_METRICS.map((f) => `"${f.key}", SUM(fact_incidents[${f.col}])`).join(", ");
}

/* ------------------------------------------------------------------ */
/* Filter / window helpers                                             */
/* ------------------------------------------------------------------ */

/** Escape a value for a DAX string literal. */
function daxStr(s: string): string {
    return `"${s.replace(/"/g, '""')}"`;
}

/** First day of the current month (client today) — rows on/after this are incomplete. */
function currentMonthStartDax(): string {
    const now = new Date();
    return `DATE(${now.getFullYear()},${now.getMonth() + 1},1)`;
}

/** Filter table limiting to fully-complete months (excludes the current/future month). */
function completedMonthsFilter(): string {
    return `FILTER(ALL(fact_incidents[report_start_date]), fact_incidents[report_start_date] < ${currentMonthStartDax()})`;
}

/** DAX for the latest fully-complete month. */
function latestCompleteMonthDax(): string {
    return `CALCULATE(MAX(fact_incidents[report_start_date]), fact_incidents[report_start_date] < ${currentMonthStartDax()})`;
}

/** Anchor month (selected month, or the latest complete month) as a DAX date. */
function anchorDax(f: Filters): string {
    if (f.month) {
        const [y, m, d] = f.month.slice(0, 10).split("-").map(Number);
        return `DATE(${y},${m},${d})`;
    }
    return latestCompleteMonthDax();
}

/**
 * TREATAS filter arguments for SUMMARIZECOLUMNS, ending in ", " when non-empty.
 * `includeMonth` is false for windowed queries (the window supplies the dates).
 */
function dimFilters(f: Filters, includeMonth: boolean): string {
    const parts: string[] = [];
    if (f.opco) parts.push(`TREATAS({${daxStr(f.opco)}}, fact_incidents[opco_name])`);
    if (includeMonth && f.month) {
        const [y, m, d] = f.month.slice(0, 10).split("-").map(Number);
        parts.push(`TREATAS({DATE(${y},${m},${d})}, fact_incidents[report_start_date])`);
    }
    parts.push(completedMonthsFilter());
    return `${parts.join(", ")}, `;
}

/* ------------------------------------------------------------------ */
/* Query builders                                                      */
/* ------------------------------------------------------------------ */

/** Current value per KPI for the selected month + scope (one row: k1..k5). */
export function summaryQuery(f: Filters): string {
    return `EVALUATE SUMMARIZECOLUMNS(${dimFilters(f, true)}${kpiMeasures()})`;
}

/**
 * Per-KPI value over the 3-month window ending `monthsBack` months before the
 * anchor month (0 = current window, 12 = a year earlier). Computed as the
 * volume-weighted ratio over the window — smooths the year-on-year indicator.
 */
export function rolling3moAvgQuery(f: Filters, monthsBack: number): string {
    const anchor = monthsBack ? `EDATE(${anchorDax(f)}, -${monthsBack})` : anchorDax(f);
    return (
        `DEFINE VAR __anchor = ${anchor} VAR __win = DATESINPERIOD(dim_calendar[Date], __anchor, -3, MONTH) ` +
        `EVALUATE SUMMARIZECOLUMNS(${dimFilters(f, false)}__win, ${kpiMeasures()})`
    );
}

/** DEFINE block for a rolling 12-month window ending at the anchor month. */
function trendWindow(f: Filters): string {
    return `DEFINE VAR __anchor = ${anchorDax(f)} VAR __window = DATESINPERIOD(dim_calendar[Date], __anchor, -12, MONTH) `;
}

/** Monthly value per KPI over the rolling 12-month window (row per month: Date, k1..k5). */
export function trendQuery(f: Filters): string {
    return (
        trendWindow(f) +
        `EVALUATE SUMMARIZECOLUMNS(dim_calendar[Date], ${dimFilters(f, false)}__window, ${kpiMeasures()}) ` +
        `ORDER BY dim_calendar[Date]`
    );
}

/** Monthly total for one case-flow count over the rolling 12-month window. */
export function flowTrendQuery(f: Filters, key: FlowKey): string {
    return (
        trendWindow(f) +
        `EVALUATE SUMMARIZECOLUMNS(dim_calendar[Date], ${dimFilters(f, false)}__window, "value", SUM(fact_incidents[${FLOW_BY_KEY[key].col}])) ` +
        `ORDER BY dim_calendar[Date]`
    );
}

/**
 * Monthly value per KPI, split by OpCo, over the rolling 12-month window — one
 * line per OpCo. Fabric only supports the Odevo level (no managing-agent
 * dimension); the snapshot source also splits an OpCo into its agents.
 */
export function trendBreakdownQuery(f: Filters): string {
    return (
        trendWindow(f) +
        `EVALUATE SUMMARIZECOLUMNS(fact_incidents[opco_name], dim_calendar[Date], ${dimFilters(f, false)}__window, ${kpiMeasures()}) ` +
        `ORDER BY fact_incidents[opco_name], dim_calendar[Date]`
    );
}

/** Monthly total for one case-flow count, split by OpCo, over the rolling 12-month window. */
export function flowTrendBreakdownQuery(f: Filters, key: FlowKey): string {
    return (
        trendWindow(f) +
        `EVALUATE SUMMARIZECOLUMNS(fact_incidents[opco_name], dim_calendar[Date], ${dimFilters(f, false)}__window, "value", SUM(fact_incidents[${FLOW_BY_KEY[key].col}])) ` +
        `ORDER BY fact_incidents[opco_name], dim_calendar[Date]`
    );
}

export type ScorecardLevel = "opco" | "agent" | "month";

/**
 * Which grain the scorecard shows. The live (selector) source drills OpCo →
 * Managing Agent → Month; the legacy Fabric model has no agent dimension, so it
 * drills OpCo → Month.
 */
export function scorecardLevel(f: Filters): ScorecardLevel {
    if (DATA_SOURCE !== "fabric") {
        if (f.agent != null) return "month";
        if (f.opco != null) return "agent";
        return "opco";
    }
    return f.opco != null ? "month" : "opco";
}

/**
 * KPI + case-flow scorecard. Grain depends on drill level:
 *  - opco:  one row per OpCo (for the selected month)
 *  - month: one row per month for the selected OpCo (all months)
 */
export function scorecardQuery(f: Filters): string {
    if (scorecardLevel(f) === "month") {
        // Monthly detail spans the full date range → ignore the month filter.
        return (
            `EVALUATE SUMMARIZECOLUMNS(dim_calendar[Date], ${dimFilters(f, false)}${kpiMeasures()}, ${flowMeasures()}) ` +
            `ORDER BY dim_calendar[Date]`
        );
    }
    return (
        `EVALUATE SUMMARIZECOLUMNS(fact_incidents[opco_name], ${dimFilters(f, true)}${kpiMeasures()}, ${flowMeasures()}) ` +
        `ORDER BY fact_incidents[opco_name]`
    );
}

/** Distinct OpCo names for the filter dropdown. */
export const optionsQuery = "EVALUATE SUMMARIZECOLUMNS(fact_incidents[opco_name]) ORDER BY fact_incidents[opco_name]";

/** Distinct reporting months (report_start_date), excluding the incomplete current/future month. */
export function monthsQuery(): string {
    return `EVALUATE SUMMARIZECOLUMNS(fact_incidents[report_start_date], ${completedMonthsFilter()}) ORDER BY fact_incidents[report_start_date]`;
}

/** The signed-in user's UPN (email), evaluated as the querying user. */
export const upnQuery = 'EVALUATE ROW("upn", USERPRINCIPALNAME())';

/* ------------------------------------------------------------------ */
/* Parsers — read rows by position (column order matches the queries)  */
/* ------------------------------------------------------------------ */

const num = (v: unknown): number | null => (v == null ? null : Number(v));

/** k1..k5 columns → KPI_ID → value. */
export function parseSummary(t: QueryTable): Map<number, number | null> {
    const m = new Map<number, number | null>();
    const r = t.rows[0];
    if (r) KPI_IDS.forEach((id, i) => m.set(id, num(r[i])));
    return m;
}

export interface TrendPoint {
    kpiId: number;
    date: string;
    value: number | null;
}

/** Row per month [Date, k1..k5] → one TrendPoint per (month, KPI). */
export function parseTrend(t: QueryTable): TrendPoint[] {
    const out: TrendPoint[] = [];
    for (const r of t.rows) {
        const date = String(r[0]);
        KPI_IDS.forEach((id, i) => out.push({ kpiId: id, date, value: num(r[i + 1]) }));
    }
    return out;
}

export interface SeriesPoint {
    date: string;
    value: number | null;
}

/** Row per month [Date, value]. */
export function parseSeries(t: QueryTable): SeriesPoint[] {
    return t.rows.map((r) => ({ date: String(r[0]), value: num(r[1]) }));
}

/** One named line in a split/breakdown trend (per child entity: OpCo or managing agent). */
export interface BreakdownTrend {
    label: string;
    points: TrendPoint[];
}
export interface BreakdownSeries {
    label: string;
    points: SeriesPoint[];
}

/** Rows [group, Date, k1..k5] grouped by the leading column → one BreakdownTrend per group. */
export function parseTrendBreakdown(t: QueryTable): BreakdownTrend[] {
    const byGroup = new Map<string, TrendPoint[]>();
    for (const r of t.rows) {
        const label = String(r[0]);
        const date = String(r[1]);
        const list = byGroup.get(label) ?? [];
        KPI_IDS.forEach((id, i) => list.push({ kpiId: id, date, value: num(r[i + 2]) }));
        byGroup.set(label, list);
    }
    return [...byGroup].map(([label, points]) => ({ label, points }));
}

/** Rows [group, Date, value] grouped by the leading column → one BreakdownSeries per group. */
export function parseSeriesBreakdown(t: QueryTable): BreakdownSeries[] {
    const byGroup = new Map<string, SeriesPoint[]>();
    for (const r of t.rows) {
        const label = String(r[0]);
        const list = byGroup.get(label) ?? [];
        list.push({ date: String(r[1]), value: num(r[2]) });
        byGroup.set(label, list);
    }
    return [...byGroup].map(([label, points]) => ({ label, points }));
}

export interface ScorecardRow {
    /** OpCo name or month label depending on grouping. */
    label: string;
    /** keyed by KPI_ID */
    values: Record<number, number | null>;
    /** additive case-flow counts */
    flow: Record<FlowKey, number | null>;
}

/** Row [label, k1..k5, openStart, opened, closed, reopened]. */
export function parseScorecard(t: QueryTable): ScorecardRow[] {
    return t.rows.map((r) => {
        const values: Record<number, number | null> = {};
        KPI_IDS.forEach((id, i) => (values[id] = num(r[i + 1])));
        const base = 1 + KPI_IDS.length; // first flow column index
        const flow = {} as Record<FlowKey, number | null>;
        FLOW_METRICS.forEach((fm, i) => (flow[fm.key] = num(r[base + i])));
        return { label: String(r[0]), values, flow };
    });
}

/** Distinct OpCo names. */
export function parseOptions(t: QueryTable): string[] {
    return t.rows.map((r) => String(r[0]));
}

/** Distinct reporting months. */
export function parseMonths(t: QueryTable): string[] {
    return t.rows.map((r) => String(r[0]));
}

export function parseUpn(t: QueryTable): string | null {
    const v = t.rows[0]?.[0];
    return typeof v === "string" && v.length > 0 ? v : null;
}
