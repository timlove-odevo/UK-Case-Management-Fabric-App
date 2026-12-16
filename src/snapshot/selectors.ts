//-----------------------------------------------------------------------
// Typed selectors over the embedded snapshot (src/snapshot/rows.ts),
// grouping managing agents into OpCos via the Dwellant bridge mapping.
//
// Rows are at (agent x month x task_source) grain. Sources are mapped to
// consolidated Case Source labels (see SOURCE_FILTER_MAP); only mapped sources
// count. A null source filter sums across all mapped sources (plus R&R's model
// total); a specific label filters to the sources mapped to it. KPI ratios
// aggregate from summed counts; avg resolution days is Σ(avgRes×closed)/Σclosed
// via the precomputed resClosed weight.
// Hierarchy: OpCo → Managing Agent → Month.
//-----------------------------------------------------------------------

import { SOURCE_TOTAL, type SnapshotRow } from "@/snapshot/rows";
import { AGENT_OPCO, OPCOS } from "@/snapshot/mapping";
import {
    type BreakdownSeries,
    type BreakdownTrend,
    type Filters,
    type FlowKey,
    type OpcoAgent,
    type ScorecardRow,
    type SeriesPoint,
    type TrendPoint,
} from "@/queries/case-management";

const KPI_IDS = [1, 2, 3, 4, 5, 6];

/* --------------------------- indexes --------------------------- */

// The active row set. Defaults to the embedded snapshot; in live mode the data
// layer swaps in rows fetched from the model(s) via setActiveRows() before the
// dashboard renders. Everything below is derived from ACTIVE_ROWS and rebuilt
// whenever the rows change.
// Starts empty; the live layer installs rows fetched from the model(s) via
// setActiveRows() before the dashboard renders.
let ACTIVE_ROWS: SnapshotRow[] = [];

/** An OpCo for a row: explicit (live rows carry it) else via the agent bridge. */
const rowOpco = (r: SnapshotRow): string => r.opco ?? AGENT_OPCO[r.agent] ?? "";

export let MONTHS: string[] = [];
let LATEST = "";
let MONTH_INDEX = new Map<string, number>();
let AGENTS_BY_OPCO: Record<string, string[]> = {};
let ROWS_BY_KEY = new Map<string, SnapshotRow[]>();
let ALL_AGENTS: string[] = [];
let AGENT_TO_OPCO = new Map<string, string>();

/**
 * The first month with closed-case or backlog figures. Earlier months are left
 * off the dashboard: R&R's Dynamics history goes back to Oct 2021 but, before
 * Oct 2025, carries only opened-based counts — no closed cases and no backlog.
 * So the resolution/reopened/FPOC KPIs and every volume figure except Opened
 * would show blank. Only LEADING months are trimmed (a later gap still shows),
 * and the rule follows the data, so a backfill brings those months back.
 */
function firstCompleteMonth(rows: SnapshotRow[]): string | null {
    let first: string | null = null;
    for (const r of rows) {
        if ((r.closed > 0 || r.openEnd > 0) && (first == null || r.month < first)) first = r.month;
    }
    return first;
}

function rebuildIndexes(): void {
    const first = firstCompleteMonth(ACTIVE_ROWS);
    if (first) ACTIVE_ROWS = ACTIVE_ROWS.filter((r) => r.month >= first);
    MONTHS = Array.from(new Set(ACTIVE_ROWS.map((r) => r.month))).sort();
    LATEST = MONTHS[MONTHS.length - 1];
    MONTH_INDEX = new Map(MONTHS.map((m, i) => [m, i]));

    AGENTS_BY_OPCO = {};
    for (const opco of OPCOS) AGENTS_BY_OPCO[opco] = [];
    AGENT_TO_OPCO = new Map<string, string>();
    const seen = new Set<string>();
    for (const r of ACTIVE_ROWS) {
        const opco = rowOpco(r);
        if (!opco) continue;
        if (!AGENT_TO_OPCO.has(r.agent)) AGENT_TO_OPCO.set(r.agent, opco);
        const key = `${opco}|${r.agent}`;
        if (seen.has(key)) continue;
        seen.add(key);
        (AGENTS_BY_OPCO[opco] ??= []).push(r.agent);
    }
    ALL_AGENTS = [...AGENT_TO_OPCO.keys()];

    ROWS_BY_KEY = new Map<string, SnapshotRow[]>();
    for (const r of ACTIVE_ROWS) {
        const k = `${r.agent}|${r.month}`;
        const list = ROWS_BY_KEY.get(k);
        if (list) list.push(r);
        else ROWS_BY_KEY.set(k, [r]);
    }
}
rebuildIndexes();

/** Swap the backing rows (live mode) and rebuild all derived indexes. */
export function setActiveRows(rows: SnapshotRow[]): void {
    ACTIVE_ROWS = rows;
    rebuildIndexes();
}

//----------------------------------------------------------------------------
// Task-source mapping (Dwellant). The raw snapshot `source` values are mapped to
// a smaller set of user-facing "Case Source" labels, and only the mapped sources
// count towards the dashboard figures — any raw source NOT in SOURCE_FILTER_MAP
// is ignored entirely.
//
// PERMANENT: the mapping + the consolidated dropdown shown to the user.
// SNAPSHOT-ERA SHIMS (removed once Dwellant is ingested properly, when unwanted
// sources are pre-filtered out and the portal flag is set correctly in-source):
//   • excluding unmapped sources here, and
//   • the portal override (PORTAL_SOURCES → 100% portal; all else 0%), which
//     replaces the snapshot's unreliable `portal` column for per-source rows.
// R&R comes from the live model as a single SOURCE_TOTAL row (no per-source
// split): it is always counted, has no Case Source breakdown, and keeps its own
// (correct) `portal` figure.
//----------------------------------------------------------------------------

/** Raw snapshot task_source → consolidated "Case Source" label shown to users. */
const SOURCE_FILTER_MAP: Record<string, string> = {
    Form: "Customer (portal)",
    WebUserInterface: "Customer (portal)",
    InboundEmail: "Customer (mapped inboxes)",
    "User-created Request": "Customer (notification reply)",
    EmailResponse: "Customer (notification reply)",
    Phone: "Staff on behalf of customer (phone)",
    Email: "Staff on behalf of customer (email)",
    Letter: "Staff on behalf of customer (other)",
    Portal: "Staff on behalf of customer (other)",
    InPerson: "Staff on behalf of customer (other)",
    SiteSurvey: "Staff on behalf of customer (other)",
    DirectorsMeeting: "Staff on behalf of customer (other)",
    HealthAndSafety: "Staff on behalf of customer (other)",
};

/** Raw sources counted as 100% portal (snapshot-era override; ignores r.portal). */
const PORTAL_SOURCES = new Set(["Form", "WebUserInterface"]);

/** Consolidated Case Source labels in display order (dedup, map order preserved). */
const SOURCES = Array.from(new Set(Object.values(SOURCE_FILTER_MAP)));

/**
 * Whether a snapshot row counts for the current (consolidated) source filter.
 * Unmapped per-source rows are always excluded; SOURCE_TOTAL (R&R) counts only
 * when no specific source is selected (it has no per-source breakdown).
 */
function sourceIncluded(rowSource: string, filter: string | null): boolean {
    if (rowSource === SOURCE_TOTAL) return !filter;
    const mapped = SOURCE_FILTER_MAP[rowSource];
    if (!mapped) return false;
    return !filter || mapped === filter;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* --------------------------- aggregation --------------------------- */

interface Agg {
    kpi: Map<number, number | null>;
    flow: Record<FlowKey, number>;
}

/** Aggregate the given agents at one month, optionally filtered to one source. */
function aggregate(agents: string[], month: string, source: string | null): Agg {
    let openStart = 0,
        opened = 0,
        closed = 0,
        reopened = 0,
        openEnd = 0,
        resClosed = 0,
        res90Closed = 0,
        closed90 = 0,
        complaints = 0,
        fpoc = 0,
        portal = 0;
    for (const agent of agents) {
        const rows = ROWS_BY_KEY.get(`${agent}|${month}`);
        if (!rows) continue;
        for (const r of rows) {
            if (!sourceIncluded(r.source, source)) continue;
            openStart += r.openStart;
            opened += r.opened;
            closed += r.closed;
            reopened += r.reopened;
            openEnd += r.openEnd;
            resClosed += r.resClosed;
            res90Closed += r.res90Closed;
            closed90 += r.closed90;
            complaints += r.complaints;
            fpoc += r.fpoc;
            // Live rows (realPortal) and the R&R total carry a real portal figure;
            // snapshot per-source rows use the override (portal sources → 100%, else 0).
            portal +=
                r.source === SOURCE_TOTAL || r.realPortal
                    ? r.portal
                    : PORTAL_SOURCES.has(r.source)
                      ? r.opened
                      : 0;
        }
    }
    const kpi = new Map<number, number | null>([
        [1, closed > 0 ? resClosed / closed : null],
        [2, opened > 0 ? complaints / opened : null],
        [3, closed > 0 ? reopened / closed : null],
        [4, closed > 0 ? fpoc / closed : null],
        [5, opened > 0 ? portal / opened : null],
        // Only rows whose source has the 90-day figure (Dwellant) count here.
        [6, closed90 > 0 ? res90Closed / closed90 : null],
    ]);
    return { kpi, flow: { openStart, opened, closed, reopened, openEnd } };
}

function entitiesFor(f: Filters): string[] {
    if (f.agent) return [f.agent];
    if (f.opco) return AGENTS_BY_OPCO[f.opco] ?? [];
    return ALL_AGENTS;
}

/**
 * OpCos currently tracking complaints. Until the rest are onboarded, the
 * Odevo-level (All OpCos) Complaints KPI is computed from only these, so it isn't
 * diluted by OpCos that don't yet report complaints. Per-OpCo and per-agent
 * drilldowns are unaffected (they scope to the selected entity regardless).
 */
export const COMPLAINTS_OPCOS = ["R&R", "Vegner"] as const;

/**
 * Entity set for the Complaints KPI. At the Odevo level it restricts to the OpCos
 * that currently track complaints (COMPLAINTS_OPCOS); drilled into an OpCo or
 * agent it behaves exactly like entitiesFor.
 */
function complaintsEntitiesFor(f: Filters): string[] {
    if (f.agent || f.opco) return entitiesFor(f);
    return COMPLAINTS_OPCOS.flatMap((o) => AGENTS_BY_OPCO[o] ?? []);
}

const anchorMonth = (f: Filters): string => f.month ?? LATEST;

function windowMonths(anchor: string, count: number): string[] {
    const i = MONTH_INDEX.get(anchor) ?? MONTHS.length - 1;
    return MONTHS.slice(Math.max(0, i - count + 1), i + 1);
}

function shiftMonth(anchor: string, back: number): string {
    const i = MONTH_INDEX.get(anchor) ?? MONTHS.length - 1;
    return MONTHS[clamp(i - back, 0, MONTHS.length - 1)];
}

/* --------------------------- selectors --------------------------- */

export function summary(f: Filters): Map<number, number | null> {
    return aggregate(entitiesFor(f), anchorMonth(f), f.source).kpi;
}

export function rolling3moAvg(f: Filters, monthsBack: number): Map<number, number | null> {
    // No genuine window that far back (data doesn't reach it) → return nulls rather
    // than clamping to the earliest month, which would make a bogus YoY comparison.
    const anchorIdx = MONTH_INDEX.get(anchorMonth(f)) ?? MONTHS.length - 1;
    if (anchorIdx - monthsBack < 0) return new Map(KPI_IDS.map((id) => [id, null]));
    const window = windowMonths(shiftMonth(anchorMonth(f), monthsBack), 3);
    const agents = entitiesFor(f);
    const sums = new Map<number, number>();
    const counts = new Map<number, number>();
    for (const month of window) {
        const agg = aggregate(agents, month, f.source);
        for (const id of KPI_IDS) {
            const v = agg.kpi.get(id);
            if (v == null) continue;
            sums.set(id, (sums.get(id) ?? 0) + v);
            counts.set(id, (counts.get(id) ?? 0) + 1);
        }
    }
    const out = new Map<number, number | null>();
    for (const id of KPI_IDS) {
        const c = counts.get(id) ?? 0;
        out.set(id, c > 0 ? (sums.get(id) as number) / c : null);
    }
    return out;
}

export function trend(f: Filters): TrendPoint[] {
    const agents = entitiesFor(f);
    const out: TrendPoint[] = [];
    for (const month of windowMonths(anchorMonth(f), 12)) {
        const agg = aggregate(agents, month, f.source);
        for (const id of KPI_IDS) out.push({ kpiId: id, date: month, value: agg.kpi.get(id) ?? null });
    }
    return out;
}

export function flowTrend(f: Filters, key: FlowKey): SeriesPoint[] {
    const agents = entitiesFor(f);
    return windowMonths(anchorMonth(f), 12).map((month) => ({
        date: month,
        value: aggregate(agents, month, f.source).flow[key],
    }));
}

/** One month of case volumes: the backlog either side and the flows in between. */
export interface VolumePoint {
    date: string;
    openStart: number;
    opened: number;
    closed: number;
    reopened: number;
    openEnd: number;
}

/**
 * All five case-volume counts per month for the Ticket volumes tab: the 12 months
 * ending at the selected month, plus the month before so the first month has a
 * month-on-month comparison (`count` + 1 points, oldest first).
 */
export function volumeTrend(f: Filters, count = 12): VolumePoint[] {
    const agents = entitiesFor(f);
    return windowMonths(anchorMonth(f), count + 1).map((month) => {
        const { openStart, opened, closed, reopened, openEnd } = aggregate(agents, month, f.source).flow;
        return { date: month, openStart, opened, closed, reopened, openEnd };
    });
}

/**
 * Child filter contexts for the breakdown toggle: OpCos at the Odevo level, or
 * managing agents when an OpCo is selected. Empty at the agent level (nothing
 * below it to split into).
 */
function childContexts(f: Filters): { label: string; filters: Filters }[] {
    if (f.agent) return [];
    if (f.opco) return (AGENTS_BY_OPCO[f.opco] ?? []).map((a) => ({ label: a, filters: { ...f, agent: a } }));
    return OPCOS.map((o) => ({ label: o, filters: { ...f, opco: o } }));
}

/** Per-child KPI trend — one series per OpCo (Odevo level) or managing agent (OpCo level). */
export function trendBreakdown(f: Filters): BreakdownTrend[] {
    return childContexts(f).map((c) => ({ label: c.label, points: trend(c.filters) }));
}

/** Per-child case-flow trend — one series per OpCo (Odevo level) or managing agent (OpCo level). */
export function flowTrendBreakdown(f: Filters, key: FlowKey): BreakdownSeries[] {
    return childContexts(f).map((c) => ({ label: c.label, points: flowTrend(c.filters, key) }));
}

/**
 * Child filter contexts for the "By source" breakdown: one per consolidated Case
 * Source present for the scope. Model-only scopes with no per-source split (R&R)
 * collapse to a single "All" context (the group-everything-under-all case).
 */
function sourceContexts(f: Filters): { label: string; filters: Filters }[] {
    const present = sourcesForOpco(f.opco);
    if (present.length === 0) return [{ label: "All", filters: { ...f, source: null } }];
    return present.map((s) => ({ label: s, filters: { ...f, source: s } }));
}

/** Per-source KPI trend — one series per consolidated Case Source (or "All" for R&R). */
export function trendBreakdownBySource(f: Filters): BreakdownTrend[] {
    return sourceContexts(f).map((c) => ({ label: c.label, points: trend(c.filters) }));
}

/** Per-source case-flow trend — one series per consolidated Case Source (or "All" for R&R). */
export function flowTrendBreakdownBySource(f: Filters, key: FlowKey): BreakdownSeries[] {
    return sourceContexts(f).map((c) => ({ label: c.label, points: flowTrend(c.filters, key) }));
}

function toRow(label: string, agg: Agg): ScorecardRow {
    const values: Record<number, number | null> = {};
    for (const id of KPI_IDS) values[id] = agg.kpi.get(id) ?? null;
    const flow: Record<FlowKey, number | null> = { ...agg.flow };
    return { label, values, flow };
}

export function scorecard(f: Filters): ScorecardRow[] {
    const month = anchorMonth(f);
    if (f.agent) {
        // Month level: one row per month for the selected agent.
        return MONTHS.map((m) => toRow(m, aggregate([f.agent as string], m, f.source)));
    }
    if (f.opco) {
        // Agent level: one row per managing agent in the OpCo.
        return (AGENTS_BY_OPCO[f.opco] ?? []).map((agent) => toRow(agent, aggregate([agent], month, f.source)));
    }
    // OpCo level: one row per OpCo.
    return OPCOS.map((opco) => toRow(opco, aggregate(AGENTS_BY_OPCO[opco] ?? [], month, f.source)));
}

/**
 * Scorecard rows broken down by consolidated Case Source for the current scope
 * (one row per source; R&R collapses to a single "All" row). Shows all sources
 * regardless of the Case Source dropdown — it's the complement to it.
 */
export function scorecardBySource(f: Filters): ScorecardRow[] {
    const month = anchorMonth(f);
    const agents = entitiesFor(f);
    return sourceContexts(f).map((c) => toRow(c.label, aggregate(agents, month, c.filters.source)));
}

export function options(): OpcoAgent[] {
    return ALL_AGENTS.map((agent) => ({ opco: AGENT_TO_OPCO.get(agent) ?? AGENT_OPCO[agent] ?? "", agent })).sort(
        (a, b) => a.opco.localeCompare(b.opco) || a.agent.localeCompare(b.agent),
    );
}

/** Consolidated "Case Source" labels shown in the dropdown (mapped sources only). */
export function sources(): string[] {
    return [...SOURCES];
}

/**
 * Consolidated Case Source labels available for a given OpCo. OpCos whose data
 * comes from the live model (e.g. R&R via Dynamics) have only SOURCE_TOTAL rows
 * → returns [] so the Case Source dropdown is hidden for them.
 */
export function sourcesForOpco(opco: string | null): string[] {
    if (!opco) return [...SOURCES];
    const agents = new Set(AGENTS_BY_OPCO[opco] ?? []);
    const set = new Set<string>();
    for (const r of ACTIVE_ROWS) {
        if (!agents.has(r.agent)) continue;
        const mapped = SOURCE_FILTER_MAP[r.source];
        if (mapped) set.add(mapped);
    }
    // Keep the consolidated display order; drop labels with no rows for this OpCo.
    return SOURCES.filter((s) => set.has(s));
}

export function months(): string[] {
    return [...MONTHS];
}

/**
 * Raw complaint/opened sums for the current scope + anchor month, split out so
 * the Complaints KPI can substitute Vegner's complaints with the live Lovable
 * figure: merged = scopeComplaints − vegnerComplaints + lovableVegnerComplaints.
 */
export function complaintsParts(f: Filters): {
    scopeComplaints: number;
    scopeOpened: number;
    vegnerComplaints: number;
} {
    const month = anchorMonth(f);
    let scopeComplaints = 0;
    let scopeOpened = 0;
    let vegnerComplaints = 0;
    for (const agent of complaintsEntitiesFor(f)) {
        const rows = ROWS_BY_KEY.get(`${agent}|${month}`);
        if (!rows) continue;
        const isVegner = AGENT_OPCO[agent] === "Vegner";
        for (const r of rows) {
            if (!sourceIncluded(r.source, f.source)) continue;
            scopeComplaints += r.complaints;
            scopeOpened += r.opened;
            if (isVegner) vegnerComplaints += r.complaints;
        }
    }
    return { scopeComplaints, scopeOpened, vegnerComplaints };
}

export interface ComplaintsMonthPart {
    month: string;
    scopeComplaints: number;
    vegnerComplaints: number;
    scopeOpened: number;
}

/**
 * Per-month complaint/opened parts over the 12-month trend window (the series
 * form of complaintsParts) so the Complaints trend/breakdown can swap Vegner's
 * snapshot figure for the live Lovable one per month:
 *   value = (scopeComplaints − vegnerComplaints + lovable) / scopeOpened
 */
function monthComplaintsParts(f: Filters, month: string): ComplaintsMonthPart {
    let scopeComplaints = 0;
    let vegnerComplaints = 0;
    let scopeOpened = 0;
    for (const agent of complaintsEntitiesFor(f)) {
        const rows = ROWS_BY_KEY.get(`${agent}|${month}`);
        if (!rows) continue;
        const isVegner = AGENT_OPCO[agent] === "Vegner";
        for (const r of rows) {
            if (!sourceIncluded(r.source, f.source)) continue;
            scopeComplaints += r.complaints;
            scopeOpened += r.opened;
            if (isVegner) vegnerComplaints += r.complaints;
        }
    }
    return { month, scopeComplaints, vegnerComplaints, scopeOpened };
}

export function complaintsPartsSeries(f: Filters): ComplaintsMonthPart[] {
    return windowMonths(anchorMonth(f), 12).map((month) => monthComplaintsParts(f, month));
}

/**
 * 3-month complaint parts ending `monthsBack` months before the anchor — the YoY
 * window for the Complaints KPI. Returns null when the data doesn't reach that far
 * back (no genuine prior-year window), so YoY shows "no YoY data" instead of a
 * comparison clamped to the earliest month.
 */
export function complaintsParts3mo(f: Filters, monthsBack: number): ComplaintsMonthPart[] | null {
    const i = MONTH_INDEX.get(anchorMonth(f)) ?? MONTHS.length - 1;
    if (i - monthsBack < 0) return null;
    return windowMonths(MONTHS[i - monthsBack], 3).map((month) => monthComplaintsParts(f, month));
}

/**
 * Per-child complaint parts for the breakdown toggle — one entry per OpCo (Odevo
 * level) or managing agent (OpCo level), each a 12-month ComplaintsMonthPart[].
 */
export function complaintsPartsBreakdown(f: Filters): { label: string; parts: ComplaintsMonthPart[] }[] {
    // At the Odevo level, split only into the OpCos that currently track complaints
    // (matching the restricted aggregate); drilled-in levels split as usual.
    const children =
        !f.agent && !f.opco
            ? COMPLAINTS_OPCOS.map((o) => ({ label: o, filters: { ...f, opco: o } }))
            : childContexts(f);
    return children.map((c) => ({ label: c.label, parts: complaintsPartsSeries(c.filters) }));
}

/**
 * Cases opened per OpCo per month (all agents, all sources) — the denominator
 * for the AI tab's "AI Suggestion Rate". Shape: { [opco]: { [month]: opened } }.
 */
export function openedByOpcoMonth(): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {};
    for (const opco of OPCOS) {
        out[opco] = {};
        for (const m of MONTHS) {
            out[opco][m] = aggregate(AGENTS_BY_OPCO[opco] ?? [], m, null).flow.opened;
        }
    }
    return out;
}

/**
 * Cases opened per managing agent per month — the agent-grain denominator for the
 * AI tab's Suggestion Rate (so it works when drilled into an OpCo/agent).
 * Shape: { [agent]: { [month]: opened } }.
 */
export function openedByAgentMonth(): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {};
    for (const agent of ALL_AGENTS) {
        out[agent] = {};
        for (const m of MONTHS) {
            out[agent][m] = aggregate([agent], m, null).flow.opened;
        }
    }
    return out;
}
