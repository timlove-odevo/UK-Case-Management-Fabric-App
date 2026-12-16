import { describe, expect, it } from "vitest";
import { bridgeSteps } from "@/components/volumes";

const base = { date: "2026-11-01", reopened: 5 };

describe("backlog bridge", () => {
    it("walks open at start → opened → closed → open at end when the figures reconcile", () => {
        const steps = bridgeSteps({ ...base, openStart: 100, opened: 40, closed: 30, openEnd: 110 });
        expect(steps.map((s) => s.step)).toEqual(["Open at start", "Opened", "Closed", "Open at end"]);
        expect(steps.map((s) => [s.from, s.to])).toEqual([[0, 100], [100, 140], [140, 110], [0, 110]]);
        expect(steps.map((s) => s.label)).toEqual(["100", "+40", "−30", "110"]);
    });

    it("shows the unexplained remainder as other movements instead of hiding it", () => {
        // 100 + 40 − 30 = 110, but the source says 95 → −15 other movements.
        const steps = bridgeSteps({ ...base, openStart: 100, opened: 40, closed: 30, openEnd: 95 });
        const other = steps.find((s) => s.step === "Other movements");
        expect(other).toMatchObject({ from: 110, to: 95, label: "−15" });
        expect(steps[steps.length - 1]).toMatchObject({ step: "Open at end", to: 95 });
    });
});
