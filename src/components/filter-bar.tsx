//-----------------------------------------------------------------------
// Filter controls: OpCo, Managing Agent (cascades from OpCo, snapshot only),
// and Month. Emits a new Filters object on every change.
//-----------------------------------------------------------------------

import { useMemo } from "react";
import { RotateCcw } from "lucide-react";
import { Select } from "@/components/ui";
import { formatMonth } from "@/lib/utils";
import { type Filters, type OpcoAgent } from "@/queries/case-management";

interface FilterBarProps {
    /** OpCo / managing-agent pairs (agent is "" when the source has no agent dimension). */
    options: OpcoAgent[] | undefined;
    months: string[] | undefined;
    /** Selectable task sources (snapshot only). */
    sources?: string[] | undefined;
    filters: Filters;
    /** When set, the user is restricted to this OpCo — the OpCo picker is hidden. */
    lockedOpco?: string | null;
    /** When set, the OpCo picker is limited to this set (multi-OpCo users). */
    allowedOpcos?: string[] | null;
    onChange: (filters: Filters) => void;
}

export function FilterBar({ options, months, sources, filters, lockedOpco, allowedOpcos, onChange }: FilterBarProps) {
    const opcoOptions = useMemo(() => {
        const all = Array.from(new Set((options ?? []).map((o) => o.opco))).sort();
        return allowedOpcos ? all.filter((o) => allowedOpcos.includes(o)) : all;
    }, [options, allowedOpcos]);

    const agentOptions = useMemo(
        () =>
            Array.from(
                new Set(
                    (options ?? [])
                        .filter((o) => o.agent && (!filters.opco || o.opco === filters.opco))
                        .map((o) => o.agent),
                ),
            ).sort(),
        [options, filters.opco],
    );

    const latestMonth = months && months.length ? months[months.length - 1] : null;
    const defaultOpco = lockedOpco ?? allowedOpcos?.[0] ?? null;
    const hasFilters = Boolean(
        filters.opco !== defaultOpco ||
            filters.agent ||
            filters.source ||
            (latestMonth && filters.month && filters.month !== latestMonth),
    );

    return (
        <div className="flex flex-wrap items-end gap-m">
            {lockedOpco ? null : (
                <div className="w-40">
                    <Select
                        label="OpCo"
                        value={filters.opco ?? ""}
                        onChange={(e) =>
                            onChange({ ...filters, opco: e.target.value || null, agent: null, source: null })
                        }
                    >
                        {allowedOpcos ? null : <option value="">All OpCos</option>}
                        {opcoOptions.map((o) => (
                            <option key={o} value={o}>
                                {o}
                            </option>
                        ))}
                    </Select>
                </div>
            )}

            {filters.opco && agentOptions.length ? (
                <div className="w-56">
                    <Select
                        label="Managing Agent"
                        value={filters.agent ?? ""}
                        onChange={(e) => onChange({ ...filters, agent: e.target.value || null })}
                    >
                        <option value="">All Agents</option>
                        {agentOptions.map((a) => (
                            <option key={a} value={a}>
                                {a}
                            </option>
                        ))}
                    </Select>
                </div>
            ) : null}

            {filters.opco && sources && sources.length ? (
                <div className="w-48">
                    <Select
                        label="Case Source"
                        value={filters.source ?? ""}
                        onChange={(e) => onChange({ ...filters, source: e.target.value || null })}
                    >
                        <option value="">All sources</option>
                        {sources.map((s) => (
                            <option key={s} value={s}>
                                {s}
                            </option>
                        ))}
                    </Select>
                </div>
            ) : null}

            <div className="w-40">
                <Select
                    label="Month"
                    value={filters.month ?? ""}
                    onChange={(e) => onChange({ ...filters, month: e.target.value || null })}
                >
                    {(months ?? []).map((m) => (
                        <option key={m} value={m}>
                            {formatMonth(m)}
                        </option>
                    ))}
                </Select>
            </div>

            {hasFilters ? (
                <button
                    type="button"
                    onClick={() => onChange({ opco: defaultOpco, agent: null, month: latestMonth, source: null })}
                    className="flex h-8 items-center gap-xs rounded-xl border border-border bg-secondary px-m text-200 text-secondary-foreground hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <RotateCcw className="icon-size-100" />
                    Reset
                </button>
            ) : null}
        </div>
    );
}
