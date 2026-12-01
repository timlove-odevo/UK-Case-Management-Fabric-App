//-----------------------------------------------------------------------
// Fabric-free local preview data (dev-only, opt-in via ?mock).
//
// This produces synthetic result tables in the SAME column layout the real
// DAX queries return, so the real parsers in queries/case-management.ts turn
// them into typed data unchanged. Nothing here runs unless isMockMode() is on
// — the real semantic-model wiring is untouched.
//
// The query builders are deterministic strings, so we recognise each query by
// signature and pull the OpCo / month filters back out of the DAX text.
//-----------------------------------------------------------------------

import type { QueryTable } from "@microsoft/fabric-app-data";
import { FLOW_METRICS } from "@/queries/case-management";

/* --------------------------- seeded PRNG --------------------------- */

function hashStr(s: string): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const draw = (...parts: (string | number)[]): number => mulberry32(hashStr(parts.join("|")))();
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* --------------------------- universe --------------------------- */

// Rendall & Rittner is the OpCo with real data; the rest make the OpCo
// scorecard look plausible in the preview.
const OPCOS = ["Rendall & Rittner", "Encore", "Premier", "Pinnacle", "Trinity", "Vegner"];

const MONTH_COUNT = 24;
const MONTHS: string[] = buildMonths();

function buildMonths(): string[] {
    const now = new Date();
    let y = now.getFullYear();
    let m = now.getMonth() - 1; // latest complete month
    while (m < 0) {
        m += 12;
        y -= 1;
    }
    const out: string[] = [];
    for (let i = MONTH_COUNT - 1; i >= 0; i--) {
        let mm = m - i;
        let yy = y;
        while (mm < 0) {
            mm += 12;
            yy -= 1;
        }
        out.push(`${yy}-${String(mm + 1).padStart(2, "0")}-01`);
    }
    return out;
}

const MONTH_INDEX = new Map(MONTHS.map((mo, i) => [mo, i]));
const LATEST = MONTHS[MONTHS.length - 1];

type FlowKey = (typeof FLOW_METRICS)[number]["key"];
const COL_TO_FLOW = new Map<string, FlowKey>(FLOW_METRICS.map((f) => [f.col, f.key]));

interface Rec {
    kpi: Record<number, number>;
    openStart: number;
    opened: number;
    closed: number;
    reopened: number;
}

const RECORDS = buildRecords();

function buildRecords(): Map<string, Rec> {
    const map = new Map<string, Rec>();
    for (const opco of OPCOS) {
        const q = draw(opco, "quality");
        const volBase = 40 + Math.floor(draw(opco, "volume") * 160);
        let openStart = Math.round(volBase * (0.6 + draw(opco, "backlog") * 1.2));

        MONTHS.forEach((month, idx) => {
            const t = MONTHS.length > 1 ? idx / (MONTHS.length - 1) : 0;
            const monthNo = Number(month.slice(5, 7));
            const seasonal = 1 + 0.12 * Math.sin(((monthNo - 1) / 12) * Math.PI * 2);

            const reopenedPct = clamp(
                0.055 + (1 - q) * 0.13 - t * 0.02 + (draw(opco, month, "reo") - 0.5) * 0.03,
                0.01,
                0.28,
            );
            const kpi: Record<number, number> = {
                1: clamp(7.6 - q * 3.6 - t * 0.9 + (draw(opco, month, "res") - 0.5) * 1.2, 1.8, 12),
                2: clamp(0.008 + (1 - q) * 0.022 - t * 0.004 + (draw(opco, month, "cmp") - 0.5) * 0.004, 0.001, 0.05),
                3: reopenedPct,
                4: clamp(0.7 + q * 0.2 + t * 0.04 + (draw(opco, month, "fpc") - 0.5) * 0.04, 0.4, 0.985),
                5: clamp(0.1 + q * 0.08 + t * 0.24 + (draw(opco, month, "por") - 0.5) * 0.05, 0.02, 0.95),
            };

            const opened = Math.max(1, Math.round(volBase * seasonal * (0.85 + draw(opco, month, "op") * 0.3)));
            const closed = Math.max(1, Math.round(opened * (0.9 + draw(opco, month, "cl") * 0.2)));
            const reopened = Math.round(closed * reopenedPct);

            map.set(`${opco}|${month}`, { kpi, openStart, opened, closed, reopened });
            openStart = Math.max(0, openStart + opened + reopened - closed);
        });
    }
    return map;
}

const KPI_IDS = [1, 2, 3, 4, 5];

interface Agg {
    kpi: Record<number, number | null>;
    flow: Record<FlowKey, number>;
}

/** Aggregate the given OpCos at one month: flow counts summed, KPI ratios volume-weighted by cases opened. */
function aggregate(opcos: string[], month: string): Agg {
    const flow = { openStart: 0, opened: 0, closed: 0, reopened: 0 } as Record<FlowKey, number>;
    const weighted: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let wsum = 0;
    for (const opco of opcos) {
        const r = RECORDS.get(`${opco}|${month}`);
        if (!r) continue;
        flow.openStart += r.openStart;
        flow.opened += r.opened;
        flow.closed += r.closed;
        flow.reopened += r.reopened;
        const w = r.opened || 1;
        wsum += w;
        for (const k of KPI_IDS) weighted[k] += r.kpi[k] * w;
    }
    const kpi: Record<number, number | null> = {};
    for (const k of KPI_IDS) kpi[k] = wsum > 0 ? weighted[k] / wsum : null;
    return { kpi, flow };
}

/* --------------------------- query text parsing --------------------------- */

function opcoFilter(query: string): string[] {
    const m = query.match(/TREATAS\(\{"([^"]+)"\}, fact_incidents\[opco_name\]\)/);
    return m ? [m[1]] : OPCOS;
}

function monthTreatas(query: string): string | null {
    const m = query.match(/TREATAS\(\{DATE\((\d+),\s*(\d+),\s*(\d+)\)\}, fact_incidents\[report_start_date\]\)/);
    return m ? `${m[1]}-${String(+m[2]).padStart(2, "0")}-01` : null;
}

/** The window anchor month for DEFINE VAR __anchor queries (handles the YoY -12 shift). */
function anchorMonth(query: string): string {
    const seg = query.split("__anchor =")[1] ?? "";
    const head = seg.split(/ VAR | EVALUATE/)[0];
    const dm = head.match(/DATE\((\d+),\s*(\d+),\s*(\d+)\)/);
    let anchor = dm ? `${dm[1]}-${String(+dm[2]).padStart(2, "0")}-01` : LATEST;
    if (/EDATE\([^)]*,\s*-12\)/.test(head)) anchor = shiftMonths(anchor, 12);
    return anchor;
}

function shiftMonths(month: string, back: number): string {
    const i = MONTH_INDEX.get(month) ?? MONTHS.length - 1;
    return MONTHS[clamp(i - back, 0, MONTHS.length - 1)];
}

function windowMonths(anchor: string, count: number): string[] {
    const i = MONTH_INDEX.get(anchor) ?? MONTHS.length - 1;
    return MONTHS.slice(Math.max(0, i - count + 1), i + 1);
}

/* --------------------------- table builders --------------------------- */

const table = (columns: string[], rows: unknown[][]): QueryTable =>
    ({ columns: columns.map((name) => ({ name })), rows }) as unknown as QueryTable;

const kpiRow = (agg: Agg): (number | null)[] => KPI_IDS.map((k) => agg.kpi[k]);
const flowRow = (agg: Agg): number[] => FLOW_METRICS.map((f) => agg.flow[f.key]);

/**
 * Resolve a DAX query string to a synthetic result table matching the layout
 * its parser expects. Recognises each query builder by signature.
 */
export function mockQueryTable(query: string): QueryTable {
    // Identity
    if (query.includes("USERPRINCIPALNAME")) {
        return table(["upn"], [["preview.user@odevo.com"]]);
    }

    // Non-measure lists: distinct OpCos / months
    if (!query.includes('"k1"')) {
        if (query.includes("fact_incidents[report_start_date]")) {
            return table(["report_start_date"], MONTHS.map((m) => [m]));
        }
        return table(["opco_name"], OPCOS.map((o) => [o]));
    }

    const opcos = opcoFilter(query);

    // Case-flow trend: [Date, value] per month
    if (query.includes('"value", SUM(fact_incidents[')) {
        const col = query.match(/"value", SUM\(fact_incidents\[(\w+)\]\)/)?.[1] ?? "";
        const key = COL_TO_FLOW.get(col) ?? "opened";
        return table(
            ["Date", "value"],
            windowMonths(anchorMonth(query), 12).map((m) => [m, aggregate(opcos, m).flow[key]]),
        );
    }

    const hasFlow = query.includes('"openStart"');

    // Month-grouped queries
    if (query.includes("dim_calendar[Date]")) {
        // Scorecard monthly detail: [Date, k1..k5, flow...] over all months (no window)
        if (hasFlow) {
            return table(
                ["Date", "k1", "k2", "k3", "k4", "k5", ...FLOW_METRICS.map((f) => f.key)],
                MONTHS.map((m) => {
                    const agg = aggregate(opcos, m);
                    return [m, ...kpiRow(agg), ...flowRow(agg)];
                }),
            );
        }
        // KPI trend: [Date, k1..k5] over the rolling 12-month window
        return table(
            ["Date", "k1", "k2", "k3", "k4", "k5"],
            windowMonths(anchorMonth(query), 12).map((m) => [m, ...kpiRow(aggregate(opcos, m))]),
        );
    }

    // OpCo scorecard: [opco, k1..k5, flow...] for the anchor month
    if (query.includes("fact_incidents[opco_name],")) {
        const month = monthTreatas(query) ?? LATEST;
        return table(
            ["opco_name", "k1", "k2", "k3", "k4", "k5", ...FLOW_METRICS.map((f) => f.key)],
            OPCOS.map((o) => {
                const agg = aggregate([o], month);
                return [o, ...kpiRow(agg), ...flowRow(agg)];
            }),
        );
    }

    // Rolling 3-month single row (current or YoY window)
    if (query.includes("__win")) {
        const win = windowMonths(anchorMonth(query), 3);
        const sums: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        for (const m of win) {
            const agg = aggregate(opcos, m);
            for (const k of KPI_IDS) {
                const v = agg.kpi[k];
                if (v == null) continue;
                sums[k] += v;
                counts[k] += 1;
            }
        }
        return table(
            ["k1", "k2", "k3", "k4", "k5"],
            [KPI_IDS.map((k) => (counts[k] > 0 ? sums[k] / counts[k] : null))],
        );
    }

    // Summary: single row of current KPI values for the selected month + scope
    const month = monthTreatas(query) ?? LATEST;
    return table(["k1", "k2", "k3", "k4", "k5"], [kpiRow(aggregate(opcos, month))]);
}
