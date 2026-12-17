//-----------------------------------------------------------------------
// AI statistics tab body. Mirrors the Ticket tab: shared OpCo / Managing Agent /
// Month filters, the Combined / By-OpCo / By-agent breakdown toggle on the trend,
// and a DataGrid scorecard that drills OpCo → Agent → Month (with Excel export).
// Figures come from the AI agent-execution data (PostHog); see src/ai/ai-stats.ts.
//-----------------------------------------------------------------------

import { useEffect, useId, useMemo, useState } from "react";
import { TrendingUp, TrendingDown, Minus, ChevronLeft, Loader2, Sparkles } from "lucide-react";
import { DataGrid, type GridColumnDef } from "@microsoft/fabric-datagrid";
import { GRID_ROW_PX, gridFrameHeight } from "@/components/scorecard";
import { useCssTheme } from "@microsoft/fabric-visuals";
import type { DataTable, InteractionEvent } from "@microsoft/fabric-visuals-core";
import { cn, formatMonth } from "@/lib/utils";
import { downloadTableCsv } from "@/lib/export";
import { ExcelIcon } from "@/components/excel-icon";
import { scorecardLevel, type Filters } from "@/queries/case-management";
import {
    useAiStats,
    aiScope,
    aiCell,
    aiTrendSeries,
    aiMetricValue,
    aiYoy,
    AI_METRICS,
    type AiScope,
    type AiMetricId,
    type AiMetricMeta,
    type AiModel,
    type AiCell,
} from "@/ai/ai-stats";
import { TrendChart } from "@/components/trend-chart";
import { Card, Skeleton, EmptyState, ErrorState } from "@/components/ui";

const fmtPct = (v: number | null): string => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
const reviewed = (c: AiCell): number => c.accepted + c.edited + c.rejected;

/** Cards shown together under the "Accepted" header, with their shorter in-group labels. */
const ACCEPTED_GROUP: Partial<Record<AiMetricId, string>> = { accepted: "As-is", edited: "With edits" };

interface AiStatsBodyProps {
    filters: Filters;
    onFilters: (f: Filters) => void;
    /** Access-restricted user (OpCo-locked) — hides the "All OpCos" back button. */
    restricted: boolean;
    /** Lets the dashboard's shared Refresh button (on the tab row) trigger an AI re-fetch. */
    onRefreshReady?: (fn: () => void) => void;
    /** Reports the AI fetch's loading state so the shared Refresh button can show "Refreshing…". */
    onLoadingChange?: (loading: boolean) => void;
}

export function AiStatsBody({ filters, onFilters, restricted, onRefreshReady, onLoadingChange }: AiStatsBodyProps) {
    const { model, isLoading, error, refresh } = useAiStats();
    const [metricId, setMetricId] = useState<AiMetricId>("rate");
    const [split, setSplit] = useState(false);

    useEffect(() => {
        onRefreshReady?.(refresh);
    }, [onRefreshReady, refresh]);

    useEffect(() => {
        onLoadingChange?.(isLoading);
    }, [onLoadingChange, isLoading]);

    const level = scorecardLevel(filters); // "opco" | "agent" | "month"
    const metric = AI_METRICS.find((m) => m.id === metricId) ?? AI_METRICS[0];
    const scope = useMemo(() => aiScope(filters), [filters]);

    // Breakdown availability (mirrors the Ticket trend): split by OpCo at the
    // Odevo level, by managing agent under an OpCo with >1 AI agent.
    const breakdownNoun = level === "opco" ? "OpCo" : level === "agent" ? "managing agent" : null;
    const breakdownChildren = useMemo<{ label: string; scope: AiScope }[]>(() => {
        if (!model) return [];
        if (level === "opco") return model.opcos.map((o) => ({ label: o, scope: { kind: "opco", opco: o } }));
        if (level === "agent" && filters.opco)
            return (model.agentsByOpco[filters.opco] ?? []).map((a) => ({ label: a, scope: { kind: "agent", agent: a } }));
        return [];
    }, [model, level, filters.opco]);
    const breakdownAvailable = breakdownNoun != null && breakdownChildren.length > 1;
    useEffect(() => {
        if (!breakdownAvailable && split) setSplit(false);
    }, [breakdownAvailable, split]);
    const splitActive = split && breakdownAvailable;

    const anchor = filters.month ?? model?.latestMonth ?? null;

    const trendPoints = useMemo(
        () => (model ? aiTrendSeries(model, scope, metricId) : undefined),
        [model, scope, metricId],
    );
    const breakdownSeries = useMemo(() => {
        if (!model || !splitActive) return undefined;
        return breakdownChildren.map((c) => ({ label: c.label, points: aiTrendSeries(model, c.scope, metricId) }));
    }, [model, splitActive, breakdownChildren, metricId]);

    if (error)
        return <ErrorState error={error} />;
    if (isLoading || !model) return <AiLoading />;
    if (!model.months.length || !anchor) {
        return <EmptyState message="No AI statistics available yet." />;
    }

    const total = aiCell(model, scope, anchor);

    return (
        <>
            {/* Accepted (as-is) and Accepted With Edits sit together in one outlined
                group labelled "Accepted"; dense flow keeps Rejected beside the
                rate card when the group drops to its own row on medium screens. */}
            <div className="grid grid-flow-dense grid-cols-1 gap-l sm:grid-cols-2 xl:grid-cols-4">
                {AI_METRICS.filter((m) => !ACCEPTED_GROUP[m.id]).map((m, i) => {
                    const card = (meta: AiMetricMeta) => (
                        <AiCard
                            key={meta.id}
                            meta={meta}
                            label={ACCEPTED_GROUP[meta.id]}
                            value={aiMetricValue(total, meta.id)}
                            series={aiTrendSeries(model, scope, meta.id)
                                .filter((p) => p.date <= anchor && p.value != null)
                                .map((p) => p.value as number)}
                            yoy={aiYoy(model, scope, meta.id, anchor)}
                            selected={meta.id === metricId}
                            onSelect={() => setMetricId(meta.id)}
                        />
                    );
                    if (i !== 0) return card(m);
                    // The group goes straight after the first card (Suggestion Rate).
                    return [
                        card(m),
                        // Same treatment as the Dwellant Compliance PME pair: a light dashed
                        // outline with the group name as a tab on the border (adds no height).
                        <section
                            key="accepted-group"
                            aria-label="Accepted"
                            className="relative grid grid-cols-1 gap-s rounded-[28px] border border-dashed border-primary/40 bg-primary/[0.03] p-xs pt-m sm:col-span-2 sm:grid-cols-2"
                        >
                            <span className="absolute -top-[9px] left-l rounded-full bg-background px-s text-100 font-semibold uppercase tracking-wide text-primary">
                                Accepted
                            </span>
                            {AI_METRICS.filter((g) => ACCEPTED_GROUP[g.id]).map(card)}
                        </section>,
                    ];
                })}
            </div>

            <TrendChart
                title={metric.name}
                valueFormat="0.0%"
                points={trendPoints}
                breakdownSeries={splitActive ? breakdownSeries : undefined}
                breakdownOptions={
                    breakdownAvailable
                        ? [
                              { key: "combined", label: "Combined" },
                              { key: "entity", label: `By ${breakdownNoun}` },
                          ]
                        : undefined
                }
                breakdownMode={splitActive ? "entity" : "combined"}
                onBreakdownMode={breakdownAvailable ? (k) => setSplit(k === "entity") : undefined}
                selectedMonth={anchor}
                onSelectMonth={(m) => {
                    if (m) onFilters({ ...filters, month: m });
                }}
                isLoading={false}
                error={undefined}
            />

            <AiScorecard
                model={model}
                filters={filters}
                level={level}
                anchor={anchor}
                scope={scope}
                onFilters={onFilters}
                restricted={restricted}
            />
        </>
    );
}

/** Slope of the last 3 points, magnitude relative to the mean (mirrors lib/kpi trendDirection). */
function slope3(series: number[]): { slope: number; rel: number } | null {
    if (series.length < 2) return null;
    const win = series.slice(Math.max(0, series.length - 3));
    const n = win.length;
    const xMean = (n - 1) / 2;
    const yMean = win.reduce((s, v) => s + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
        num += (i - xMean) * (win[i] - yMean);
        den += (i - xMean) ** 2;
    }
    const slope = den !== 0 ? num / den : 0;
    const fittedChange = slope * (n - 1);
    const rel = yMean !== 0 ? Math.abs(fittedChange / yMean) : Math.abs(fittedChange);
    return { slope, rel };
}

interface AiTrend {
    label: string;
    color: string;
    Icon: typeof Minus;
    /** good/bad direction, or null for neutral/stable (drives the accent rail). */
    good: boolean | null;
}

/** Slope-based trend over the metric's history — Improving/Regressing/Stable, like the Ticket cards. */
function aiTrend(series: number[], meta: AiMetricMeta): AiTrend | null {
    const s = slope3(series);
    if (!s) return null;
    if (s.rel < 0.02) return { label: "Stable", color: "text-muted-foreground", Icon: Minus, good: null };
    const rising = s.slope > 0;
    const Icon = rising ? TrendingUp : TrendingDown;
    // Neutral metrics (none at present) have no good/bad direction.
    if (meta.direction === "neutral") {
        return { label: rising ? "Rising" : "Falling", color: "text-muted-foreground", Icon, good: null };
    }
    const good = meta.direction === "higher" ? rising : !rising;
    return {
        label: good ? "Improving" : "Regressing",
        color: good ? "text-success" : "text-destructive",
        Icon,
        good,
    };
}

/** Trend indicator (icon + label), matching the Ticket KPI cards. */
function TrendIndicator({ trend }: { trend: AiTrend | null }) {
    if (!trend) return <span className="text-200 text-muted-foreground">—</span>;
    const Icon = trend.Icon;
    return (
        <span className={cn("flex items-center gap-xs text-200 font-medium", trend.color)}>
            <Icon className="icon-size-200" />
            {trend.label}
        </span>
    );
}

/**
 * Year-on-year change indicator, matching the Ticket KPI cards. The arrow shows
 * the raw move; the colour shows whether that move is good for this metric
 * (neutral metrics stay muted). During early rollout there's no data a year back,
 * so this reads "no YoY data".
 */
function AiYoyIndicator({ delta, meta }: { delta: number | null; meta: AiMetricMeta }) {
    if (delta == null) {
        return <span className="text-200 text-muted-foreground">no YoY data</span>;
    }
    const eps = 0.0005;
    const flat = Math.abs(delta) < eps;
    const Icon = flat ? Minus : delta > 0 ? TrendingUp : TrendingDown;
    const good =
        meta.direction === "neutral" ? null : meta.direction === "higher" ? delta > 0 : delta < 0;
    const color =
        flat || good == null ? "text-muted-foreground" : good ? "text-success" : "text-destructive";
    return (
        <span className={cn("flex items-center gap-xs text-200 font-medium", color)}>
            <Icon className="icon-size-200" />
            {`${(Math.abs(delta) * 100).toFixed(1)}%`} YoY
        </span>
    );
}

/** Metric card, styled to match the Ticket KPI cards (accent rail + pill + value + trend). */
function AiCard({
    meta,
    label,
    value,
    series,
    yoy,
    selected,
    onSelect,
}: {
    meta: AiMetricMeta;
    /** Card heading when it differs from the metric name (e.g. inside the Accepted group). */
    label?: string;
    value: number | null;
    series: number[];
    yoy: number | null;
    selected: boolean;
    onSelect: () => void;
}) {
    const trend = aiTrend(series, meta);
    const rail = trend?.good == null ? "bg-border" : trend.good ? "bg-success" : "bg-destructive";
    const denom = meta.id === "rate" ? "of cases opened" : "of suggested";
    return (
        <button
            type="button"
            onClick={onSelect}
            aria-pressed={selected}
            title={meta.description}
            className={cn(
                "group relative flex flex-col overflow-hidden rounded-3xl border bg-card p-l text-left",
                "transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary shadow-md" : "border-border",
            )}
        >
            <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-1", rail)} />

            <div className="flex items-start justify-between gap-s">
                <span className="min-w-0 truncate text-200 font-medium leading-200 text-muted-foreground">
                    {label ?? meta.name}
                </span>
            </div>

            <div className="mt-s flex items-center gap-xs">
                <span className="rounded-full bg-muted px-s py-[1px] text-100 font-medium uppercase tracking-wide text-muted-foreground">
                    {denom}
                </span>
            </div>

            <div className="mt-m flex items-end justify-between gap-m">
                <span className="font-numeric text-hero-700 font-semibold leading-hero-700 tabular-nums text-foreground">
                    {fmtPct(value)}
                </span>
                <div className="flex flex-col items-end gap-xs">
                    <TrendIndicator trend={trend} />
                    <AiYoyIndicator delta={yoy} meta={meta} />
                </div>
            </div>
        </button>
    );
}

/** Drill-down AI scorecard (DataGrid), matching the Ticket scorecard: OpCo → Agent → Month. */
function AiScorecard({
    model,
    filters,
    level,
    anchor,
    scope,
    onFilters,
    restricted,
}: {
    model: AiModel;
    filters: Filters;
    level: "opco" | "agent" | "month";
    anchor: string;
    scope: AiScope;
    onFilters: (f: Filters) => void;
    restricted: boolean;
}) {
    const theme = useCssTheme();

    interface Row {
        label: string;
        drill?: string;
        cell: AiCell;
    }
    const rows: Row[] =
        level === "opco"
            ? model.opcos.map((o) => ({ label: o, drill: o, cell: aiCell(model, { kind: "opco", opco: o }, anchor) }))
            : level === "agent"
              ? (model.agentsByOpco[filters.opco ?? ""] ?? []).map((a) => ({
                    label: a,
                    drill: a,
                    cell: aiCell(model, { kind: "agent", agent: a }, anchor),
                }))
              : model.months.map((m) => ({ label: formatMonth(m), cell: aiCell(model, scope, m) }));

    const title =
        level === "opco"
            ? "AI scorecard"
            : level === "agent"
              ? `Managing agents · ${filters.opco}`
              : `${filters.agent} · monthly`;
    const subtitle =
        level === "opco"
            ? "By OpCo — click a row to drill into its managing agents."
            : level === "agent"
              ? "Click a managing agent to see their monthly detail."
              : `Monthly AI detail · ${formatMonth(anchor)} selected`;
    const entityHeader = level === "opco" ? "OpCo" : level === "agent" ? "Managing Agent" : "Month";

    // Suggestions + Opened on the left, then the rates.
    const data = useMemo<DataTable>(
        () => ({
            columns: [
                { name: "label", displayName: entityHeader },
                { name: "opened", displayName: "Opened", format: "#,0" },
                { name: "suggestions", displayName: "Suggestions", format: "#,0" },
                { name: "rate", displayName: "Suggestion Rate", format: "0.0%" },
                { name: "accepted", displayName: "Accepted", format: "0.0%" },
                { name: "edited", displayName: "Accepted (edited)", format: "0.0%" },
                { name: "rejected", displayName: "Rejected", format: "0.0%" },
            ],
            rows: rows.map((r) => [
                r.label,
                r.cell.opened,
                reviewed(r.cell),
                aiMetricValue(r.cell, "rate"),
                aiMetricValue(r.cell, "accepted"),
                aiMetricValue(r.cell, "edited"),
                aiMetricValue(r.cell, "rejected"),
            ]),
        }),
        [rows, entityHeader],
    );

    const numCell = (fmt: (v: number) => string) => (value: unknown) =>
        (
            <span className="block w-full text-right font-numeric tabular-nums">
                {typeof value === "number" ? fmt(value) : "—"}
            </span>
        );
    const columns = useMemo<GridColumnDef[]>(
        () => [
            { id: "label", header: entityHeader, minWidth: 200 },
            { id: "opened", header: "Opened", numeric: true, minWidth: 120, cellRenderer: numCell((v) => v.toLocaleString()) },
            { id: "suggestions", header: "Suggestions", numeric: true, minWidth: 120, cellRenderer: numCell((v) => v.toLocaleString()) },
            { id: "rate", header: "Suggestion Rate", numeric: true, minWidth: 140, cellRenderer: numCell((v) => `${(v * 100).toFixed(1)}%`) },
            { id: "accepted", header: "Accepted", numeric: true, minWidth: 120, cellRenderer: numCell((v) => `${(v * 100).toFixed(1)}%`) },
            { id: "edited", header: "Accepted (edited)", numeric: true, minWidth: 150, cellRenderer: numCell((v) => `${(v * 100).toFixed(1)}%`) },
            { id: "rejected", header: "Rejected", numeric: true, minWidth: 120, cellRenderer: numCell((v) => `${(v * 100).toFixed(1)}%`) },
        ],
        [entityHeader],
    );

    // Mirror DataGrid header min-widths onto body cells so columns stay aligned (see Ticket scorecard).
    const gridClass = `ai-sc-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const alignCss = useMemo(() => {
        const total = columns.reduce((s, c) => s + (c.minWidth ?? 0), 0);
        return [
            `.${gridClass} tr { min-width: ${total}px; }`,
            ...columns.map((c, i) =>
                c.minWidth ? `.${gridClass} tbody td:nth-child(${i + 1}) { min-width: ${c.minWidth}px; }` : "",
            ),
        ].join("\n");
    }, [columns, gridClass]);

    const labels = useMemo(() => rows.map((r) => r.label).sort((a, b) => b.length - a.length), [rows]);
    const drillable = level !== "month";
    const handleInteraction = (events: InteractionEvent[]) => {
        if (!drillable) return;
        for (const e of events) {
            if (e.action !== "select") continue;
            const payload = JSON.stringify(e.selections ?? e);
            const hit = labels.find((l) => payload.includes(l));
            if (!hit) continue;
            if (level === "opco") onFilters({ ...filters, opco: hit, agent: null });
            else if (level === "agent") onFilters({ ...filters, agent: hit });
            return;
        }
    };

    const back =
        level === "agent"
            ? restricted
                ? null
                : { label: "All OpCos", onClick: () => onFilters({ ...filters, opco: null, agent: null }) }
            : level === "month"
              ? { label: filters.opco ?? "Back", onClick: () => onFilters({ ...filters, agent: null }) }
              : null;

    return (
        <Card className="min-h-[320px]">
            <div className="mb-m flex items-start gap-m">
                {back ? (
                    <button
                        type="button"
                        onClick={back.onClick}
                        className="mt-0.5 flex items-center gap-xs rounded-xl border border-border bg-secondary px-s py-xs text-200 text-secondary-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <ChevronLeft className="icon-size-100" />
                        {back.label}
                    </button>
                ) : null}
                <div className="min-w-0">
                    <h2 className="font-heading text-400 font-semibold leading-500 text-foreground">{title}</h2>
                    <p className="text-200 leading-200 text-muted-foreground">{subtitle}</p>
                </div>
                {rows.length > 0 ? (
                    <button
                        type="button"
                        onClick={() => downloadTableCsv(data, `${title} ${new Date().toISOString().slice(0, 10)}`)}
                        title="Download to Excel"
                        aria-label="Download grid to Excel"
                        className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <ExcelIcon className="h-[18px] w-[18px]" />
                    </button>
                ) : null}
            </div>

            {rows.length === 0 ? (
                <EmptyState message="No AI data for the current filters." />
            ) : (
                // Always virtualized with an exact frame height — non-virtualized v5 grids
                // clip overflowing rows with no scrollbar (see scorecard.tsx).
                <div
                    className={cn("dg-sticky flex flex-col overflow-hidden", gridClass)}
                    style={{ height: gridFrameHeight(rows.length) }}
                >
                    <style>{alignCss}</style>
                    <DataGrid
                        key={`${entityHeader}-${level}`}
                        data={data}
                        columns={columns}
                        theme={theme}
                        rowHeight={GRID_ROW_PX}
                        capabilities={{ virtualization: true }}
                        onInteraction={drillable ? handleInteraction : undefined}
                    />
                </div>
            )}
        </Card>
    );
}

/** Rotating reassurance while the live PostHog query runs (it can take a few seconds). */
const LOADING_MESSAGES = [
    "Connecting to PostHog…",
    "Fetching the AI's action proposals…",
    "Tallying accept / edit / reject verdicts…",
    "Crunching the latest figures…",
];

function AiLoading() {
    const [i, setI] = useState(0);
    useEffect(() => {
        const id = setInterval(() => setI((n) => (n + 1) % LOADING_MESSAGES.length), 1600);
        return () => clearInterval(id);
    }, []);
    return (
        <div className="flex flex-col gap-xl">
            <div className="flex flex-col items-center justify-center gap-s rounded-3xl border border-border bg-card p-xl text-center">
                <span className="relative flex items-center justify-center">
                    <Sparkles className="icon-size-500 text-primary/30" />
                    <Loader2 className="icon-size-300 absolute animate-spin text-primary" />
                </span>
                <p className="text-300 font-medium text-foreground">Loading live AI statistics</p>
                <p className="text-200 text-muted-foreground" aria-live="polite">
                    {LOADING_MESSAGES[i]}
                </p>
            </div>
            <div className="grid grid-cols-1 gap-l sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }).map((_, k) => (
                    <Skeleton key={k} className="h-[120px] w-full" />
                ))}
            </div>
            <Skeleton className="h-[360px] w-full" />
            <Skeleton className="h-[220px] w-full" />
        </div>
    );
}
