import { beforeEach, describe, expect, it } from "vitest";
import { SOURCE_TOTAL, type SnapshotRow } from "@/snapshot/rows";
import { flowTrend, months, setActiveRows, summary, volumeTrend } from "@/snapshot/selectors";
import { EMPTY_FILTERS } from "@/queries/case-management";
import { parseDwellant } from "@/live/case-live";
import type { QueryTable } from "@microsoft/fabric-app-data";

const MONTH = "2026-11-01";

function row(over: Partial<SnapshotRow>): SnapshotRow {
    return {
        agent: "Encore", month: MONTH, source: "Phone",
        openStart: 0, opened: 0, closed: 0, reopened: 0, openEnd: 0,
        complaints: 0, fpoc: 0, portal: 0, resClosed: 0, res90Closed: 0, closed90: 0,
        realPortal: true,
        ...over,
    };
}

describe("open at end + avg resolution days (90d raised)", () => {
    beforeEach(() => {
        setActiveRows([
            // Dwellant: 10 closed, 90d avg 4 days → weight 40; open at end 120.
            row({ agent: "Encore", opco: "Encore", closed: 10, resClosed: 60, res90Closed: 40, closed90: 10, openEnd: 120 }),
            // Dwellant: 30 closed, 90d avg 2 days → weight 60; open at end 80.
            row({ agent: "Premier Estates", opco: "Premier", closed: 30, resClosed: 90, res90Closed: 60, closed90: 30, openEnd: 80 }),
            // R&R: no 90d figure, so it must not dilute the average; open at end 1000.
            row({ agent: "Rendall & Rittner", opco: "R&R", source: SOURCE_TOTAL, closed: 100, resClosed: 500, openEnd: 1000 }),
        ]);
    });

    it("weights the 90d figure by closed cases, ignoring sources without it", () => {
        // (40 + 60) / (10 + 30) = 2.5 — R&R's 100 closed are left out.
        expect(summary(EMPTY_FILTERS).get(6)).toBeCloseTo(2.5);
        // The all-cases average still includes R&R: (60 + 90 + 500) / 140.
        expect(summary(EMPTY_FILTERS).get(1)).toBeCloseTo(650 / 140);
    });

    it("is blank for R&R alone", () => {
        expect(summary({ ...EMPTY_FILTERS, opco: "R&R" }).get(6)).toBeNull();
    });

    it("is blank, not 0, for a month whose 90d figure hasn't been computed", () => {
        // case_kpi_by_source has a blank resolution_days_90d_x_closed on such rows.
        const blank = parseDwellant({
            columns: [],
            rows: [["Encore", "Encore", MONTH, "Phone", 0, 5, 25, 0, 0, 0, 0, 100, 7, null]],
        } as unknown as QueryTable);
        expect(blank[0].closed90).toBe(0);
        setActiveRows(blank);
        expect(summary(EMPTY_FILTERS).get(6)).toBeNull();
        expect(summary(EMPTY_FILTERS).get(1)).toBeCloseTo(4);
    });

    it("sums cases open at end of period", () => {
        const pt = flowTrend(EMPTY_FILTERS, "openEnd").find((p) => p.date.startsWith("2026-11"));
        expect(pt?.value).toBe(1200);
    });
});

describe("Dwellant opened", () => {
    it("takes reopened out of opened (Dwellant counts them as opened too)", () => {
        const [r] = parseDwellant({
            columns: [],
            rows: [["Encore", "Encore", MONTH, "Phone", 100, 40, 30, 5, 0, 0, 0, 0, 110, 0]],
        } as unknown as QueryTable);
        expect(r.opened).toBe(35);
        expect(r.reopened).toBe(5);
        // So the bridge ties: 100 + 35 new + 5 reopened − 30 closed = 110 open at end.
        expect(r.openStart + r.opened + r.reopened - r.closed).toBe(r.openEnd);
    });
});

describe("volume trend", () => {
    it("gives all five counts per month, with the month before for comparison", () => {
        setActiveRows([
            row({ month: "2026-10-01", openStart: 90, opened: 30, closed: 20, reopened: 1, openEnd: 100 }),
            row({ month: "2026-11-01", openStart: 100, opened: 40, closed: 30, reopened: 2, openEnd: 110 }),
        ]);
        const pts = volumeTrend({ ...EMPTY_FILTERS, month: "2026-11-01" }, 1);
        expect(pts).toEqual([
            { date: "2026-10-01", openStart: 90, opened: 30, closed: 20, reopened: 1, openEnd: 100 },
            { date: "2026-11-01", openStart: 100, opened: 40, closed: 30, reopened: 2, openEnd: 110 },
        ]);
    });
});

describe("month list", () => {
    it("starts at the first month with closed or backlog figures, keeping later gaps", () => {
        setActiveRows([
            // Opened-only history (like R&R before Oct 2025) → left off.
            row({ agent: "Rendall & Rittner", opco: "R&R", source: SOURCE_TOTAL, month: "2025-08-01", opened: 50 }),
            row({ agent: "Rendall & Rittner", opco: "R&R", source: SOURCE_TOTAL, month: "2025-09-01", opened: 60 }),
            row({ month: "2025-10-01", opened: 40, closed: 30, openEnd: 100 }),
            // A later month with no closures still shows.
            row({ month: "2025-11-01", opened: 20 }),
            row({ month: "2025-12-01", opened: 35, closed: 25, openEnd: 110 }),
        ]);
        expect(months()).toEqual(["2025-10-01", "2025-11-01", "2025-12-01"]);
    });
});
