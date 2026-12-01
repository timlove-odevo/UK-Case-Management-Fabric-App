//-----------------------------------------------------------------------
// Thin wrapper over useSemanticModelQuery: runs a DAX query against the
// case-management semantic model and parses the result table into the shape
// the components expect.
//
// In the dev-only mock preview (isMockMode, opt-in via ?mock) the DAX string
// is resolved to a synthetic result table instead of hitting Fabric, so the
// same parsers produce the same shapes with sample data. The real path is
// unchanged whenever mock mode is off.
//-----------------------------------------------------------------------

import { useMemo } from "react";
import type { QueryTable } from "@microsoft/fabric-app-data";
import { useSemanticModelQuery } from "@/hooks/use-semantic-model-query";
import { CONNECTION } from "@/queries/case-management";
import { isMockMode } from "@/mock/config";
import { mockQueryTable } from "@/mock/mock-dax";

export interface DaxResult<T> {
    data: T | undefined;
    isLoading: boolean;
    error: Error | undefined;
}

/** Run a DAX query and parse its result table. */
export function useDax<T>(query: string, parse: (t: QueryTable) => T): DaxResult<T> {
    const mock = isMockMode();

    // Hooks stay unconditional (mock is stable per session). In mock mode we
    // pass an empty query so useSemanticModelQuery never touches Fabric.
    const { data, isLoading, error } = useSemanticModelQuery({
        connection: CONNECTION,
        query: mock ? "" : query,
    });

    const parsed = useMemo<T | undefined>(() => {
        if (mock) return query ? parse(mockQueryTable(query)) : undefined;
        return data?.status === "success" ? parse(data.table) : undefined;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mock, query, data, parse]);

    if (mock) return { data: parsed, isLoading: false, error: undefined };

    const err = error ?? (data?.status === "error" ? new Error(data.error.message) : undefined);
    return { data: parsed, isLoading, error: err };
}
