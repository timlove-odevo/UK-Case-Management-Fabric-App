//-----------------------------------------------------------------------
// Case Management KPIs dashboard. Runs the SM_UK_CaseMgt semantic-model
// queries, holds the shared filter + selected-metric state, and composes the
// KPI cards, monthly trend chart, drill-down scorecard, and the case-flow row.
//
// Visibility is scoped by the signed-in user's email domain (see lib/access):
// internal (@odevo) users see everything; an OpCo domain is locked to its
// OpCo; unrecognised domains see nothing. This is a UI control, not RLS.
//
// Hierarchy is OpCo → Month (the model has no managing-agent dimension).
//-----------------------------------------------------------------------

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Moon, Sun, ShieldAlert, Clock } from "lucide-react";
import { useAppTheme } from "@/hooks/use-theme";
import {
    useUpn,
    useSummary,
    useRolling3mo,
    useTrend,
    useTrendBreakdown,
    useTrendBreakdownBySource,
    useScorecard,
    useScorecardBySource,
    useOptions,
    useMonths,
    useSources,
    useFlowTrend,
    useVolumeTrend,
    useFlowTrendBreakdown,
    useFlowTrendBreakdownBySource,
    useComplaintsParts,
    useComplaintsPartsSeries,
    useComplaintsPartsBreakdown,
    useComplaintsParts3mo,
    useTicketOpenedByOpcoMonth,
    useTicketOpenedByAgentMonth,
} from "@/data/case-data";
import { useLovableComplaints } from "@/lovable/complaints";
import { AGENT_OPCO } from "@/snapshot/mapping";
import type { ComplaintsMonthPart } from "@/snapshot/selectors";
import { cn, formatMonth } from "@/lib/utils";
import { KPIS, KPI_BY_ID, KPI1_90D, RES_90D_KPI_ID, formatTarget, type KpiMeta } from "@/lib/kpi";
import { resolveAccess } from "@/lib/access";
import { DATA_SOURCE } from "@/data-source";
import * as q from "@/queries/case-management";
import type {
    BreakdownTrend,
    Filters,
    FlowKey,
    ScorecardRow,
    SeriesPoint,
    TrendPoint,
} from "@/queries/case-management";
import { FilterBar } from "@/components/filter-bar";
import { KpiCards } from "@/components/kpi-cards";
import { TrendChart } from "@/components/trend-chart";
import { VolumeOverview, type VolumeBreakdown, type VolumeKey } from "@/components/volumes";
import { Scorecard } from "@/components/scorecard";
import { AiStatsBody } from "@/components/ai-stats";
import { DataSourceBar } from "@/components/data-source-bar";
import { RefreshButton } from "@/components/refresh-button";
import { activeSources, type SourceId } from "@/lib/data-sources";
import { Card, CardTitle, Skeleton } from "@/components/ui";

/** What the monthly trend graph plots: a KPI value or a case-flow count. */
type TrendMetric = { kind: "kpi"; kpiId: number } | { kind: "flow"; key: FlowKey };

/** The top-level dashboard tabs: Ticket KPIs ("data"), Ticket volumes, AI statistics. */
type TabId = "data" | "volumes" | "ai";

//----------------------------------------------------------------------------
// Avg Resolution Days: "All" vs "90d raised". The selectors compute both (KPI 1
// and RES_90D_KPI_ID); in 90d mode the 90-day values are swapped in under id 1,
// so the card, YoY, trend, breakdowns and scorecards all follow one toggle.
//----------------------------------------------------------------------------
type ResMode = "all" | "90d";
type Res<T> = { data: T | undefined; isLoading: boolean; error: Error | undefined };

const swapKpiMap = (m: Map<number, number | null>) =>
    new Map(m).set(1, m.get(RES_90D_KPI_ID) ?? null);
const swapPoints = (pts: TrendPoint[]) =>
    pts.filter((p) => p.kpiId !== 1).map((p) => (p.kpiId === RES_90D_KPI_ID ? { ...p, kpiId: 1 } : p));
const swapBreakdown = (s: BreakdownTrend[]) => s.map((x) => ({ ...x, points: swapPoints(x.points) }));
const swapRows = (rows: ScorecardRow[]) =>
    rows.map((r) => ({ ...r, values: { ...r.values, 1: r.values[RES_90D_KPI_ID] ?? null } }));

/** `res` with `swap` applied to its data when the 90d mode is on. */
function useResSwap<T>(res: Res<T>, on: boolean, swap: (d: T) => T): Res<T> {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return useMemo(() => (on && res.data !== undefined ? { ...res, data: swap(res.data) } : res), [res.data, res.isLoading, res.error, on]);
}

/** The All / 90d raised switch shown on the Avg Resolution Days card. */
function ResModeToggle({ mode, onChange }: { mode: ResMode; onChange: (m: ResMode) => void }) {
    const opts: { key: ResMode; label: string; title: string }[] = [
        { key: "all", label: "All", title: "All cases closed in the period" },
        { key: "90d", label: "90d", title: "Only cases raised in the last 90 days" },
    ];
    // Sized like the card's Target / Lagging pills, but styled as a control so it
    // doesn't read as another label: a primary-coloured outline (a ring, so it adds
    // no height), primary text, and a hover fill on the unselected option.
    return (
        <span
            role="group"
            aria-label="Resolution days basis"
            className="inline-flex items-center rounded-full bg-card ring-1 ring-inset ring-primary/60"
            // Clicks here change the basis, not the selected card.
            onClick={(e) => e.stopPropagation()}
        >
            {opts.map((o) => (
                <button
                    key={o.key}
                    type="button"
                    title={o.title}
                    aria-pressed={mode === o.key}
                    onClick={() => onChange(o.key)}
                    // Plain join, not cn(): tailwind-merge reads the custom `text-100`
                    // size as a colour and would drop it in favour of the colour class.
                    className={[
                        "cursor-pointer rounded-full px-s py-[1px] text-100 font-semibold uppercase tracking-wide transition-colors",
                        "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        mode === o.key
                            ? "bg-primary text-primary-foreground"
                            : "text-primary hover:bg-primary/10",
                    ].join(" ")}
                >
                    {o.label}
                </button>
            ))}
        </span>
    );
}

export function Dashboard() {
    const { isDark, toggleTheme } = useAppTheme();
    const [filters, setFilters] = useState<Filters>(q.EMPTY_FILTERS);
    const [metric, setMetric] = useState<TrendMetric>({ kind: "kpi", kpiId: 1 });
    const [breakdownMode, setBreakdownMode] = useState<"combined" | "entity" | "source">("combined");
    const [volMode, setVolMode] = useState<"combined" | "entity" | "source">("combined");
    const [volMetric, setVolMetric] = useState<VolumeKey>("opened");
    const [tab, setTab] = useState<TabId>("data");
    const [aiLoading, setAiLoading] = useState(false);
    const [resMode, setResMode] = useState<ResMode>("all");
    const res90 = resMode === "90d";
    /** KPI metadata as currently displayed (Avg Resolution Days follows the toggle). */
    const metaFor = (id: number): KpiMeta => (id === 1 && res90 ? KPI1_90D : KPI_BY_ID[id]);
    const kpiMetaOverrides = useMemo(
        () => (res90 ? new Map<number, KpiMeta>([[1, KPI1_90D]]) : undefined),
        [res90],
    );
    const selectedKpiId = metric.kind === "kpi" ? metric.kpiId : -1;
    const selectedFlowKey = metric.kind === "flow" ? metric.key : null;

    // Who's viewing, and what they're allowed to see.
    const upn = useUpn();
    const access = useMemo(() => resolveAccess(upn.data), [upn.data]);
    const allowedOpcos = access.kind === "opcos" ? access.opcos : null;
    const singleOpco = allowedOpcos && allowedOpcos.length === 1 ? allowedOpcos[0] : null;
    const multiOpco = !!allowedOpcos && allowedOpcos.length > 1;
    const restricted = allowedOpcos != null;
    const lockedOpco = singleOpco; // single-OpCo domains hide the picker entirely

    // Restricted users always have one of their allowed OpCos selected.
    useEffect(() => {
        if (allowedOpcos && (filters.opco == null || !allowedOpcos.includes(filters.opco))) {
            setFilters((f) => ({ ...f, opco: allowedOpcos[0] }));
        }
    }, [allowedOpcos, filters.opco]);

    const summary = useResSwap(useSummary(filters), res90, swapKpiMap);
    // YoY: 3-month value ending at the selected month vs the same window a year ago.
    // Returns null when there's no genuine prior-year window (yoyByKpi built below,
    // after the Lovable adjustment, so Complaints YoY can use the merged figure).
    const current3mo = useResSwap(useRolling3mo(filters, 0), res90, swapKpiMap);
    const prior3mo = useResSwap(useRolling3mo(filters, 12), res90, swapKpiMap);
    // Complaints (KPI 2) YoY windows — adjusted with Lovable like the card/graphs.
    const complaints3moCur = useComplaintsParts3mo(tab === "data" ? filters : null, 0);
    const complaints3moPrior = useComplaintsParts3mo(tab === "data" ? filters : null, 12);

    const trend = useResSwap(useTrend(filters), res90, swapPoints);
    // All five case-volume counts per month, for the Ticket volumes tab.
    const volumeTrend = useVolumeTrend(tab === "volumes" ? filters : null);
    const scorecard = useResSwap(useScorecard(filters), res90, swapRows);
    // Second scorecard shown at the OpCo level: the KPIs broken down by Case Source.
    const atOpcoLevel = !!filters.opco && !filters.agent;
    const sourceScorecard = useResSwap(
        useScorecardBySource(tab === "data" && atOpcoLevel ? filters : null),
        res90,
        swapRows,
    );
    const options = useOptions();
    const months = useMonths();
    const sources = useSources(filters.opco);
    // Opened-per-entity denominators for Lovable complaint rates (Vegner breakdown).
    const openedByOpco = useTicketOpenedByOpcoMonth();
    const openedByAgent = useTicketOpenedByAgentMonth();

    // Number of managing agents under the selected OpCo (comparison-line gate).
    const opcoAgentCount = filters.opco
        ? (options.data ?? []).filter((o) => o.opco === filters.opco && o.agent).length
        : 0;

    // Parent context for the trend comparison line: the OpCo average when drilled
    // into an agent (if that OpCo has >1 agent), else the All-OpCos average when
    // viewing an OpCo.
    const parent = useMemo<{ filters: Filters; label: string } | null>(() => {
        if (filters.agent) {
            return opcoAgentCount > 1
                ? { filters: { opco: filters.opco, agent: null, month: filters.month, source: filters.source }, label: filters.opco ?? "OpCo" }
                : null;
        }
        if (filters.opco) {
            return { filters: { opco: null, agent: null, month: filters.month, source: filters.source }, label: "All OpCos" };
        }
        return null;
    }, [filters.agent, filters.opco, filters.month, filters.source, opcoAgentCount]);
    const hasParent = parent != null;

    const comparison = useResSwap(useTrend(parent ? parent.filters : null), res90, swapPoints);
    const flowTrend = useFlowTrend(selectedFlowKey ? filters : null, selectedFlowKey);
    const flowComparison = useFlowTrend(selectedFlowKey && parent ? parent.filters : null, selectedFlowKey);

    // Breakdown toggle on the trend graph: Combined, By <entity>, or By source.
    //  • entity: one line per child element — OpCos at the Odevo level, managing
    //    agents at the OpCo level. Not at the agent level, nor at the OpCo level
    //    under Fabric (no managing-agent dim).
    //  • source: one line per consolidated Case Source (selector/live path only,
    //    whenever an OpCo is selected; R&R has no split → a single "All" line).
    const breakdownNoun: string | null =
        DATA_SOURCE !== "fabric"
            ? filters.agent
                ? null
                : filters.opco
                  ? "managing agent"
                  : "OpCo"
            : filters.opco
              ? null
              : "OpCo";
    const entityAvailable =
        breakdownNoun != null &&
        (DATA_SOURCE !== "fabric" ? (filters.opco ? opcoAgentCount > 1 : true) : true);
    const sourceAvailable = DATA_SOURCE !== "fabric" && !!filters.opco;
    // Reset to Combined whenever the active breakdown stops being available.
    useEffect(() => {
        if (breakdownMode === "entity" && !entityAvailable) setBreakdownMode("combined");
        if (breakdownMode === "source" && !sourceAvailable) setBreakdownMode("combined");
        if (volMode === "entity" && !entityAvailable) setVolMode("combined");
        if (volMode === "source" && !sourceAvailable) setVolMode("combined");
    }, [breakdownMode, volMode, entityAvailable, sourceAvailable]);
    const entityActive = breakdownMode === "entity" && entityAvailable;
    const sourceActive = breakdownMode === "source" && sourceAvailable;
    const breakdownOptions = useMemo(
        () => [
            { key: "combined", label: "Combined" },
            ...(entityAvailable ? [{ key: "entity", label: `By ${breakdownNoun}` }] : []),
            ...(sourceAvailable ? [{ key: "source", label: "By source" }] : []),
        ],
        [entityAvailable, sourceAvailable, breakdownNoun],
    );

    // Ticket volumes chart: its own breakdown mode, plus the figure being broken down.
    const volEntityActive = tab === "volumes" && volMode === "entity" && entityAvailable;
    const volSourceActive = tab === "volumes" && volMode === "source" && sourceAvailable;
    const volEntity = useFlowTrendBreakdown(volEntityActive ? filters : null, volMetric);
    const volSource = useFlowTrendBreakdownBySource(volSourceActive ? filters : null, volMetric);
    const volSplit = volSourceActive ? volSource : volEntity;
    const volBreakdown: VolumeBreakdown = {
        options: breakdownOptions,
        mode: volEntityActive || volSourceActive ? volMode : "combined",
        onMode: (k) => setVolMode(k as "combined" | "entity" | "source"),
        metric: volMetric,
        onMetric: setVolMetric,
        series: volEntityActive || volSourceActive ? volSplit.data : undefined,
        isLoading: volSplit.isLoading,
        error: volSplit.error,
    };

    const trendBreakdown = useResSwap(useTrendBreakdown(entityActive ? filters : null), res90, swapBreakdown);
    const flowBreakdown = useFlowTrendBreakdown(entityActive && selectedFlowKey ? filters : null, selectedFlowKey);
    const trendBreakdownSrc = useResSwap(
        useTrendBreakdownBySource(sourceActive ? filters : null),
        res90,
        swapBreakdown,
    );
    const flowBreakdownSrc = useFlowTrendBreakdownBySource(
        sourceActive && selectedFlowKey ? filters : null,
        selectedFlowKey,
    );
    // Per-element series for the selected metric — By <entity>.
    const breakdownSeries = useMemo(() => {
        if (!entityActive) return undefined;
        if (metric.kind === "kpi") {
            return (trendBreakdown.data ?? []).map((s) => ({
                label: s.label,
                points: s.points
                    .filter((p) => p.kpiId === metric.kpiId)
                    .map((p) => ({ date: p.date, value: p.value })),
            }));
        }
        return flowBreakdown.data;
    }, [entityActive, metric, trendBreakdown.data, flowBreakdown.data]);
    // Per-source series for the selected metric — By source (snapshot values).
    const breakdownSeriesSrc = useMemo(() => {
        if (!sourceActive) return undefined;
        if (metric.kind === "kpi") {
            return (trendBreakdownSrc.data ?? []).map((s) => ({
                label: s.label,
                points: s.points
                    .filter((p) => p.kpiId === metric.kpiId)
                    .map((p) => ({ date: p.date, value: p.value })),
            }));
        }
        return flowBreakdownSrc.data;
    }, [sourceActive, metric, trendBreakdownSrc.data, flowBreakdownSrc.data]);
    const splitLoading = sourceActive
        ? metric.kind === "kpi"
            ? trendBreakdownSrc.isLoading
            : flowBreakdownSrc.isLoading
        : metric.kind === "kpi"
          ? trendBreakdown.isLoading
          : flowBreakdown.isLoading;
    const splitError = sourceActive
        ? metric.kind === "kpi"
            ? trendBreakdownSrc.error
            : flowBreakdownSrc.error
        : metric.kind === "kpi"
          ? trendBreakdown.error
          : flowBreakdown.error;

    // Per-month complaint parts for the Complaints (KPI 2) trend/comparison/
    // breakdown, so those graphs can swap Vegner's snapshot figure for Lovable's.
    const isComplaintsMetric = metric.kind === "kpi" && metric.kpiId === 2;
    // Always computed on the Ticket tab (not just when Complaints is the selected
    // metric) so the Complaints card's trend arrow can use the Lovable-adjusted series.
    const complaintsSeries = useComplaintsPartsSeries(tab === "data" ? filters : null);
    const complaintsCompSeries = useComplaintsPartsSeries(
        tab === "data" && isComplaintsMetric && parent ? parent.filters : null,
    );
    const complaintsBreakdown = useComplaintsPartsBreakdown(
        tab === "data" && isComplaintsMetric && entityActive ? filters : null,
    );

    // The selected metric drives what the trend graph plots (a KPI or a count).
    const filterKpi = (rows: TrendPoint[] | undefined, kpiId: number): SeriesPoint[] =>
        (rows ?? []).filter((p) => p.kpiId === kpiId).map((p) => ({ date: p.date, value: p.value }));
    const trendView =
        metric.kind === "kpi"
            ? {
                  title: metaFor(metric.kpiId).name,
                  valueFormat: metaFor(metric.kpiId).format,
                  target: metaFor(metric.kpiId).target as number | null,
                  targetText: formatTarget(metaFor(metric.kpiId)) as string | null,
                  points: trend.data ? filterKpi(trend.data, metric.kpiId) : undefined,
                  comparisonPoints: hasParent ? filterKpi(comparison.data, metric.kpiId) : undefined,
                  isLoading: trend.isLoading,
                  error: trend.error,
              }
            : {
                  title: q.FLOW_BY_KEY[metric.key].name,
                  valueFormat: "#,0",
                  target: null as number | null,
                  targetText: null as string | null,
                  points: flowTrend.data,
                  comparisonPoints: hasParent ? flowComparison.data : undefined,
                  isLoading: flowTrend.isLoading,
                  error: flowTrend.error,
              };

    const level = q.scorecardLevel(filters);

    // A month is always selected; default to the latest one once months load.
    const latestMonth = months.data?.length ? months.data[months.data.length - 1] : null;
    useEffect(() => {
        if (filters.month == null && latestMonth) {
            setFilters((f) => ({ ...f, month: latestMonth }));
        }
    }, [latestMonth, filters.month]);

    // --- Vegner complaints via Lovable (Ticket tab) ---
    // Vegner handle complaints in a Lovable app, so the Complaints KPI for any
    // Vegner-inclusive scope (Vegner or All OpCos) is sourced live from Lovable —
    // with a per-card loading state, and a fall back to the LAST-LOADED value
    // (never the snapshot) if the source is slow or unavailable.
    const anchorMonth = filters.month ?? latestMonth;
    // Vegner-inclusive scope: All OpCos, Vegner, or a Vegner managing agent.
    const agentIsVegner = !!filters.agent && AGENT_OPCO[filters.agent] === "Vegner";
    const lovableScope =
        (!filters.agent && (filters.opco === null || filters.opco === "Vegner")) || agentIsVegner;
    // Fetch across the whole Ticket tab (not just Vegner-inclusive scopes) so the
    // All-OpCos complaints figure is consistent as a main line and as a comparison.
    const lovable = useLovableComplaints(tab === "data");
    const complaints = useComplaintsParts(filters);
    const aiRefreshRef = useRef<() => void>(() => {});

    let complaintsPending: ReadonlySet<number> | undefined;
    let complaintsStale: ReadonlySet<number> | undefined;
    let complaintsUnavailable: ReadonlySet<number> | undefined;
    let complaintsOverride: ReadonlyMap<number, number | null> | undefined;
    if (tab === "data" && lovableScope) {
        if (lovable.isLoading && !lovable.data) {
            complaintsPending = new Set([2]);
        } else if (lovable.data && anchorMonth) {
            // The Lovable figure for the current scope: a single agent, or the
            // Vegner total (mapped agents only) at Vegner / All-OpCos level.
            const lv = filters.agent
                ? (lovable.data.byAgentMonth[filters.agent]?.[anchorMonth] ?? 0)
                : (lovable.data.byMonth[anchorMonth] ?? 0);
            const p = complaints.data;
            const merged =
                p && p.scopeOpened > 0 ? (p.scopeComplaints - p.vegnerComplaints + lv) / p.scopeOpened : null;
            complaintsOverride = new Map([[2, merged]]);
            if (lovable.isStale) complaintsStale = new Set([2]);
        } else {
            // Failed with no last-loaded value → unavailable (NOT the snapshot figure).
            complaintsOverride = new Map([[2, null]]);
            complaintsUnavailable = new Set([2]);
        }
    }

    // Card footnotes. At the Odevo (All OpCos) level the Complaints figure covers
    // only the OpCos tracking complaints (R&R + Vegner), and the 90d-raised
    // resolution figure (Avg Resolution card in 90d mode) only the Dwellant OpCos
    // (SM_UK_CaseMgt has no 90d column).
    const kpiNotes = (() => {
        if (tab !== "data") return undefined;
        const m = new Map<number, string>();
        if (!filters.opco && !filters.agent) {
            m.set(2, "All-OpCos figure covers R&R + Vegner only — other OpCos not yet tracking complaints.");
            if (res90) m.set(1, "90d figure covers the Dwellant OpCos only — not available for R&R.");
        } else if (res90 && filters.opco === "R&R") {
            m.set(1, "Not available for R&R — Dynamics has no 90-day figure.");
        }
        return m.size ? m : undefined;
    })();
    const kpiControls = new Map([[1, <ResModeToggle key="res" mode={resMode} onChange={setResMode} />]]);

    // Override the scorecard's Complaints column (id 2) for Vegner rows with the
    // Lovable figure ÷ snapshot opened, so the managing-agent breakdown matches
    // the card. Vegner complaints live only in Lovable (the snapshot has 0), and
    // unmapped agents → no Lovable data → "—". Operates on raw ISO-month rows.
    const scorecardWithLovable = useMemo(() => {
        const rows = scorecard.data;
        if (!rows || tab !== "data" || !lovable.data || !anchorMonth) return rows;
        const lc = lovable.data;
        const rate = (c: number | undefined, opened: number | undefined): number | null =>
            c != null && opened && opened > 0 ? c / opened : null;
        if (level === "opco") {
            return rows.map((r) =>
                r.label === "Vegner"
                    ? { ...r, values: { ...r.values, 2: rate(lc.byMonth[anchorMonth], openedByOpco.data?.Vegner?.[anchorMonth]) } }
                    : r,
            );
        }
        if (level === "agent" && filters.opco === "Vegner") {
            return rows.map((r) => ({
                ...r,
                values: { ...r.values, 2: rate(lc.byAgentMonth[r.label]?.[anchorMonth], openedByAgent.data?.[r.label]?.[anchorMonth]) },
            }));
        }
        if (level === "month" && agentIsVegner) {
            const agent = filters.agent as string;
            return rows.map((r) => ({
                ...r,
                values: { ...r.values, 2: rate(lc.byAgentMonth[agent]?.[r.label], openedByAgent.data?.[agent]?.[r.label]) },
            }));
        }
        return rows;
    }, [scorecard.data, tab, lovable.data, level, filters.opco, filters.agent, agentIsVegner, anchorMonth, openedByOpco.data, openedByAgent.data]);

    // At month level, the scorecard's label column holds ISO dates — format them.
    const scorecardRows = useMemo(
        () =>
            level === "month" && scorecardWithLovable
                ? scorecardWithLovable.map((r) => ({ ...r, label: formatMonth(r.label) }))
                : scorecardWithLovable,
        [level, scorecardWithLovable],
    );

    // Complaints (KPI 2) graphs: per month, swap Vegner's snapshot complaints for
    // the live Lovable figure — value = (scopeComplaints − vegnerSnapshot + lovable)
    // / scopeOpened. Non-Vegner scopes are unaffected (vegner part + lovable = 0).
    const lcData = lovable.data;
    const lovComplaintsFor = (opco: string | null, agent: string | null, m: string): number => {
        if (!lcData) return 0;
        if (agent) return AGENT_OPCO[agent] === "Vegner" ? (lcData.byAgentMonth[agent]?.[m] ?? 0) : 0;
        if (opco) return opco === "Vegner" ? (lcData.byMonth[m] ?? 0) : 0;
        return lcData.byMonth[m] ?? 0; // All OpCos includes Vegner
    };
    const adjustComplaints = (
        parts: ComplaintsMonthPart[] | undefined,
        opco: string | null,
        agent: string | null,
    ): SeriesPoint[] | undefined => {
        if (!parts) return undefined;
        return parts.map((p) => {
            if (p.scopeOpened <= 0) return { date: p.month, value: null };
            // Without Lovable data, keep the raw snapshot complaints rate.
            if (!lcData) return { date: p.month, value: p.scopeComplaints / p.scopeOpened };
            const num = p.scopeComplaints - p.vegnerComplaints + lovComplaintsFor(opco, agent, p.month);
            return { date: p.month, value: num / p.scopeOpened };
        });
    };
    const trendPoints = isComplaintsMetric
        ? adjustComplaints(complaintsSeries.data, filters.opco, filters.agent)
        : trendView.points;
    const trendComparisonPoints =
        isComplaintsMetric && parent
            ? adjustComplaints(complaintsCompSeries.data, parent.filters.opco, parent.filters.agent)
            : trendView.comparisonPoints;
    // The active breakdown series for the chart. Entity mode swaps in Lovable-adjusted
    // Complaints; source mode uses snapshot values (Lovable has no source split).
    const entityBreakdownSeries =
        isComplaintsMetric && entityActive
            ? (complaintsBreakdown.data ?? []).map((c) => {
                  const [cOpco, cAgent] = filters.opco ? [filters.opco, c.label] : [c.label, null];
                  return { label: c.label, points: adjustComplaints(c.parts, cOpco, cAgent) ?? [] };
              })
            : breakdownSeries;
    const activeBreakdownSeries = sourceActive ? breakdownSeriesSrc : entityBreakdownSeries;
    const breakdownActive = entityActive || sourceActive;

    // Complaints card's trend arrow: use the Lovable-adjusted series, not snapshot.
    const complaintsCardSeries = adjustComplaints(complaintsSeries.data, filters.opco, filters.agent);
    const kpiSeriesOverrides: ReadonlyMap<number, number[]> | undefined = complaintsCardSeries
        ? new Map([[2, complaintsCardSeries.filter((p) => p.value != null).map((p) => p.value as number)]])
        : undefined;

    // YoY per KPI = current 3-month average − the same window a year ago. Complaints
    // (id 2) uses the Lovable-adjusted series (matching the card/graphs); the rest
    // come from the snapshot rolling average. Either side null → "no YoY data".
    const avgOfSeries = (pts: SeriesPoint[] | undefined): number | null => {
        if (!pts) return null;
        let sum = 0;
        let n = 0;
        for (const p of pts) {
            if (p.value != null) {
                sum += p.value;
                n++;
            }
        }
        return n ? sum / n : null;
    };
    const complaintsYoy = (() => {
        const curPts = complaints3moCur.data
            ? adjustComplaints(complaints3moCur.data, filters.opco, filters.agent)
            : undefined;
        const priorPts = complaints3moPrior.data
            ? adjustComplaints(complaints3moPrior.data, filters.opco, filters.agent)
            : undefined;
        const c = avgOfSeries(curPts);
        const p = avgOfSeries(priorPts);
        return c != null && p != null ? c - p : null;
    })();
    const yoyByKpi = useMemo(() => {
        const m = new Map<number, number | null>();
        for (const k of KPIS) {
            if (k.id === 2) {
                m.set(2, complaintsYoy);
                continue;
            }
            const c = current3mo.data?.get(k.id) ?? null;
            const p = prior3mo.data?.get(k.id) ?? null;
            m.set(k.id, c != null && p != null ? c - p : null);
        }
        return m;
    }, [current3mo.data, prior3mo.data, complaintsYoy]);

    // Background refresh (value already shown): small spinner on the card + button.
    const complaintsRefreshing: ReadonlySet<number> | undefined =
        tab === "data" && lovableScope && lovable.isLoading && !!lovable.data ? new Set([2]) : undefined;

    // Shared Refresh button on the tab row: refreshes the active tab's live source.
    const showRefresh = tab === "ai" || (tab === "data" && lovableScope);
    const refreshBusy = tab === "ai" ? aiLoading : lovable.isLoading;
    const onRefresh = () => (tab === "ai" ? aiRefreshRef.current() : lovable.refresh());
    // While refreshing, spin that source's logo in the Data Sources strip.
    const busySources: ReadonlySet<SourceId> | undefined =
        tab === "ai"
            ? (aiLoading ? new Set<SourceId>(["posthog"]) : undefined)
            : lovable.isLoading
              ? new Set<SourceId>(["lovable"])
              : undefined;

    const scopeLabel =
        access.kind === "all" ? "All OpCos" : access.kind === "opcos" ? access.opcos.join(", ") : null;

    const canView = access.kind === "all" || access.kind === "opcos";
    let body: ReactNode;
    if (upn.error) {
        body = <AccessDenied domain="" />;
    } else if (upn.data === undefined) {
        body = <LoadingBody />;
    } else if (access.kind === "none") {
        body = <AccessDenied domain={access.domain} />;
    } else if (allowedOpcos && (filters.opco == null || !allowedOpcos.includes(filters.opco))) {
        body = <LoadingBody />;
    } else {
        // Drill navigation shared by the KPI and volumes tables: OpCos → managing
        // agents → months, with a back button (hidden where access is restricted).
        const toAllOpcos = restricted
            ? undefined
            : {
                  label: "All OpCos",
                  onClick: () => setFilters((f) => ({ ...f, opco: null, agent: null, source: null })),
              };
        const drillNav = {
            entityLabel: level === "opco" ? "OpCo" : level === "agent" ? "Managing Agent" : "Month",
            title:
                level === "agent"
                    ? `Managing agents · ${filters.opco}`
                    : `${filters.agent ?? filters.opco} · monthly`,
            subtitle:
                level === "opco"
                    ? "Click a row to drill into an OpCo's managing agents."
                    : "Click a managing agent to drill into their monthly detail.",
            onDrill:
                level === "opco"
                    ? (label: string) => setFilters((f) => ({ ...f, opco: label, agent: null }))
                    : level === "agent"
                      ? (label: string) => setFilters((f) => ({ ...f, agent: label }))
                      : undefined,
            onBack:
                level === "opco"
                    ? undefined
                    : level === "agent" || !filters.agent
                      ? toAllOpcos
                      : { label: filters.opco ?? "Back", onClick: () => setFilters((f) => ({ ...f, agent: null })) },
        };
        const dataBody = (
            <>
                <KpiCards
                    summary={summary.data}
                    yoyByKpi={yoyByKpi}
                    trend={trend.data}
                    selectedKpiId={selectedKpiId}
                    onSelect={(id) => setMetric({ kind: "kpi", kpiId: id })}
                    isLoading={summary.isLoading}
                    error={summary.error}
                    pendingKpiIds={complaintsPending}
                    staleKpiIds={complaintsStale}
                    refreshingKpiIds={complaintsRefreshing}
                    unavailableKpiIds={complaintsUnavailable}
                    valueOverrides={complaintsOverride}
                    seriesOverrides={kpiSeriesOverrides}
                    notes={kpiNotes}
                    metaOverrides={kpiMetaOverrides}
                    controls={kpiControls}
                />

                <TrendChart
                    title={trendView.title}
                    valueFormat={trendView.valueFormat}
                    target={trendView.target}
                    targetText={trendView.targetText}
                    points={trendPoints}
                    comparisonPoints={trendComparisonPoints}
                    comparisonLabel={parent?.label}
                    currentLabel={parent ? (filters.agent ?? filters.opco ?? undefined) : undefined}
                    breakdownSeries={breakdownActive ? activeBreakdownSeries : undefined}
                    breakdownOptions={breakdownOptions}
                    breakdownMode={breakdownMode}
                    onBreakdownMode={(k) => setBreakdownMode(k as "combined" | "entity" | "source")}
                    selectedMonth={filters.month}
                    onSelectMonth={(month) => {
                        // Always keep a month selected — ignore chart "clear" clicks.
                        if (month) setFilters((f) => ({ ...f, month }));
                    }}
                    isLoading={breakdownActive ? splitLoading : trendView.isLoading}
                    error={breakdownActive ? splitError : trendView.error}
                />

                <Scorecard
                    kpiOverrides={kpiMetaOverrides}
                    rows={scorecardRows}
                    {...drillNav}
                    title={level === "opco" ? "OpCo scorecard" : drillNav.title}
                    subtitle={level === "month" ? "Monthly KPI values for the selected row." : drillNav.subtitle}
                    sortColumnId={
                        level === "month"
                            ? undefined
                            : metric.kind === "kpi"
                              ? `k${metric.kpiId}`
                              : metric.key
                    }
                    sortDirection={
                        metric.kind === "kpi" && metaFor(metric.kpiId).lowerIsBetter ? "asc" : "desc"
                    }
                    isLoading={scorecard.isLoading}
                    error={scorecard.error}
                />

                {/* Second scorecard at the OpCo level: the same KPIs split by Case Source.
                    R&R has no source split, so it shows a single "All" row for now. */}
                {atOpcoLevel ? (
                    <Scorecard
                        kpiOverrides={kpiMetaOverrides}
                        rows={sourceScorecard.data}
                        entityLabel="Case Source"
                        title={`Case sources · ${filters.opco}`}
                        subtitle="The same KPIs broken down by case source for the selected month."
                        // Preserve the consolidated source order (no metric re-sort).
                        isLoading={sourceScorecard.isLoading}
                        error={sourceScorecard.error}
                    />
                ) : null}

            </>
        );
        // Ticket volumes tab: the five case-volume counts period by period, then
        // the same drillable table as the KPI tab, showing volumes instead of KPIs.
        const volumesBody = (
            <>
                <VolumeOverview
                    points={volumeTrend.data}
                    selectedMonth={filters.month}
                    onSelectMonth={(month) => setFilters((f) => ({ ...f, month }))}
                    breakdown={volBreakdown}
                    isLoading={volumeTrend.isLoading}
                    error={volumeTrend.error}
                />
                <Scorecard
                    variant="volumes"
                    rows={scorecardRows}
                    {...drillNav}
                    title={level === "opco" ? "Volumes by OpCo" : drillNav.title}
                    subtitle={level === "month" ? "Monthly case volumes for the selected row." : drillNav.subtitle}
                    sortColumnId={level === "month" ? undefined : "openEnd"}
                    sortDirection="desc"
                    isLoading={scorecard.isLoading}
                    error={scorecard.error}
                />
            </>
        );
        body = (
            <>
                <div className="flex flex-wrap items-center justify-between gap-m">
                    <TabBar tab={tab} onChange={setTab} />
                    <div className="flex flex-wrap items-center gap-m">
                        {showRefresh ? (
                            <RefreshButton
                                onClick={onRefresh}
                                busy={refreshBusy}
                                title={tab === "ai" ? "Refresh AI data" : "Refresh Lovable complaints"}
                            />
                        ) : null}
                        <DataSourceBar sources={activeSources(tab, filters.opco)} busySources={busySources} />
                    </div>
                </div>
                {tab === "data" ? (
                    dataBody
                ) : tab === "volumes" ? (
                    volumesBody
                ) : (
                    <AiStatsBody
                        filters={filters}
                        onFilters={setFilters}
                        restricted={restricted}
                        onRefreshReady={(fn) => {
                            aiRefreshRef.current = fn;
                        }}
                        onLoadingChange={setAiLoading}
                    />
                )}
            </>
        );
    }

    return (
        <div className="min-h-full bg-background">
            <header className="sticky top-0 z-10 border-b border-border bg-background/85 backdrop-blur">
                <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-l px-xl py-l">
                    <div>
                        <h1 className="font-heading text-600 font-bold leading-600 text-foreground">
                            Case Management KPIs
                        </h1>
                        <p className="text-200 leading-200 text-muted-foreground">
                            Case management performance
                            {scopeLabel ? ` · ${scopeLabel}` : ""}
                        </p>
                    </div>
                    <div className="flex items-end gap-l">
                        {canView ? (
                            <FilterBar
                                options={options.data}
                                months={months.data}
                                // Case Source applies to the Ticket tabs only; the AI data has no source dimension.
                                sources={tab !== "ai" ? sources.data : undefined}
                                filters={filters}
                                lockedOpco={lockedOpco}
                                allowedOpcos={multiOpco ? allowedOpcos : null}
                                onChange={setFilters}
                            />
                        ) : null}
                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
                            className="flex size-8 items-center justify-center rounded-xl border border-border bg-secondary text-secondary-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            {isDark ? <Sun className="icon-size-200" /> : <Moon className="icon-size-200" />}
                        </button>
                    </div>
                </div>
            </header>

            <main className="mx-auto flex max-w-[1440px] flex-col gap-xl px-xl py-xl">{body}</main>
        </div>
    );
}

function TabBar({ tab, onChange }: { tab: TabId; onChange: (t: TabId) => void }) {
    const tabClass = (id: TabId) =>
        cn(
            "rounded-xl px-l py-xs text-200 font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            tab === id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-accent",
        );
    return (
        <div role="tablist" className="flex w-fit gap-xs rounded-2xl border border-border bg-card p-xs">
            <button type="button" role="tab" aria-selected={tab === "data"} className={tabClass("data")} onClick={() => onChange("data")}>
                Ticket KPIs
            </button>
            <button type="button" role="tab" aria-selected={tab === "volumes"} className={tabClass("volumes")} onClick={() => onChange("volumes")}>
                Ticket volumes
            </button>
            <button type="button" role="tab" aria-selected={tab === "ai"} className={tabClass("ai")} onClick={() => onChange("ai")}>
                AI statistics
            </button>
        </div>
    );
}

/** "Coming soon" pill, matching the KPI-card target/indicator pills. */
function ComingSoonPill() {
    return (
        <span className="rounded-full bg-muted px-s py-[1px] text-100 font-medium uppercase tracking-wide text-muted-foreground">
            Coming soon
        </span>
    );
}

/** Centred empty-state panel for the placeholder trend chart + scorecard. */
function PlaceholderPanel({ height = "min-h-[200px]" }: { height?: string }) {
    return (
        <div
            className={cn(
                "flex flex-1 flex-col items-center justify-center gap-s rounded-2xl border border-dashed border-border bg-muted/30 p-l text-center",
                height,
            )}
        >
            <Clock className="icon-size-500 text-muted-foreground" />
            <p className="text-300 font-medium text-foreground">No data yet</p>
            <ComingSoonPill />
        </div>
    );
}

/**
 * AI statistics tab. Mirrors the data tab's layout — KPI card row, monthly
 * trend, and OpCo scorecard — as empty placeholders until the data lands.
 */
/** Named AI-statistics KPI cards, in display order. Empty tail slots render as generic placeholders. */
const AI_KPI_NAMES = ["AI Suggestion Rate", "Accepted", "Accepted With Edits", "Rejected", null];

function ComingSoonBody() {
    return (
        <>
            <div className="grid grid-cols-1 gap-l sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {AI_KPI_NAMES.map((name, i) => (
                    <div
                        key={i}
                        className="relative flex flex-col overflow-hidden rounded-3xl border border-border bg-card p-l"
                    >
                        {/* Muted accent rail, mirroring the RAG rail on the data-tab cards. */}
                        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-border" />
                        <div className="flex items-start justify-between gap-s">
                            <span className="min-w-0 truncate text-200 font-medium leading-200 text-muted-foreground">
                                {name ?? "AI statistic"}
                            </span>
                            <span className="flex shrink-0 items-center gap-xs text-100 font-medium text-muted-foreground">
                                <span className="inline-block size-2 rounded-full bg-muted-foreground/50" />
                                Coming soon
                            </span>
                        </div>
                        <div className="mt-m flex items-end justify-between gap-m">
                            <span className="font-numeric text-hero-700 font-semibold leading-hero-700 tabular-nums text-muted-foreground">
                                —
                            </span>
                        </div>
                    </div>
                ))}
            </div>

            <Card className="min-h-[360px] border-dashed bg-card/50">
                <CardTitle title="Monthly trend" subtitle="AI statistics" />
                <PlaceholderPanel height="min-h-[240px]" />
            </Card>

            <Card className="min-h-[320px] border-dashed bg-card/50">
                <CardTitle title="AI scorecard" subtitle="Breakdown by OpCo" />
                <PlaceholderPanel height="min-h-[200px]" />
            </Card>
        </>
    );
}

function LoadingBody() {
    return (
        <div className="flex flex-col gap-xl">
            <div className="grid grid-cols-1 gap-l sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-[132px] w-full" />
                ))}
            </div>
            <Skeleton className="h-[360px] w-full" />
            <Skeleton className="h-[320px] w-full" />
        </div>
    );
}

function AccessDenied({ domain }: { domain: string }) {
    return (
        <div className="mx-auto mt-xxxl max-w-[520px] rounded-3xl border border-border bg-card p-l text-center">
            <ShieldAlert className="icon-size-500 mx-auto text-muted-foreground" />
            <h2 className="mt-m font-heading text-500 font-semibold text-foreground">No access</h2>
            <p className="mt-s text-300 leading-300 text-muted-foreground">
                Your account{domain ? ` (${domain})` : ""} isn't associated with an OpCo.
            </p>
        </div>
    );
}
