import { describe, expect, it } from "vitest";
import { aiCell, aiMetricValue, buildModel } from "@/ai/ai-stats";

const M = "2026-10-01";

describe("AI model covers every OpCo with tickets", () => {
    // Only Encore has AI suggestions; Premier has tickets but no AI yet.
    const model = buildModel(
        [{ domain: "encore", month: M, accepted: 6, edited: 2, rejected: 2, handled_cases: 50 }],
        { Encore: { [M]: 100 }, Premier: { [M]: 300 } },
        { Encore: { [M]: 100 }, "Premier Estates": { [M]: 300 } },
    );

    it("lists OpCos and agents without suggestions, with 0 suggestions and their ticket opened", () => {
        expect(model.opcos).toEqual(["Encore", "Premier"]);
        expect(model.agentsByOpco.Premier).toEqual(["Premier Estates"]);
        const premier = aiCell(model, { kind: "opco", opco: "Premier" }, M);
        expect(premier.opened).toBe(300);
        expect(premier.accepted + premier.edited + premier.rejected).toBe(0);
        expect(aiMetricValue(premier, "rate")).toBe(0);
        expect(aiMetricValue(premier, "accepted")).toBeNull();
    });

    it("works out the Odevo suggestion rate on all OpCos' tickets", () => {
        const all = aiCell(model, { kind: "all" }, M);
        expect(all.opened).toBe(400);
        expect(aiMetricValue(all, "rate")).toBeCloseTo(10 / 400);
    });
});
