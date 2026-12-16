import { describe, expect, it } from "vitest";
import { bridgeSteps } from "@/components/volumes";

const base = { date: "2026-11-01" };

describe("backlog bridge", () => {
    it("walks open at start → opened → reopened → closed → open at end when the figures reconcile", () => {
        // 100 + 40 + 5 − 30 = 115
        const steps = bridgeSteps({ ...base, openStart: 100, opened: 40, reopened: 5, closed: 30, openEnd: 115 });
        expect(steps.map((s) => s.step)).toEqual(["Open at start", "Opened", "Reopened", "Closed", "Open at end"]);
        expect(steps.map((s) => [s.from, s.to])).toEqual([[0, 100], [100, 140], [140, 145], [145, 115], [0, 115]]);
        expect(steps.map((s) => s.label)).toEqual(["100", "+40", "+5", "−30", "115"]);
    });

    it("leaves out the reopened step when there were none", () => {
        const steps = bridgeSteps({ ...base, openStart: 100, opened: 40, reopened: 0, closed: 30, openEnd: 110 });
        expect(steps.map((s) => s.step)).toEqual(["Open at start", "Opened", "Closed", "Open at end"]);
    });

    it("shows the unexplained remainder as other movements instead of hiding it", () => {
        // 100 + 40 + 5 − 30 = 115, but the source says 95 → −20 other movements.
        const steps = bridgeSteps({ ...base, openStart: 100, opened: 40, reopened: 5, closed: 30, openEnd: 95 });
        const other = steps.find((s) => s.step === "Other movements");
        expect(other).toMatchObject({ from: 115, to: 95, label: "−20" });
        expect(steps[steps.length - 1]).toMatchObject({ step: "Open at end", to: 95 });
    });
});
