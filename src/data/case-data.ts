//-----------------------------------------------------------------------
// Data-source facade. Each hook returns the same { data, isLoading, error }
// shape regardless of DATA_SOURCE:
//   - "fabric": runs the DAX query/parse over the semantic model (useDax).
//   - "live":   computes from the selectors, backed by rows the live layer
//               fetches from the semantic models and installs via setActiveRows.
//
// Hooks are called unconditionally; in the live/selector path the Fabric query
// passed to useDax is "" so useDax never touches Fabric directly.
//-----------------------------------------------------------------------

import { useMemo } from "react";
import { DATA_SOURCE } from "@/data-source";
import { useDax, type DaxResult } from "@/hooks/use-dax";
import * as q from "@/queries/case-management";
import * as snap from "@/snapshot/selectors";
import type {
    BreakdownSeries,
    BreakdownTrend,
    Filters,
    FlowKey,
    OpcoAgent,
    ScorecardRow,
    SeriesPoint,
    TrendPoint,
} from "@/queries/case-management";

// The live path computes through the selectors (rows are installed via
// setActiveRows); only the legacy "fabric" path uses direct DAX.
const SNAP = DATA_SOURCE !== "fabric";

function wrap<T>(data: T | undefined): DaxResult<T> {
    return { data, isLoading: false, error: undefined };
}

/**
 * The signed-in viewer's UPN, from USERPRINCIPALNAME() evaluated as that viewer.
 * Always queried, whatever DATA_SOURCE is: access (lib/access.ts) depends on it,
 * so it must never fall back to a fixed identity. The ?mock preview gets a
 * stand-in user from mock-dax.
 */
export function useUpn(): DaxResult<string | null> {
    return useDax(q.upnQuery, q.parseUpn);
}

export function useSummary(f: Filters): DaxResult<Map<number, number | null>> {
    const fab = useDax(SNAP ? "" : q.summaryQuery(f), q.parseSummary);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP ? snap.summary(f) : undefined), [f]);
    return SNAP ? wrap(data) : fab;
}

export function useRolling3mo(f: Filters, monthsBack: number): DaxResult<Map<number, number | null>> {
    const fab = useDax(SNAP ? "" : q.rolling3moAvgQuery(f, monthsBack), q.parseSummary);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP ? snap.rolling3moAvg(f, monthsBack) : undefined), [f, monthsBack]);
    return SNAP ? wrap(data) : fab;
}

/** Monthly KPI trend. Pass null (e.g. no comparison parent) for an empty result. */
export function useTrend(f: Filters | null): DaxResult<TrendPoint[]> {
    const fab = useDax(SNAP || !f ? "" : q.trendQuery(f), q.parseTrend);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.trend(f) : undefined), [f]);
    return SNAP ? wrap(data) : fab;
}

export function useScorecard(f: Filters): DaxResult<ScorecardRow[]> {
    const fab = useDax(SNAP ? "" : q.scorecardQuery(f), q.parseScorecard);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP ? snap.scorecard(f) : undefined), [f]);
    return SNAP ? wrap(data) : fab;
}

/** Monthly case-flow count. Pass null filters/key for an empty result. */
export function useFlowTrend(f: Filters | null, key: FlowKey | null): DaxResult<SeriesPoint[]> {
    const active = !!(f && key);
    const fab = useDax(SNAP || !active ? "" : q.flowTrendQuery(f as Filters, key as FlowKey), q.parseSeries);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && active ? snap.flowTrend(f as Filters, key as FlowKey) : undefined), [f, key]);
    return SNAP ? wrap(data) : fab;
}

/**
 * All five case-volume counts per month (Ticket volumes tab): 12 months ending at
 * the selected month plus the month before, for month-on-month changes. Pass null
 * to skip. Live/snapshot only — the legacy Fabric path returns an empty list.
 */
export function useVolumeTrend(f: Filters | null): DaxResult<snap.VolumePoint[]> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (f ? (SNAP ? snap.volumeTrend(f) : []) : undefined), [f]);
    return wrap(data);
}

/** Per-child KPI trend (one line per OpCo or managing agent). Pass null to skip. */
export function useTrendBreakdown(f: Filters | null): DaxResult<BreakdownTrend[]> {
    const fab = useDax(SNAP || !f ? "" : q.trendBreakdownQuery(f), q.parseTrendBreakdown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.trendBreakdown(f) : undefined), [f]);
    return SNAP ? wrap(data) : fab;
}

/** Per-child case-flow trend (one line per OpCo or managing agent). Pass null filters/key to skip. */
export function useFlowTrendBreakdown(f: Filters | null, key: FlowKey | null): DaxResult<BreakdownSeries[]> {
    const active = !!(f && key);
    const fab = useDax(
        SNAP || !active ? "" : q.flowTrendBreakdownQuery(f as Filters, key as FlowKey),
        q.parseSeriesBreakdown,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(
        () => (SNAP && active ? snap.flowTrendBreakdown(f as Filters, key as FlowKey) : undefined),
        [f, key],
    );
    return SNAP ? wrap(data) : fab;
}

/** Per-source KPI trend (one line per consolidated Case Source). Snapshot only. */
export function useTrendBreakdownBySource(f: Filters | null): DaxResult<BreakdownTrend[]> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.trendBreakdownBySource(f) : undefined), [f]);
    return wrap(data);
}

/** Per-source case-flow trend (one line per consolidated Case Source). Snapshot only. */
export function useFlowTrendBreakdownBySource(
    f: Filters | null,
    key: FlowKey | null,
): DaxResult<BreakdownSeries[]> {
    const active = !!(f && key);
    const data = useMemo(
        // eslint-disable-next-line react-hooks/exhaustive-deps
        () => (SNAP && active ? snap.flowTrendBreakdownBySource(f as Filters, key as FlowKey) : undefined),
        [f, key],
    );
    return wrap(data);
}

/** Scorecard broken down by consolidated Case Source for the scope. Snapshot only. */
export function useScorecardBySource(f: Filters | null): DaxResult<ScorecardRow[]> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.scorecardBySource(f) : undefined), [f]);
    return wrap(data);
}

export function useOptions(): DaxResult<OpcoAgent[]> {
    const fab = useDax(SNAP ? "" : q.optionsQuery, q.parseOptions);
    const data = useMemo(() => (SNAP ? snap.options() : undefined), []);
    if (SNAP) return wrap(data);
    // Fabric returns OpCo names only (no agent dimension) → pair with empty agent.
    return {
        data: fab.data?.map((opco) => ({ opco, agent: "" })),
        isLoading: fab.isLoading,
        error: fab.error,
    };
}

export function useMonths(): DaxResult<string[]> {
    const fab = useDax(SNAP ? "" : q.monthsQuery(), q.parseMonths);
    const data = useMemo(() => (SNAP ? snap.months() : undefined), []);
    return SNAP ? wrap(data) : fab;
}

/** Selectable task sources for the selected OpCo (snapshot only; empty for
 *  model-sourced OpCos like R&R, so the Case Source dropdown hides for them). */
export function useSources(opco: string | null): DaxResult<string[]> {
    const data = useMemo(() => (SNAP ? snap.sourcesForOpco(opco) : []), [opco]);
    return wrap(data);
}

/**
 * Cases opened per OpCo per month — the denominator for the AI tab's "AI
 * Suggestion Rate". Snapshot only for now; a Fabric build would add a DAX query.
 */
export function useTicketOpenedByOpcoMonth(): DaxResult<Record<string, Record<string, number>>> {
    const data = useMemo(() => (SNAP ? snap.openedByOpcoMonth() : undefined), []);
    return wrap(data);
}

/** Cases opened per managing agent per month — agent-grain Suggestion Rate denominator. */
export function useTicketOpenedByAgentMonth(): DaxResult<Record<string, Record<string, number>>> {
    const data = useMemo(() => (SNAP ? snap.openedByAgentMonth() : undefined), []);
    return wrap(data);
}

/** Raw complaint/opened sums for the scope — lets the Complaints KPI merge in Lovable's Vegner figure. */
export function useComplaintsParts(
    f: Filters,
): DaxResult<{ scopeComplaints: number; scopeOpened: number; vegnerComplaints: number }> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP ? snap.complaintsParts(f) : undefined), [f]);
    return wrap(data);
}

/** Per-month complaint parts over the trend window — lets the Complaints trend/
 *  comparison lines merge in Lovable's Vegner figure. Null scope → no data. */
export function useComplaintsPartsSeries(f: Filters | null): DaxResult<snap.ComplaintsMonthPart[]> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.complaintsPartsSeries(f) : undefined), [f]);
    return wrap(data);
}

/** Per-child complaint parts for the breakdown toggle. Null scope → no data. */
export function useComplaintsPartsBreakdown(
    f: Filters | null,
): DaxResult<{ label: string; parts: snap.ComplaintsMonthPart[] }[]> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.complaintsPartsBreakdown(f) : undefined), [f]);
    return wrap(data);
}

/** 3-month complaint parts for the YoY window (monthsBack back from the anchor).
 *  data === null means no genuine prior window (→ no YoY); undefined means not computed. */
export function useComplaintsParts3mo(
    f: Filters | null,
    monthsBack: number,
): DaxResult<snap.ComplaintsMonthPart[] | null> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const data = useMemo(() => (SNAP && f ? snap.complaintsParts3mo(f, monthsBack) : undefined), [f, monthsBack]);
    return wrap(data);
}
