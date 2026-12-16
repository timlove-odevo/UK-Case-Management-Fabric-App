//-----------------------------------------------------------------------
// Data-source registry + per-OpCo mapping for the "Data sources" strip shown
// above the KPI cards. Which systems feed the dashboard changes by tab and by
// the OpCo you've drilled into.
//
// EDIT POINTS:
//  - OPCO_CASE_SYSTEM: which case system(s) each OpCo's ticket data comes from.
//  - DATA_SOURCES[*].Logo: swap the lightweight inline marks for official SVGs.
//  - Lovable is defined and ready; add it to an OpCo (or the AI pipeline) to show.
//-----------------------------------------------------------------------

export type SourceId = "dynamics" | "dwellant" | "posthog" | "lovable";

interface LogoProps {
    className?: string;
}

interface DataSourceMeta {
    id: SourceId;
    name: string;
    /** Official logo URL, if a file exists at src/assets/logos/<id>.svg (see below). */
    url?: string;
    /** Fallback mark rendered when no official logo file is present. */
    Logo: (props: LogoProps) => React.ReactElement;
}

// Drop official brand SVGs into src/assets/logos/ as <id>.svg (dynamics.svg,
// dwellant.svg, posthog.svg, lovable.svg) and they're used automatically; until
// then the inline fallback marks below are shown. Vite bundles whatever is present.
const LOGO_FILES = import.meta.glob("../assets/logos/*.{svg,png,webp}", {
    eager: true,
    query: "?url",
    import: "default",
}) as Record<string, string>;
function officialLogo(id: SourceId): string | undefined {
    for (const ext of ["svg", "png", "webp"]) {
        for (const [path, url] of Object.entries(LOGO_FILES)) if (path.endsWith(`/${id}.${ext}`)) return url;
    }
    return undefined;
}

/* --------------------------- logos (lightweight inline marks) --------------------------- */

function DynamicsLogo({ className }: LogoProps) {
    return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#0b53ce" />
            <path d="M8 6h4.2a5 5 0 0 1 0 10H8V6zm2.3 2.1v5.8h1.9a2.9 2.9 0 0 0 0-5.8h-1.9z" fill="#fff" />
        </svg>
    );
}

function DwellantLogo({ className }: LogoProps) {
    return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#0f766e" />
            <path d="M12 5l6 5v1.6h-1.5V18h-9v-6.4H6V10l6-5zm0 2.5L9 9.9V16h6V9.9L12 7.5z" fill="#fff" />
        </svg>
    );
}

function PostHogLogo({ className }: LogoProps) {
    return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#1d1f27" />
            <circle cx="8" cy="12" r="2" fill="#1d4aff" />
            <circle cx="12" cy="12" r="2" fill="#f54e00" />
            <circle cx="16" cy="12" r="2" fill="#f9bd2b" />
        </svg>
    );
}

function LovableLogo({ className }: LogoProps) {
    return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#ff4d8d" />
            <path
                d="M12 17.6l-4.9-4.7a2.85 2.85 0 0 1 4.03-4.03l.87.86.87-.86a2.85 2.85 0 1 1 4.03 4.03L12 17.6z"
                fill="#fff"
            />
        </svg>
    );
}

export const DATA_SOURCES: Record<SourceId, DataSourceMeta> = {
    dynamics: { id: "dynamics", name: "Microsoft Dynamics 365", url: officialLogo("dynamics"), Logo: DynamicsLogo },
    dwellant: { id: "dwellant", name: "Dwellant", url: officialLogo("dwellant"), Logo: DwellantLogo },
    posthog: { id: "posthog", name: "PostHog", url: officialLogo("posthog"), Logo: PostHogLogo },
    lovable: { id: "lovable", name: "Lovable", url: officialLogo("lovable"), Logo: LovableLogo },
};

/* --------------------------- mapping --------------------------- */

/**
 * Case system(s) each OpCo's ticket data comes from. ⚠️ Best-guess defaults —
 * confirm/adjust. Add "lovable" to an OpCo here (or to the AI pipeline below)
 * once it goes live.
 */
export const OPCO_CASE_SYSTEM: Record<string, SourceId[]> = {
    "R&R": ["dynamics"],
    Encore: ["dwellant"],
    Premier: ["dwellant"],
    TPG: ["dwellant"],
    Vegner: ["dwellant"],
};

/**
 * Extra sources that feed specific Ticket-tab KPIs (not the core case system, and
 * NOT upstream of the AI tab). Vegner handles complaints in a Lovable app, so
 * Lovable feeds Vegner's Complaints KPI — shown on the Ticket tab only.
 */
export const OPCO_EXTRA_SOURCES: Record<string, SourceId[]> = {
    Vegner: ["lovable"],
};

/** Canonical display order for the strip. */
const ORDER: SourceId[] = ["dynamics", "dwellant", "lovable", "posthog"];

/**
 * The sources driving the dashboard for a tab + OpCo scope.
 *  - Ticket KPIs tab: the case system(s) for the scope + any extra sources (e.g. Lovable complaints).
 *  - Ticket volumes tab: the case system(s) only — volumes don't use the extras.
 *  - AI tab: PostHog (the AI pipeline) plus the case system(s) the AI reads from (no Ticket extras).
 */
export function activeSources(
    tab: "data" | "volumes" | "ai",
    opco: string | null,
    /** OpCos in scope when none is selected (e.g. the tab's visible OpCos); defaults to all. */
    allOpcos?: readonly string[],
): SourceId[] {
    const opcos = opco ? [opco] : (allOpcos ?? Object.keys(OPCO_CASE_SYSTEM));
    const ids = new Set<SourceId>(opcos.flatMap((o) => OPCO_CASE_SYSTEM[o] ?? []));
    if (tab === "data") for (const o of opcos) for (const s of OPCO_EXTRA_SOURCES[o] ?? []) ids.add(s);
    if (tab === "ai") ids.add("posthog");
    return ORDER.filter((id) => ids.has(id));
}
