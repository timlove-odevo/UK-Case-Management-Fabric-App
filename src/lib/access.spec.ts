import { describe, expect, it } from "vitest";
import { OPCO_BY_DOMAIN, resolveAccess } from "@/lib/access";
import { OPCOS } from "@/snapshot/mapping";

describe("access", () => {
    it("only maps domains to OpCo display names the dashboard uses", () => {
        const known = new Set<string>(OPCOS);
        for (const [domain, opcos] of Object.entries(OPCO_BY_DOMAIN)) {
            for (const o of opcos) expect(known.has(o), `${domain} → ${o}`).toBe(true);
        }
    });

    it("scopes R&R and Trinity users to R&R and TPG", () => {
        expect(resolveAccess("a@rendallandrittner.co.uk")).toEqual({ kind: "opcos", opcos: ["R&R"] });
        expect(resolveAccess("b_trinityestates.com#EXT#@tenant.onmicrosoft.com")).toEqual({
            kind: "opcos",
            opcos: ["TPG"],
        });
    });

    it("gives internal domains full access and unknown domains none", () => {
        expect(resolveAccess("c@odevo.com")).toEqual({ kind: "all" });
        expect(resolveAccess("d@example.com")).toEqual({ kind: "none", domain: "example.com" });
    });
});
