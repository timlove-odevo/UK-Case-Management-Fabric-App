//-----------------------------------------------------------------------
// App-level OpCo visibility, keyed off the signed-in user's email domain.
//
// ⚠️ This is a UI visibility control, not enforceable security. The app still
// queries the model with the user's token + publishable key, so a technical
// user could read other OpCos' data directly via the API. For true row-level
// enforcement, use RLS on the semantic models. This simply scopes
// what the dashboard shows to a user's own OpCo.
//-----------------------------------------------------------------------

/** Domains that can see every OpCo (internal staff). Lowercase. */
export const FULL_ACCESS_DOMAINS = ["odevo.com", "dwellant.com"];

/**
 * Map an email domain → the OpCo(s) that domain may view.
 * Keys MUST be lowercase. A domain may be scoped to more than one OpCo.
 * Values MUST be OpCo display names from OPCOS (mapping.ts) — the names the
 * selectors and filters use ("R&R", "TPG"), not the raw model names
 * ("Rendall & Rittner", "Trinity"), or the user's dashboard matches no data.
 *
 * Pinnacle merged into Premier (2026-11), so the former Pinnacle domain now
 * maps to Premier, and Pinnacle is dropped from OPCOS / AGENT_OPCO (mapping.ts).
 */
export const OPCO_BY_DOMAIN: Record<string, string[]> = {
    "rendallandrittner.co.uk": ["R&R"],
    "encoregroup.co.uk": ["Encore"],
    "premierestates.co.uk": ["Premier"],
    "pinnaclepm.co.uk": ["Premier"],
    "vegnergroup.com": ["Vegner"],
    "b-hivepropertysolutions.com": ["Vegner"],
    "trinityestates.com": ["TPG"],
    "trinitypropertygroup.com": ["TPG"],
};

export type Access =
    | { kind: "all" }
    | { kind: "opcos"; opcos: string[] }
    | { kind: "none"; domain: string };

/**
 * Extract the email domain from a UPN, handling Entra External (guest) UPNs
 * of the form `user_realdomain.com#EXT#@tenant.onmicrosoft.com`.
 */
export function domainFromUpn(upn: string): string {
    const ext = upn.indexOf("#EXT#");
    if (ext !== -1) {
        const local = upn.slice(0, ext); // e.g. "person_realdomain.com"
        const us = local.lastIndexOf("_");
        if (us !== -1) return local.slice(us + 1).toLowerCase();
    }
    const at = upn.lastIndexOf("@");
    return at !== -1 ? upn.slice(at + 1).toLowerCase() : "";
}

/** Resolve what a signed-in user (by UPN) is allowed to see. */
export function resolveAccess(upn: string | null | undefined): Access {
    const domain = upn ? domainFromUpn(upn) : "";
    if (domain && FULL_ACCESS_DOMAINS.includes(domain)) return { kind: "all" };
    const opcos = OPCO_BY_DOMAIN[domain];
    return opcos && opcos.length ? { kind: "opcos", opcos } : { kind: "none", domain };
}
