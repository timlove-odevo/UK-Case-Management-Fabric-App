//-----------------------------------------------------------------------
// "Data sources" strip — small right-aligned logo chips showing which systems
// drive the current view. Changes by tab and by the OpCo drilled into.
//-----------------------------------------------------------------------

import { Loader2 } from "lucide-react";
import { DATA_SOURCES, type SourceId } from "@/lib/data-sources";
import { cn } from "@/lib/utils";

export function DataSourceBar({
    sources,
    busySources,
}: {
    sources: SourceId[];
    /** Sources currently being refreshed — their logo dims and shows a spinner. */
    busySources?: ReadonlySet<SourceId>;
}) {
    if (!sources.length) return null;
    return (
        <div className="flex flex-wrap items-center justify-end gap-s">
            <span className="text-100 font-medium uppercase tracking-wide text-muted-foreground">
                Data sources
            </span>
            {sources.map((id) => {
                const { name, url, Logo } = DATA_SOURCES[id];
                const busy = busySources?.has(id) ?? false;
                return (
                    <span
                        key={id}
                        title={busy ? `${name} — refreshing…` : name}
                        aria-label={busy ? `${name}, refreshing` : name}
                        className="relative inline-flex shrink-0"
                    >
                        {url ? (
                            <img
                                src={url}
                                alt={name}
                                className={cn(
                                    "h-9 w-auto max-w-[165px] rounded-md object-contain transition-opacity",
                                    busy && "opacity-25",
                                )}
                            />
                        ) : (
                            <Logo className={cn("h-9 w-9 transition-opacity", busy && "opacity-25")} />
                        )}
                        {busy ? (
                            <span className="absolute inset-0 flex items-center justify-center">
                                <Loader2 className="icon-size-300 animate-spin text-foreground" />
                            </span>
                        ) : null}
                    </span>
                );
            })}
        </div>
    );
}
