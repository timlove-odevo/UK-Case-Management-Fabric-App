//-----------------------------------------------------------------------
// Vegner complaints from the Lovable app ("customerexperienceos").
//
// Read server-side via the Rayfin Function `vegnerComplaints`, which calls the
// Lovable public API with the `x-api-key` secret — the key never reaches the
// browser. The function returns per month × team rows; we sum teams to a monthly
// total for the Vegner / All-OpCos Complaints KPI.
//
// On any failure (slow, down, auth) we fall back to the LAST LOADED value
// (cached in localStorage), never to the snapshot (whose complaints disappear
// once Lovable is the source). The mock preview has no auth, so it cannot reach
// the endpoint and shows "Unavailable" — we never fabricate values.
//-----------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import type { RayfinClient } from "@microsoft/rayfin-client";
import { isMockMode } from "@/mock/config";
import { getRayfinClient } from "@/lib/rayfin-client";
import type { AppFunctionsSchema } from "../../rayfin/functions/src/types";

export interface LovableComplaints {
    /** Vegner total complaints per ISO month ("YYYY-MM-01"), mapped agents only. */
    byMonth: Record<string, number>;
    /** Complaints per canonical managing agent per ISO month, mapped agents only. */
    byAgentMonth: Record<string, Record<string, number>>;
    /** When this was fetched (for the "last loaded" fallback). */
    loadedAt: string;
}

const CACHE_KEY = "lovable-complaints-v2";
const TIMEOUT_MS = 8000;
// Keep the loading state visible for at least this long so a refresh always shows
// feedback, even when the API responds in a few milliseconds.
const MIN_SPINNER_MS = 500;
// The feed mirrors every complaint across two team_types ("managing_agent" and
// "office"), so we count a single view to avoid double-counting. Both views have
// identical monthly totals; "managing_agent" aligns with the agent-level model.
const VIEW_TEAM_TYPE = "managing_agent";

// Lovable feed managing-agent names → canonical dashboard agent names (must match
// AGENT_OPCO in src/snapshot/mapping.ts so the breakdown lines up). Rows whose
// managing_agent isn't listed here are IGNORED — so the Vegner total and the
// per-agent breakdown count mapped agents only (null/cancelled/un-onboarded
// rows are dropped). Extend as more agents are onboarded, e.g. Dauntons Soar.
const AGENT_MAP: Record<string, string> = {
    HML: "HML PM Ltd",
    "HML PM": "HML PM Ltd",
    "HML PM Ltd": "HML PM Ltd",
    Altus: "Altus PM",
    "Altus PM": "Altus PM",
    Faraday: "Faraday Property Management Limited",
    "Faraday Property Management Limited": "Faraday Property Management Limited",
    // Pre-emptive: Dauntons Soar is a known Vegner agent (AGENT_OPCO) but has no
    // Lovable rows yet; this picks them up automatically once the feed includes it.
    "Dauntons Soar": "Dauntons Soar",
};

function readCache(): LovableComplaints | undefined {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        return raw ? (JSON.parse(raw) as LovableComplaints) : undefined;
    } catch {
        return undefined;
    }
}
function writeCache(d: LovableComplaints) {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(d));
    } catch {
        /* ignore (private mode etc.) */
    }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("Lovable request timed out")), ms);
        p.then(
            (v) => {
                clearTimeout(t);
                resolve(v);
            },
            (e) => {
                clearTimeout(t);
                reject(e);
            },
        );
    });
}

/**
 * Fetch Vegner complaints via the Rayfin Function (which calls the Lovable API
 * server-side with the x-api-key secret). The mock preview has no auth to reach
 * the endpoint, so it reports unavailable rather than fabricating values.
 */
async function fetchLovableComplaints(): Promise<LovableComplaints> {
    if (isMockMode()) {
        throw new Error("Lovable complaints are not available in the mock preview");
    }
    const client = getRayfinClient() as RayfinClient<Record<string, never>, AppFunctionsSchema>;
    const rows = await client.functions.vegnerComplaints.invoke();
    // The feed returns each complaint under BOTH a "managing_agent" team and an
    // "office" team — the two team_types are exact mirrors (identical monthly
    // totals), so summing all rows double-counts. Take a single view, map each
    // team to a canonical agent, and drop unmapped rows.
    const byMonth: Record<string, number> = {};
    const byAgentMonth: Record<string, Record<string, number>> = {};
    for (const r of rows) {
        if (r.teamType !== VIEW_TEAM_TYPE) continue;
        const agent = AGENT_MAP[(r.team ?? "").trim()];
        if (!agent) continue; // unmapped (null / cancelled / un-onboarded) → ignored
        const key = r.month?.slice(0, 10);
        if (!key) continue;
        const n = Number(r.complaints) || 0;
        byMonth[key] = (byMonth[key] ?? 0) + n;
        (byAgentMonth[agent] ??= {})[key] = (byAgentMonth[agent][key] ?? 0) + n;
    }
    return { byMonth, byAgentMonth, loadedAt: new Date().toISOString() };
}

export interface UseLovableComplaints {
    /** Live result, or the last-loaded value after a failure. Undefined if never loaded. */
    data: LovableComplaints | undefined;
    isLoading: boolean;
    failed: boolean;
    /** True when showing the last-loaded (cached) value because the latest fetch failed. */
    isStale: boolean;
    refresh: () => void;
}

export function useLovableComplaints(enabled: boolean): UseLovableComplaints {
    const [data, setData] = useState<LovableComplaints | undefined>(() => readCache());
    const [isLoading, setIsLoading] = useState(enabled);
    const [failed, setFailed] = useState(false);
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        if (!enabled) return;
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const started = Date.now();
        setIsLoading(true);
        setFailed(false);
        // Apply the result after the minimum spinner time, so refresh is visible.
        const finish = (apply: () => void) => {
            const wait = Math.max(0, MIN_SPINNER_MS - (Date.now() - started));
            timer = setTimeout(() => {
                if (!alive) return;
                apply();
                setIsLoading(false);
            }, wait);
        };
        withTimeout(fetchLovableComplaints(), TIMEOUT_MS)
            .then((d) =>
                finish(() => {
                    setData(d);
                    writeCache(d);
                }),
            )
            // Keep the last-loaded value (from state/cache) — do NOT clear it.
            .catch(() => finish(() => setFailed(true)));
        return () => {
            alive = false;
            if (timer) clearTimeout(timer);
        };
    }, [enabled, reloadKey]);

    const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
    return { data, isLoading, failed, isStale: failed && !!data, refresh };
}
