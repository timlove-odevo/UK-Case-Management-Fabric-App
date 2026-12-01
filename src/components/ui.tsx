//-----------------------------------------------------------------------
// Small shared UI primitives: Card surface, async state panels, and a
// tokenized native <select>. Kept dependency-free (no Radix) for a compact
// build; all styling uses global.css design tokens.
//-----------------------------------------------------------------------

import type { ReactNode, SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export function Card({
    className,
    children,
}: {
    className?: string;
    children: ReactNode;
}) {
    return (
        <section
            className={cn(
                "flex flex-col rounded-3xl border border-border bg-card p-l shadow-sm",
                className,
            )}
        >
            {children}
        </section>
    );
}

export function CardTitle({
    title,
    subtitle,
    action,
}: {
    title: string;
    subtitle?: string;
    action?: ReactNode;
}) {
    return (
        <div className="mb-m flex items-start justify-between gap-m">
            <div className="min-w-0">
                <h2 className="font-heading text-400 font-semibold leading-500 text-foreground">
                    {title}
                </h2>
                {subtitle ? (
                    <p className="text-200 leading-200 text-muted-foreground">{subtitle}</p>
                ) : null}
            </div>
            {action ? <div className="shrink-0">{action}</div> : null}
        </div>
    );
}

/** Loading skeleton block. */
export function Skeleton({ className }: { className?: string }) {
    return <div className={cn("animate-pulse rounded-xl bg-muted", className)} />;
}

/** Centered muted message for empty results. */
export function EmptyState({ message }: { message: string }) {
    return (
        <div className="flex h-full min-h-[120px] items-center justify-center p-l text-center text-200 text-muted-foreground">
            {message}
        </div>
    );
}

/** Destructive-styled banner for query errors. */
export function ErrorState({ error }: { error: Error }) {
    return (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-m text-200 text-destructive">
            <span className="font-semibold">Query failed.</span> {error.message}
        </div>
    );
}

export function Select({
    label,
    className,
    children,
    ...props
}: { label: string } & SelectHTMLAttributes<HTMLSelectElement>) {
    return (
        <label className="flex flex-col gap-xs">
            <span className="text-100 font-medium uppercase tracking-wide text-muted-foreground">
                {label}
            </span>
            <div className="relative">
                <select
                    className={cn(
                        "h-8 w-full appearance-none rounded-xl border border-input bg-background pl-m pr-8 text-200 text-foreground",
                        "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        className,
                    )}
                    {...props}
                >
                    {children}
                </select>
                <ChevronDown className="icon-size-200 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            </div>
        </label>
    );
}
