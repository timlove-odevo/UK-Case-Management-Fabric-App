//-----------------------------------------------------------------------
// Monthly trend for the selected metric (a KPI ratio or a plain count).
//
// Rebuilt from first principles around a discrete monthly x-axis:
//   x = date, type "ordinal", timeUnit "yearmonth"
// This gives exactly ONE labelled band per month — no temporal tick-count
// heuristics, no width-dependent label dropping, no rotation. A rolling
// 12-month window has each month once, so "%b" (Jul, Aug, …) is unambiguous.
//
// Layers: the metric line(s), an optional dashed target rule, and a dashed
// vertical rule marking the selected month. When drilled in, a lighter dashed
// parent-context line is added via a colour encoding on the same dataset.
// Clicking a month filters the whole dashboard to that month.
//-----------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { VegaVisual, useCssTheme } from "@microsoft/fabric-visuals";
import type { VisualizationSpec, VegaVisualHandle } from "@microsoft/fabric-visuals";
import type { DataTable, InteractionEvent } from "@microsoft/fabric-visuals-core";
import { cn, formatMonth } from "@/lib/utils";
import type { SeriesPoint } from "@/queries/case-management";
import { Card, CardTitle, Skeleton, EmptyState, ErrorState } from "@/components/ui";

/** Colour for the parent-context comparison line (kept distinct from the brand line). */
const COMPARISON_COLOR = "#a78bfa"; // light violet

/** Opacity for non-hovered lines when a line is hovered. */
const DIM_OPACITY = 0.3;

/** Format a numeric value for the hover tooltip using the KPI's ECMA format. */
function fmtValue(v: number | null | undefined, format: string): string {
    if (v == null || Number.isNaN(v)) return "—";
    if (format.includes("%")) return `${(v * 100).toFixed(1)}%`;
    if (format.includes(",")) return Math.round(v).toLocaleString();
    const decimals = (format.split(".")[1] ?? "").replace(/[^0]/g, "").length;
    return v.toFixed(decimals);
}

/** One line's colour key, in plot order. */
interface SeriesMeta {
    name: string;
    color: string;
}
/** Live hover state: the month + nearest line, and the pointer position (so the
 *  tooltip can sit offset from the cursor). */
interface HoverState {
    monthIso: string;
    series: string;
    px: number;
    py: number;
}

/** Categorical palette for the per-element breakdown lines (legible in both themes). */
const PALETTE = [
    "#2563eb", // blue
    "#db2777", // pink
    "#16a34a", // green
    "#d97706", // amber
    "#7c3aed", // violet
    "#0891b2", // cyan
    "#dc2626", // red
    "#ca8a04", // gold
    "#4f46e5", // indigo
    "#0d9488", // teal
];
const paletteColor = (i: number) => PALETTE[i % PALETTE.length];

/** Coerce a click predicate value (ISO string, Date, or epoch ms) to "YYYY-MM", or null.
 *  Binned yearmonth values arrive as UTC month starts, so read Date/number in UTC. */
function toYearMonth(v: unknown): string | null {
    if (typeof v === "string") return v.length >= 7 ? v.slice(0, 7) : null;
    const d = v instanceof Date ? v : typeof v === "number" ? new Date(v) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

interface TrendChartProps {
    /** Metric name shown in the title, e.g. a KPI name or "Invoices uploaded". */
    title: string;
    /** ECMA format for the value (e.g. "0.0%", "0.0", "#,0"). */
    valueFormat: string;
    /** Optional target reference line + subtitle text. */
    target?: number | null;
    targetText?: string | null;
    /** Primary series (already filtered to the selected metric + context). */
    points: SeriesPoint[] | undefined;
    /** Parent-context series for the comparison line (optional). */
    comparisonPoints?: SeriesPoint[];
    /** Labels for the colour key (only shown when a comparison is present). */
    currentLabel?: string;
    comparisonLabel?: string;
    /**
     * Per-element series for the active breakdown view (one line per OpCo /
     * managing agent / case source). When a non-"combined" mode is active and
     * these are present, they replace the single aggregate line (and comparison).
     */
    breakdownSeries?: { label: string; points: SeriesPoint[] }[];
    /** Breakdown toggle options incl. "combined"; ≤1 option (or no handler) hides the toggle. */
    breakdownOptions?: { key: string; label: string }[];
    /** Active breakdown mode key (e.g. "combined" | "entity" | "source"). */
    breakdownMode?: string;
    /** Handler when the breakdown mode changes (absent → toggle hidden). */
    onBreakdownMode?: (key: string) => void;
    /** Optional figure picker inside the active breakdown pill (see SplitToggle). */
    breakdownMetric?: BreakdownMetricPicker;
    /** Full card heading, replacing the default "Monthly trend · {title}". */
    heading?: string;
    /** Currently filtered month (report_start_date ISO), or null. */
    selectedMonth: string | null;
    onSelectMonth: (month: string | null) => void;
    isLoading: boolean;
    error: Error | undefined;
}

export function TrendChart({
    title,
    valueFormat,
    target,
    targetText,
    points,
    comparisonPoints,
    currentLabel,
    comparisonLabel,
    breakdownSeries,
    breakdownOptions,
    breakdownMode,
    onBreakdownMode,
    breakdownMetric,
    heading,
    selectedMonth,
    onSelectMonth,
    isLoading,
    error,
}: TrendChartProps) {
    const theme = useCssTheme();
    const primaryLabel = currentLabel ?? "Current";

    const primaryRows = useMemo(() => (points ?? []).filter((p) => p.value != null), [points]);
    const compRows = useMemo(
        () => (comparisonPoints ?? []).filter((p) => p.value != null),
        [comparisonPoints],
    );

    // Breakdown lines (one per OpCo / agent), dropping empty series.
    const breakdown = useMemo(
        () =>
            (breakdownSeries ?? [])
                .map((s) => ({ label: s.label, rows: (s.points ?? []).filter((p) => p.value != null) }))
                .filter((s) => s.rows.length > 0),
        [breakdownSeries],
    );
    const isBreakdown =
        breakdownMode != null && breakdownMode !== "combined" && breakdown.length > 0;
    // Comparison line is suppressed while the breakdown view is active.
    const showComparison = !isBreakdown && compRows.length > 0 && Boolean(comparisonLabel);

    // Single dataset: date (x), value (y), series (colour). In breakdown mode the
    // series are the per-element lines; otherwise it's the primary (+ comparison).
    const data = useMemo<DataTable>(() => {
        const toRow = (p: SeriesPoint, series: string) =>
            [p.date, p.value, series] as [string, number | null, string];
        const rows = isBreakdown
            ? breakdown.flatMap((s) => s.rows.map((p) => toRow(p, s.label)))
            : [
                  ...primaryRows.map((p) => toRow(p, primaryLabel)),
                  ...(showComparison ? compRows.map((p) => toRow(p, comparisonLabel as string)) : []),
              ];
        return {
            columns: [
                { name: "date", displayName: "Month" },
                { name: "value", displayName: title, format: valueFormat },
                { name: "series", displayName: "Series" },
            ],
            rows,
        };
    }, [isBreakdown, breakdown, primaryRows, compRows, showComparison, primaryLabel, comparisonLabel, title, valueFormat]);

    // ── Custom hover (line emphasis + tooltip) ───────────────────────────────
    // The Fabric crosshair tooltip can't bold/dim per series, so we disable it and
    // drive hover ourselves off the Vega view: find the nearest month + line under
    // the pointer, dim the others, and render our own tooltip.
    const vegaRef = useRef<VegaVisualHandle>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<HoverState | null>(null);
    const hoverRef = useRef<HoverState | null>(null);
    hoverRef.current = hover;

    // Lines in plot order, with their colour (tooltip key + nearest-line maths).
    const seriesList = useMemo<SeriesMeta[]>(() => {
        if (isBreakdown) return breakdown.map((s, i) => ({ name: s.label, color: paletteColor(i) }));
        const list: SeriesMeta[] = [{ name: primaryLabel, color: theme.brandForeground }];
        if (showComparison) list.push({ name: comparisonLabel as string, color: COMPARISON_COLOR });
        return list;
    }, [isBreakdown, breakdown, primaryLabel, comparisonLabel, showComparison, theme.brandForeground]);

    // series → monthIso → value, plus the sorted month list, for hit-testing.
    const { valueMap, monthList } = useMemo(() => {
        const vm = new Map<string, Map<string, number>>();
        const ms = new Set<string>();
        for (const row of data.rows) {
            const [date, value, series] = row as [string, number | null, string];
            if (value == null) continue;
            ms.add(date);
            if (!vm.has(series)) vm.set(series, new Map());
            vm.get(series)!.set(date, value);
        }
        return { valueMap: vm, monthList: [...ms].sort() };
    }, [data]);

    // Keep the hit-test inputs in a ref so the Vega event handler can stay stable.
    const probe = useRef({ seriesList, valueMap, monthList });
    probe.current = { seriesList, valueMap, monthList };
    const attachedView = useRef<unknown>(null);
    const rafPending = useRef(false);

    // Push the hovered series into the Vega `hoveredSeries` signal — this dims the
    // other lines in place (no spec re-compile / React re-render), so it stays exactly
    // in step with the tooltip. Re-applied on hover change and after each view rebuild.
    const applyHover = useCallback(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const view = vegaRef.current?.view as any;
        if (!view || typeof view.signal !== "function") return;
        try {
            view.signal("hoveredSeries", hoverRef.current?.series ?? "");
            view.runAsync?.();
        } catch {
            /* signal not ready on this view yet */
        }
    }, []);
    useEffect(() => {
        applyHover();
    }, [hover, applyHover]);

    // Attach a pointermove listener to the Vega view. Dimming re-renders create a
    // new view, so (re)attach whenever the view instance changes.
    const onVegaEvent = useCallback(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const view = vegaRef.current?.view as any;
        if (!view || attachedView.current === view) return;
        attachedView.current = view;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const onMove = (event: any) => {
            const px = event.offsetX ?? 0;
            const py = event.offsetY ?? 0;
            if (rafPending.current) return;
            rafPending.current = true;
            requestAnimationFrame(() => {
                rafPending.current = false;
                try {
                    const xs = view.scale("x");
                    const ys = view.scale("y");
                    if (!xs || !ys || typeof xs.invert !== "function") return;
                    const origin = typeof view.origin === "function" ? view.origin() : [0, 0];
                    const lx = px - (origin?.[0] ?? 0);
                    const ly = py - (origin?.[1] ?? 0);
                    // Clear when the pointer leaves the plot rect in ANY direction
                    // (moving off the left/right lands in the axis padding, where the
                    // container's mouseleave doesn't fire).
                    const xr = xs.range();
                    const yr = ys.range();
                    const inX = lx >= Math.min(xr[0], xr[1]) - 2 && lx <= Math.max(xr[0], xr[1]) + 2;
                    const inY = ly >= Math.min(yr[0], yr[1]) - 2 && ly <= Math.max(yr[0], yr[1]) + 2;
                    if (!inX || !inY) {
                        setHover(null);
                        return;
                    }
                    const t = (xs.invert(lx) as Date).getTime();
                    const { seriesList: sl, valueMap: vm, monthList: ml } = probe.current;
                    if (ml.length === 0) return;
                    let month = ml[0];
                    let bestMonth = Infinity;
                    for (const m of ml) {
                        const d = Math.abs(new Date(m).getTime() - t);
                        if (d < bestMonth) { bestMonth = d; month = m; }
                    }
                    let series: string | null = null;
                    let bestSeries = Infinity;
                    for (const s of sl) {
                        const v = vm.get(s.name)?.get(month);
                        if (v == null) continue;
                        const d = Math.abs(ys(v) - ly);
                        if (d < bestSeries) { bestSeries = d; series = s.name; }
                    }
                    if (series == null) return;
                    // Update every move so the tooltip follows the cursor; the spec is
                    // memoised on the series only, so Vega re-renders solely on a line change.
                    setHover({ monthIso: month, series: series as string, px, py });
                } catch {
                    /* ignore transient scale/measure errors mid-render */
                }
            });
        };
        view.addEventListener("pointermove", onMove);
        view.addEventListener("pointerout", () => setHover(null));
        // A fresh view (data / split / month change) resets the signal, so re-apply.
        requestAnimationFrame(applyHover);
    }, [applyHover]);

    const spec = useMemo<VisualizationSpec>(() => {
        const lineEnc: Record<string, unknown> = {
            x: {
                field: "date",
                type: "temporal",
                // Force one tick per month (rolling 12-month window → each month
                // once, so "%b" is unambiguous). The {interval,step} form is exact,
                // unlike the integer tickCount hint which drops months.
                axis: {
                    title: null,
                    format: "%b",
                    labelOverlap: false,
                    tickCount: { interval: "month", step: 1 },
                },
                // Small padding so the first/last points aren't flush against the
                // axes — otherwise the edge month labels have no room and drop.
                scale: { padding: 16 },
            },
            y: { field: "value", type: "quantitative", axis: { title: null } },
        };
        if (isBreakdown) {
            const domain = breakdown.map((s) => s.label);
            lineEnc.color = {
                field: "series",
                type: "nominal",
                scale: { domain, range: domain.map((_, i) => paletteColor(i)) },
                legend: null, // we render our own key
            };
        } else if (showComparison) {
            lineEnc.color = {
                field: "series",
                type: "nominal",
                scale: {
                    domain: [primaryLabel, comparisonLabel],
                    range: [theme.brandForeground, COMPARISON_COLOR],
                },
                legend: null, // we render our own key
            };
            lineEnc.strokeDash = {
                field: "series",
                type: "nominal",
                scale: { domain: [primaryLabel, comparisonLabel], range: [[1, 0], [5, 4]] },
                legend: null,
            };
        }

        // Dim non-hovered lines via a `hoveredSeries` signal that we update IN PLACE
        // (view.signal) — no spec re-compile / React churn, so it stays in lock-step
        // with the tooltip. The opacity encoding also keeps the wrapper's click
        // self-highlight from adding its own dim (auto-skips when the spec manages
        // opacity) while leaving click-select intact.
        lineEnc.opacity = {
            condition: { test: "hoveredSeries == '' || datum.series === hoveredSeries", value: 1 },
            value: DIM_OPACITY,
        };

        // The rule layers get their single row from NAMED top-level `datasets`, never
        // inline `data.values`. Fabric injects the main rows as null-prototype objects,
        // and Vega-Lite dedupes inline data sources by deep-comparing their values —
        // when the main data also has exactly ONE row the lengths match, the compare
        // reaches a row's `constructor.name` and throws ("Cannot read properties of
        // undefined (reading 'name')"). Named data is only matched by name, so no compare.
        // Repro: any 12-month window holding a single point, e.g. month = Jan 2025.
        const datasets: Record<string, unknown[]> = {};
        const layers: unknown[] = [
            { mark: { type: "line", point: true }, encoding: lineEnc },
        ];
        if (target != null) {
            datasets.targetRule = [{ target }];
            layers.push({
                data: { name: "targetRule" },
                mark: { type: "rule", strokeDash: [6, 4], opacity: 0.6 },
                encoding: { y: { field: "target", type: "quantitative" } },
            });
        }
        if (selectedMonth) {
            // Use the SAME field ("date") as the main layer so Vega merges both
            // into one shared x-axis. A different field name or an axis:null here
            // makes the wrapper either draw a second axis or suppress the shared
            // one entirely — dropping every month label whenever a month is selected.
            datasets.selectedMonthRule = [{ date: selectedMonth }];
            layers.push({
                data: { name: "selectedMonthRule" },
                mark: { type: "rule", strokeDash: [2, 2], color: theme.brandForeground, opacity: 0.9 },
                encoding: { x: { field: "date", type: "temporal" } },
            });
        }
        return {
            $schema: "https://vega.github.io/schema/vega-lite/v6.json",
            params: [{ name: "hoveredSeries", value: "" }],
            ...(Object.keys(datasets).length ? { datasets } : {}),
            layer: layers,
        } as VisualizationSpec;
    }, [target, selectedMonth, isBreakdown, breakdown, showComparison, primaryLabel, comparisonLabel, theme.brandForeground]);

    // Map "YYYY-MM" → the exact report_start_date used as the month filter value.
    // Build from whichever series are plotted so month clicks resolve in both views.
    const monthByYm = useMemo(() => {
        const src = isBreakdown ? breakdown.flatMap((s) => s.rows) : primaryRows;
        return new Map(src.map((p) => [p.date.slice(0, 7), p.date]));
    }, [isBreakdown, breakdown, primaryRows]);

    const handleInteraction = useCallback((events: InteractionEvent[]) => {
        for (const e of events) {
            if (e.action !== "select") continue;
            const values = (e.selections ?? []).flatMap((s) =>
                // v5 predicates are a union: "set" predicates carry `values`,
                // "range" predicates carry min/max instead — guard before reading.
                // Each value is wrapped as `{ kind, value }` in v5 — unwrap to the raw
                // value (the date predicate's epoch-ms) so toYearMonth can read it.
                (s.predicates ?? []).flatMap((p): unknown[] =>
                    "values" in p
                        ? (p.values ?? []).map((x) =>
                              x && typeof x === "object" && "value" in x
                                  ? (x as { value: unknown }).value
                                  : x,
                          )
                        : [],
                ),
            );
            for (const v of values) {
                const ym = toYearMonth(v);
                const month = ym && monthByYm.get(ym);
                if (month) {
                    onSelectMonth(month);
                    return;
                }
            }
        }
    }, [monthByYm, onSelectMonth]);

    const subtitle = [
        targetText ? `Target ${targetText}` : null,
        selectedMonth ? `${formatMonth(selectedMonth)} — click a month to change` : null,
    ]
        .filter(Boolean)
        .join(" · ");

    return (
        <Card className="min-h-[360px]">
            <div className="flex items-start justify-between gap-m">
                <CardTitle title={heading ?? `Monthly trend · ${title}`} subtitle={subtitle || undefined} />
                {breakdownOptions && breakdownOptions.length > 1 && onBreakdownMode ? (
                    <SplitToggle
                        options={breakdownOptions}
                        value={breakdownMode ?? "combined"}
                        onChange={onBreakdownMode}
                        metric={breakdownMetric}
                    />
                ) : null}
            </div>
            {isBreakdown ? (
                <div className="mb-m flex flex-wrap items-center gap-l text-200 text-muted-foreground">
                    {breakdown.map((s, i) => (
                        <span key={s.label} className="flex items-center gap-xs">
                            <span
                                className="inline-block h-[3px] w-6 rounded-full"
                                style={{ backgroundColor: paletteColor(i) }}
                            />
                            {s.label}
                        </span>
                    ))}
                </div>
            ) : showComparison ? (
                <div className="mb-m flex flex-wrap items-center gap-l text-200 text-muted-foreground">
                    <span className="flex items-center gap-xs">
                        <span
                            className="inline-block h-[3px] w-6 rounded-full"
                            style={{ backgroundColor: theme.brandForeground }}
                        />
                        {currentLabel}
                    </span>
                    <span className="flex items-center gap-xs">
                        <span
                            className="inline-block w-6 border-t-2 border-dashed"
                            style={{ borderColor: COMPARISON_COLOR }}
                        />
                        {comparisonLabel}
                    </span>
                </div>
            ) : null}
            <div
                ref={containerRef}
                className="relative min-h-0 flex-1"
                // Reliably clear the tooltip/dim when the cursor leaves the chart
                // (Vega's own pointerout can be missed across the dim re-renders).
                onMouseLeave={() => setHover(null)}
            >
                {error ? (
                    <ErrorState error={error} />
                ) : isLoading ? (
                    <Skeleton className="h-[280px] w-full" />
                ) : data.rows.length === 0 ? (
                    <EmptyState message="No trend data for the current filters." />
                ) : (
                    <>
                        <VegaVisual
                            ref={vegaRef}
                            spec={spec}
                            data={data}
                            theme={theme}
                            style={{ height: 300 }}
                            // Every month label; our own hover tooltip (bold/dim per line)
                            // replaces the built-in crosshair; no motion so dim re-renders
                            // don't flash; no click self-highlight (we own emphasis).
                            capabilities={{
                                disableDynamicAxisLabelOverlap: true,
                                disableLineChartCrosshairTooltip: true,
                                motion: "none",
                            }}
                            onEvent={onVegaEvent}
                            onInteraction={handleInteraction}
                        />
                        {hover ? (
                            <HoverTooltip
                                hover={hover}
                                seriesList={seriesList}
                                valueMap={valueMap}
                                valueFormat={valueFormat}
                                width={containerRef.current?.clientWidth ?? 0}
                                height={containerRef.current?.clientHeight ?? 0}
                            />
                        ) : null}
                    </>
                )}
            </div>
        </Card>
    );
}

/** Custom hover tooltip: all lines' values at the month, hovered line bold + full,
 *  the rest muted. Offset from the cursor (flips near the right/bottom edges);
 *  pointer-events-none so clicks pass through to the chart (month select). */
function HoverTooltip({
    hover,
    seriesList,
    valueMap,
    valueFormat,
    width,
    height,
}: {
    hover: HoverState;
    seriesList: SeriesMeta[];
    valueMap: Map<string, Map<string, number>>;
    valueFormat: string;
    width: number;
    height: number;
}) {
    const GAP = 14;
    const flipX = hover.px > width - 180; // keep the ~160px tooltip on-screen
    const flipY = hover.py > height - 110;
    const tx = flipX ? `calc(-100% - ${GAP}px)` : `${GAP}px`;
    const ty = flipY ? `calc(-100% - ${GAP}px)` : `${GAP}px`;
    return (
        <div
            className="pointer-events-none absolute z-10"
            style={{ left: hover.px, top: hover.py, transform: `translate(${tx}, ${ty})` }}
        >
            <div className="rounded-lg border border-border bg-popover px-s py-xs text-200 shadow-md">
                <div className="mb-xxs font-medium text-popover-foreground">{formatMonth(hover.monthIso)}</div>
                {seriesList.map((s) => {
                    const v = valueMap.get(s.name)?.get(hover.monthIso) ?? null;
                    const active = s.name === hover.series;
                    return (
                        <div
                            key={s.name}
                            className={cn(
                                "flex items-center justify-between gap-l whitespace-nowrap",
                                active ? "font-semibold text-popover-foreground" : "text-muted-foreground",
                            )}
                            style={{ opacity: active ? 1 : 0.65 }}
                        >
                            <span className="flex items-center gap-xs">
                                <span
                                    className="inline-block h-[3px] w-3 rounded-full"
                                    style={{ backgroundColor: s.color, opacity: active ? 1 : 0.5 }}
                                />
                                {s.name}
                            </span>
                            <span className="font-numeric tabular-nums">{fmtValue(v, valueFormat)}</span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/** Optional "which figure" picker shown inside the active breakdown pill. */
export interface BreakdownMetricPicker {
    options: { key: string; label: string }[];
    value: string;
    onChange: (key: string) => void;
}

/**
 * Breakdown pill whose figure dropdown should open as soon as it renders. Kept at
 * module level because choosing a breakdown can swap the whole chart (e.g. the
 * volumes bars → breakdown lines), remounting the toggle and losing local state.
 */
let pendingPickerOpen: string | null = null;

/**
 * Active breakdown pill with its own figure menu. A custom menu rather than a native
 * <select>, because browsers refuse to open a select programmatically inside a
 * cross-origin iframe — which is how the Fabric portal hosts the app.
 */
function MetricPill({ label, className, metric }: { label: string; className: string; metric: BreakdownMetricPicker }) {
    const [open, setOpen] = useState(() => {
        const pending = pendingPickerOpen === label;
        if (pending) pendingPickerOpen = null;
        return pending;
    });
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: PointerEvent) => {
            if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpen(false);
        };
        document.addEventListener("pointerdown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const current = metric.options.find((m) => m.key === metric.value)?.label ?? metric.value;
    return (
        <div ref={rootRef} className="relative">
            <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={`Figure to show ${label.toLowerCase()}: ${current}`}
                className={cn(className, "flex items-center gap-xs")}
                onClick={() => setOpen((o) => !o)}
            >
                <span>{label} ·</span>
                <span className="font-semibold">{current}</span>
                <ChevronDown className={cn("icon-size-100 transition-transform", open && "rotate-180")} />
            </button>
            {open ? (
                <ul
                    role="listbox"
                    className="absolute right-0 top-full z-50 mt-xs min-w-full overflow-hidden rounded-lg border border-border bg-popover py-xs text-popover-foreground shadow-md"
                >
                    {metric.options.map((m) => {
                        const selected = m.key === metric.value;
                        return (
                            <li key={m.key} role="option" aria-selected={selected}>
                                <button
                                    type="button"
                                    // Inherit the pill's font size for every item (no text-*
                                    // size class: tailwind-merge would drop it beside a colour).
                                    className={[
                                        "w-full whitespace-nowrap px-m py-xs text-left hover:bg-accent focus:bg-accent focus:outline-none",
                                        selected ? "font-semibold text-primary" : "font-medium",
                                    ].join(" ")}
                                    onClick={() => {
                                        metric.onChange(m.key);
                                        setOpen(false);
                                    }}
                                >
                                    {m.label}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
}

/**
 * Segmented control: combined aggregate line vs. one line per breakdown element.
 * With `metric`, the active breakdown pill (anything but "combined") doubles as a
 * dropdown of the figure being broken down, e.g. "By source · Opened ▾"; the
 * other breakdown pills show a chevron to hint at it.
 */
export function SplitToggle({
    options,
    value,
    onChange,
    metric,
}: {
    options: { key: string; label: string }[];
    value: string;
    onChange: (key: string) => void;
    metric?: BreakdownMetricPicker;
}) {
    const btn = (active: boolean) =>
        cn(
            "rounded-lg px-m py-xs text-100 font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-accent",
        );
    return (
        <div className="flex shrink-0 gap-xs rounded-xl border border-border bg-card p-xs">
            {options.map((o) => {
                const active = value === o.key;
                const picks = metric && o.key !== "combined";
                if (active && picks) {
                    return <MetricPill key={o.key} label={o.label} className={btn(true)} metric={metric} />;
                }
                return (
                    <button
                        key={o.key}
                        type="button"
                        aria-pressed={active}
                        className={cn(btn(active), picks && "flex items-center gap-xxs")}
                        onClick={() => {
                            // Picking a breakdown opens its figure dropdown straight away.
                            if (picks) pendingPickerOpen = o.label;
                            onChange(o.key);
                        }}
                    >
                        {o.label}
                        {picks ? <ChevronDown className="icon-size-100 opacity-60" /> : null}
                    </button>
                );
            })}
        </div>
    );
}
