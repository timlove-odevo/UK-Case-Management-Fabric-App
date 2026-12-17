//-----------------------------------------------------------------------
// Ticket volumes tab: how many cases came in, went out and are still open,
// period by period. Modelled on the "received vs resolved vs backlog" views in
// service-desk tools (Freshservice, Zendesk, Metabase's ticket-volume example):
//
//   1. Five tiles for the selected month — open at start, opened, closed,
//      reopened, open at end — each with its change on the month before.
//   2. Monthly volumes: opened / closed / reopened as grouped bars, with the
//      open-at-end backlog as a line on its own right-hand axis. Clicking a
//      month selects it for the whole dashboard. Like the KPI trend it can be
//      broken down by OpCo / managing agent / source: it then shows one line
//      per element for a single figure, picked in the active pill's dropdown.
//   3. Backlog bridge: a waterfall from open at start to open at end for the
//      selected month (+ opened, + reopened, − closed). Any difference the source data
//      doesn't explain that way is shown as "Other movements" rather than hidden.
//
// The per-entity table below (rendered by the dashboard) reuses the Scorecard
// in its "volumes" variant.
//-----------------------------------------------------------------------

import { useCallback, useMemo } from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { VegaVisual, useCssTheme } from "@microsoft/fabric-visuals";
import type { VisualizationSpec } from "@microsoft/fabric-visuals";
import type { DataTable, InteractionEvent } from "@microsoft/fabric-visuals-core";
import { cn, formatMonth } from "@/lib/utils";
import type { VolumePoint } from "@/snapshot/selectors";
import type { SeriesPoint } from "@/queries/case-management";
import { Card, CardTitle, Skeleton, EmptyState, ErrorState } from "@/components/ui";
import { SplitToggle, TrendChart } from "@/components/trend-chart";

/** Series colours — fixed hues that read in both light and dark themes. */
const COLOR = {
    opened: "#2563eb", // blue
    closed: "#16a34a", // green
    reopened: "#d97706", // amber
    backlog: "#7c3aed", // violet
    other: "#94a3b8", // slate
} as const;

export type VolumeKey = "openStart" | "opened" | "closed" | "reopened" | "openEnd";

/**
 * How a rise reads for each tile: for the backlog fewer is better, for closed
 * more is better; opened/reopened are demand, so they stay neutral.
 */
const TILES: { key: VolumeKey; label: string; help: string; good?: "up" | "down" }[] = [
    { key: "openStart", label: "Open at start", help: "Cases still open at the start of the month.", good: "down" },
    { key: "opened", label: "Opened", help: "New cases raised during the month." },
    { key: "closed", label: "Closed", help: "Cases closed during the month.", good: "up" },
    { key: "reopened", label: "Reopened", help: "Closed cases that were reopened during the month." },
    { key: "openEnd", label: "Open at end", help: "Cases still open at the end of the month — the backlog.", good: "down" },
];

/** A month with no backlog figures at all (e.g. R&R before Oct 2025, opened-only). */
const hasBacklog = (p: VolumePoint | undefined) => !!p && (p.openStart > 0 || p.openEnd > 0);

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v))}`;

/** Coerce a click predicate value (ISO string, Date or epoch ms) to "YYYY-MM". */
function toYearMonth(v: unknown): string | null {
    if (typeof v === "string") return v.length >= 7 ? v.slice(0, 7) : null;
    const d = v instanceof Date ? v : typeof v === "number" ? new Date(v) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Figures that can be broken down, in picker order. */
export const VOLUME_BREAKDOWN_METRICS: { key: VolumeKey; label: string }[] = [
    { key: "opened", label: "Opened" },
    { key: "closed", label: "Closed" },
    { key: "reopened", label: "Reopened" },
    { key: "openEnd", label: "Open at end" },
    { key: "openStart", label: "Open at start" },
];

/**
 * Breakdown state for the monthly volumes chart, as on the KPI trend: Combined
 * shows all the figures together; By OpCo / managing agent / source shows one
 * line per element for a single figure, chosen in the active pill's dropdown.
 */
export interface VolumeBreakdown {
    options: { key: string; label: string }[];
    mode: string;
    onMode: (key: string) => void;
    metric: VolumeKey;
    onMetric: (key: VolumeKey) => void;
    /** Per-element series for `metric` (when a breakdown mode is active). */
    series: { label: string; points: SeriesPoint[] }[] | undefined;
    isLoading: boolean;
    error: Error | undefined;
}

interface VolumesProps {
    /** 12 months ending at the selected month, plus the month before (oldest first). */
    points: VolumePoint[] | undefined;
    selectedMonth: string | null;
    onSelectMonth: (month: string) => void;
    breakdown?: VolumeBreakdown;
    isLoading: boolean;
    error: Error | undefined;
}

export function VolumeOverview({ points, selectedMonth, onSelectMonth, breakdown, isLoading, error }: VolumesProps) {
    if (error) return <ErrorState error={error} />;
    const cur = points?.length ? points[points.length - 1] : undefined;
    const prev = points && points.length > 1 ? points[points.length - 2] : undefined;
    const split = breakdown && breakdown.mode !== "combined" ? breakdown : null;
    const splitLabel = split ? VOLUME_BREAKDOWN_METRICS.find((m) => m.key === split.metric)?.label ?? "" : "";
    // "By OpCo" → "by OpCo" (only the first letter, so OpCo keeps its capitals).
    const splitNoun = split
        ? (split.options.find((o) => o.key === split.mode)?.label ?? "").replace(/^B/, "b")
        : "";
    return (
        <>
            <VolumeTiles cur={cur} prev={prev} isLoading={isLoading || !points} />
            <div className="grid grid-cols-1 gap-xl xl:grid-cols-3">
                <div className="xl:col-span-2">
                    {split ? (
                        <TrendChart
                            heading={`Monthly volumes · ${splitLabel} ${splitNoun}`}
                            title={splitLabel}
                            valueFormat="#,0"
                            points={[]}
                            breakdownSeries={split.series}
                            breakdownOptions={split.options}
                            breakdownMode={split.mode}
                            onBreakdownMode={split.onMode}
                            breakdownMetric={{
                                options: VOLUME_BREAKDOWN_METRICS,
                                value: split.metric,
                                onChange: (k) => split.onMetric(k as VolumeKey),
                            }}
                            selectedMonth={selectedMonth}
                            onSelectMonth={(m) => {
                                if (m) onSelectMonth(m);
                            }}
                            isLoading={split.isLoading || !split.series}
                            error={split.error}
                        />
                    ) : (
                        <VolumeTrendChart
                            points={points?.slice(1)}
                            selectedMonth={selectedMonth}
                            onSelectMonth={onSelectMonth}
                            breakdown={breakdown}
                            isLoading={isLoading || !points}
                        />
                    )}
                </div>
                <BacklogBridge point={cur} isLoading={isLoading || !points} />
            </div>
        </>
    );
}

/* ------------------------------- tiles ------------------------------- */

function VolumeTiles({
    cur,
    prev,
    isLoading,
}: {
    cur: VolumePoint | undefined;
    prev: VolumePoint | undefined;
    isLoading: boolean;
}) {
    const backlog = hasBacklog(cur);
    return (
        <div className="grid grid-cols-1 gap-l sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {TILES.map((t) => {
                if (isLoading) {
                    return (
                        <div key={t.key} className="rounded-3xl border border-border bg-card p-l">
                            <Skeleton className="h-3 w-24" />
                            <Skeleton className="mt-m h-8 w-20" />
                        </div>
                    );
                }
                const isBacklogFigure = t.key === "openStart" || t.key === "openEnd";
                const value = cur && (!isBacklogFigure || backlog) ? cur[t.key] : null;
                const before = prev && (!isBacklogFigure || hasBacklog(prev)) ? prev[t.key] : null;
                const delta = value != null && before != null ? value - before : null;
                const pct = delta != null && before ? delta / before : null;
                return (
                    <div key={t.key} title={t.help} className="flex flex-col rounded-3xl border border-border bg-card p-l">
                        <span className="text-200 font-medium leading-200 text-muted-foreground">{t.label}</span>
                        <span className="mt-s font-numeric text-hero-700 font-semibold leading-hero-700 tabular-nums text-foreground">
                            {value == null ? "—" : fmt(value)}
                        </span>
                        <Change delta={delta} pct={pct} good={t.good} prevMonth={prev?.date} />
                        {t.key === "openEnd" && cur && backlog ? (
                            <span className="mt-xs text-100 text-muted-foreground">
                                Net {signed(cur.openEnd - cur.openStart)} in the month
                            </span>
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}

function Change({
    delta,
    pct,
    good,
    prevMonth,
}: {
    delta: number | null;
    pct: number | null;
    good?: "up" | "down";
    prevMonth: string | undefined;
}) {
    if (delta == null) return <span className="mt-xs text-200 text-muted-foreground">no prior month</span>;
    const Icon = delta > 0 ? ArrowUp : delta < 0 ? ArrowDown : Minus;
    const color =
        delta === 0 || !good
            ? "text-muted-foreground"
            : (delta > 0) === (good === "up")
              ? "text-success"
              : "text-destructive";
    return (
        <span className={cn("mt-xs flex items-center gap-xs text-200 font-medium", color)}>
            <Icon className="icon-size-200" />
            {signed(delta)}
            {pct != null ? ` (${(Math.abs(pct) * 100).toFixed(1)}%)` : ""}
            <span className="font-normal text-muted-foreground">
                vs {prevMonth ? formatMonth(prevMonth).split(" ")[0] : "prior"}
            </span>
        </span>
    );
}

/* --------------------------- monthly volumes --------------------------- */

function VolumeTrendChart({
    points,
    selectedMonth,
    onSelectMonth,
    breakdown,
    isLoading,
}: {
    points: VolumePoint[] | undefined;
    selectedMonth: string | null;
    onSelectMonth: (month: string) => void;
    breakdown?: VolumeBreakdown;
    isLoading: boolean;
}) {
    const theme = useCssTheme();

    // Long format: one row per month × series. Bars and the backlog line share the
    // dataset and split on `kind`; the backlog is blank for months without it.
    const data = useMemo<DataTable>(() => {
        const rows: (string | number | null)[][] = [];
        for (const p of points ?? []) {
            rows.push([p.date, "Opened", "bar", p.opened]);
            rows.push([p.date, "Closed", "bar", p.closed]);
            rows.push([p.date, "Reopened", "bar", p.reopened]);
            rows.push([p.date, "Open at end", "line", hasBacklog(p) ? p.openEnd : null]);
        }
        return {
            columns: [
                { name: "date", displayName: "Month" },
                { name: "series", displayName: "Series" },
                { name: "kind", displayName: "Kind" },
                { name: "value", displayName: "Cases", format: "#,0" },
            ],
            rows,
        };
    }, [points]);

    const selected = selectedMonth?.slice(0, 10) ?? "";
    const spec = useMemo<VisualizationSpec>(() => {
        const x = {
            field: "date",
            type: "ordinal",
            sort: null,
            axis: { title: null, labelAngle: 0, labelExpr: "utcFormat(toDate(datum.value), '%b %y')" },
        };
        const barSeries = ["Opened", "Closed", "Reopened"];
        return {
            $schema: "https://vega.github.io/schema/vega-lite/v6.json",
            layer: [
                {
                    transform: [{ filter: "datum.kind === 'bar'" }],
                    mark: { type: "bar", cornerRadiusTopLeft: 2, cornerRadiusTopRight: 2 },
                    encoding: {
                        x,
                        xOffset: { field: "series", type: "nominal", sort: barSeries },
                        y: { field: "value", type: "quantitative", axis: { title: "Cases in month" } },
                        color: {
                            field: "series",
                            type: "nominal",
                            scale: { domain: barSeries, range: [COLOR.opened, COLOR.closed, COLOR.reopened] },
                            legend: null,
                        },
                        // The selected month (which the tiles + bridge describe) at full strength.
                        opacity: { condition: { test: `datum.date === '${selected}'`, value: 1 }, value: 0.55 },
                        tooltip: [
                            { field: "date", type: "temporal", timeUnit: "utcyearmonth", title: "Month", format: "%b %Y" },
                            { field: "series", type: "nominal", title: "Series" },
                            { field: "value", type: "quantitative", title: "Cases", format: ",.0f" },
                        ],
                    },
                },
                {
                    transform: [{ filter: "datum.kind === 'line' && isValid(datum.value)" }],
                    mark: { type: "line", point: { filled: true, size: 40 }, color: COLOR.backlog, strokeWidth: 2.5 },
                    encoding: {
                        x,
                        y: {
                            field: "value",
                            type: "quantitative",
                            axis: { title: "Open at end", orient: "right", titleColor: COLOR.backlog },
                        },
                        tooltip: [
                            { field: "date", type: "temporal", timeUnit: "utcyearmonth", title: "Month", format: "%b %Y" },
                            { field: "value", type: "quantitative", title: "Open at end", format: ",.0f" },
                        ],
                    },
                },
            ],
            resolve: { scale: { y: "independent" } },
        } as VisualizationSpec;
    }, [selected]);

    const months = useMemo(() => new Map((points ?? []).map((p) => [p.date.slice(0, 7), p.date])), [points]);
    const handleInteraction = useCallback(
        (events: InteractionEvent[]) => {
            for (const e of events) {
                if (e.action !== "select") continue;
                const values = (e.selections ?? []).flatMap((s) =>
                    (s.predicates ?? []).flatMap((p): unknown[] =>
                        "values" in p
                            ? (p.values ?? []).map((v) =>
                                  v && typeof v === "object" && "value" in v ? (v as { value: unknown }).value : v,
                              )
                            : [],
                    ),
                );
                for (const v of values) {
                    const month = months.get(toYearMonth(v) ?? "");
                    if (month) {
                        onSelectMonth(month);
                        return;
                    }
                }
            }
        },
        [months, onSelectMonth],
    );

    const legend: [string, string, "bar" | "line"][] = [
        ["Opened", COLOR.opened, "bar"],
        ["Closed", COLOR.closed, "bar"],
        ["Reopened", COLOR.reopened, "bar"],
        ["Open at end (right axis)", COLOR.backlog, "line"],
    ];

    return (
        <Card className="min-h-[400px]">
            <div className="flex items-start justify-between gap-m">
                <CardTitle
                    title="Monthly volumes"
                    subtitle={`Cases in and out each month, with the backlog left open${
                        selectedMonth ? ` · ${formatMonth(selectedMonth)} — click a month to change` : ""
                    }`}
                />
                {breakdown && breakdown.options.length > 1 ? (
                    <SplitToggle
                        options={breakdown.options}
                        value={breakdown.mode}
                        onChange={breakdown.onMode}
                        metric={{
                            options: VOLUME_BREAKDOWN_METRICS,
                            value: breakdown.metric,
                            onChange: (k) => breakdown.onMetric(k as VolumeKey),
                        }}
                    />
                ) : null}
            </div>
            <div className="mb-m flex flex-wrap items-center gap-l text-200 text-muted-foreground">
                {legend.map(([label, color, kind]) => (
                    <span key={label} className="flex items-center gap-xs">
                        <span
                            className={cn("inline-block", kind === "bar" ? "size-3 rounded-sm" : "h-[3px] w-6 rounded-full")}
                            style={{ backgroundColor: color }}
                        />
                        {label}
                    </span>
                ))}
            </div>
            {isLoading ? (
                <Skeleton className="h-[300px] w-full" />
            ) : !points?.length ? (
                <EmptyState message="No volume data for the current filters." />
            ) : (
                <VegaVisual
                    spec={spec}
                    data={data}
                    theme={theme}
                    style={{ height: 300 }}
                    capabilities={{ disableDynamicAxisLabelOverlap: true, motion: "none" }}
                    onInteraction={handleInteraction}
                />
            )}
        </Card>
    );
}

/* ---------------------------- backlog bridge ---------------------------- */

interface BridgeStep {
    step: string;
    from: number;
    to: number;
    /** Text shown on the bar: the total, or the signed movement. */
    label: string;
    color: string;
}

/** Waterfall steps from open at start to open at end. Exported for tests. */
export function bridgeSteps(p: VolumePoint): BridgeStep[] {
    const afterOpened = p.openStart + p.opened;
    const afterReopened = afterOpened + p.reopened;
    const afterFlows = afterReopened - p.closed;
    const other = p.openEnd - afterFlows;
    const steps: BridgeStep[] = [
        { step: "Open at start", from: 0, to: p.openStart, label: fmt(p.openStart), color: COLOR.backlog },
        { step: "Opened", from: p.openStart, to: afterOpened, label: signed(p.opened), color: COLOR.opened },
    ];
    if (p.reopened !== 0) {
        steps.push({ step: "Reopened", from: afterOpened, to: afterReopened, label: signed(p.reopened), color: COLOR.reopened });
    }
    steps.push({ step: "Closed", from: afterReopened, to: afterFlows, label: signed(-p.closed), color: COLOR.closed });
    if (other !== 0) {
        steps.push({ step: "Other movements", from: afterFlows, to: p.openEnd, label: signed(other), color: COLOR.other });
    }
    steps.push({ step: "Open at end", from: 0, to: p.openEnd, label: fmt(p.openEnd), color: COLOR.backlog });
    return steps;
}

function BacklogBridge({ point, isLoading }: { point: VolumePoint | undefined; isLoading: boolean }) {
    const theme = useCssTheme();
    const steps = useMemo(() => (point && hasBacklog(point) ? bridgeSteps(point) : []), [point]);
    const hasOther = steps.some((s) => s.step === "Other movements");

    const data = useMemo<DataTable>(
        () => ({
            columns: [
                { name: "step", displayName: "Step" },
                { name: "from", displayName: "From", format: "#,0" },
                { name: "to", displayName: "To", format: "#,0" },
                { name: "label", displayName: "Change" },
                { name: "color", displayName: "Colour" },
            ],
            rows: steps.map((s) => [s.step, s.from, s.to, s.label, s.color]),
        }),
        [steps],
    );

    // Start the value axis near the smallest bar end so the movements are visible
    // against a backlog many times their size; the totals then read as truncated
    // bars, so the axis is labelled to make that clear.
    const [domainMin, domainMax] = useMemo(() => {
        if (!steps.length) return [0, 0];
        const ends = steps.flatMap((s) => (s.from === 0 ? [s.to] : [s.from, s.to]));
        const lo = Math.min(...ends);
        const hi = Math.max(...ends);
        // Headroom above the tallest bar for its value label.
        return [Math.max(0, Math.floor((lo - (hi - lo) * 0.6) / 100) * 100), hi + (hi - lo) * 0.15];
    }, [steps]);

    const spec = useMemo<VisualizationSpec>(
        () =>
            ({
                $schema: "https://vega.github.io/schema/vega-lite/v6.json",
                encoding: {
                    x: {
                        field: "step",
                        type: "nominal",
                        sort: null,
                        scale: { paddingInner: 0.35 },
                        axis: {
                            title: null,
                            labelAngle: 0,
                            labelOverlap: false,
                            // Two-line labels so all five fit in a third-width card.
                            labelExpr:
                                "datum.label === 'Open at start' ? ['Open', 'at start'] : datum.label === 'Open at end' ? ['Open', 'at end'] : datum.label === 'Other movements' ? ['Other', 'movements'] : datum.label",
                        },
                    },
                },
                layer: [
                    {
                        mark: { type: "bar", cornerRadius: 2, clip: true },
                        encoding: {
                            y: {
                                field: "from",
                                type: "quantitative",
                                scale: { domainMin, domainMax, nice: false, zero: false },
                                axis: { title: null },
                            },
                            y2: { field: "to", title: null },
                            color: { field: "color", type: "nominal", scale: null, legend: null },
                            tooltip: [
                                { field: "step", type: "nominal", title: "Step" },
                                { field: "label", type: "nominal", title: "Cases" },
                            ],
                        },
                    },
                    {
                        // Label sits above the bar's upper end (its start or end, whichever is higher).
                        transform: [{ calculate: "max(datum.from, datum.to)", as: "top" }],
                        mark: { type: "text", dy: -8, fontWeight: 600, limit: 0 },
                        encoding: {
                            y: { field: "top", type: "quantitative", title: null },
                            text: { field: "label", type: "nominal" },
                        },
                    },
                ],
            }) as VisualizationSpec,
        [domainMin, domainMax],
    );

    return (
        <Card className="min-h-[400px]">
            <CardTitle
                title={`Backlog bridge${point ? ` · ${formatMonth(point.date)}` : ""}`}
                subtitle={`How the open cases moved from the start of the month to the end.${
                    domainMin > 0 ? ` Axis starts at ${fmt(domainMin)} so the movements are visible.` : ""
                }`}
            />
            {isLoading ? (
                <Skeleton className="h-[300px] w-full" />
            ) : !steps.length ? (
                <EmptyState message="No backlog figures for this month." />
            ) : (
                <>
                    <VegaVisual
                        spec={spec}
                        data={data}
                        theme={theme}
                        style={{ height: 280 }}
                        capabilities={{ disableDynamicAxisLabelOverlap: true, motion: "none" }}
                    />
                    {hasOther ? (
                        <p className="mt-m border-t border-border pt-s text-100 leading-200 text-muted-foreground">
                            Other movements: the part of the change the source figures don't explain as opened +
                            reopened − closed.
                        </p>
                    ) : null}
                </>
            )}
        </Card>
    );
}
