//-----------------------------------------------------------------------
// Small Refresh button used on the tab/sources row (refreshes the tab's live
// source — PostHog on the AI tab, Lovable complaints on the Ticket tab).
//-----------------------------------------------------------------------

import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

export function RefreshButton({
    onClick,
    title,
    busy = false,
}: {
    onClick: () => void;
    title?: string;
    /** Spin the icon + disable while a refresh is in flight. */
    busy?: boolean;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            title={title}
            disabled={busy}
            aria-busy={busy}
            className="flex h-8 shrink-0 items-center gap-xs rounded-xl border border-border bg-secondary px-m text-200 text-secondary-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-80"
        >
            <RefreshCw className={cn("icon-size-100", busy && "animate-spin")} />
            {busy ? "Refreshing…" : "Refresh"}
        </button>
    );
}
