//-----------------------------------------------------------------------
// Client-side CSV export for the scorecard grids. Dependency-free: builds a
// CSV (with a UTF-8 BOM so Excel reads it correctly) from the same DataTable
// the DataGrid renders, formatting each cell to match what's on screen. Excel
// opens .csv natively and re-parses "60.0%", "1,000" etc. back into formatted
// numbers, so the downloaded sheet looks like the grid.
//-----------------------------------------------------------------------

import type { DataTable } from "@microsoft/fabric-visuals-core";

/** Digits after the decimal point in a VBA number format ("0.0%" → 1, "#,0" → 0). */
function decimalsOf(format?: string): number {
    if (!format) return 0;
    const dot = format.indexOf(".");
    if (dot === -1) return 0;
    let n = 0;
    for (let i = dot + 1; i < format.length; i++) {
        const c = format[i];
        if (c === "0" || c === "#") n++;
        else break;
    }
    return n;
}

/** Format one cell to match the DataGrid display (percent, thousands, or fixed). */
function formatCell(value: unknown, format?: string): string {
    if (value == null) return "";
    if (typeof value !== "number") return String(value);
    if (Number.isNaN(value)) return "";
    const dec = decimalsOf(format);
    if (format?.includes("%")) return `${(value * 100).toFixed(dec)}%`;
    if (format?.includes(",")) {
        return value.toLocaleString("en-GB", {
            minimumFractionDigits: dec,
            maximumFractionDigits: dec,
        });
    }
    if (format && (format.includes("0") || format.includes("#"))) return value.toFixed(dec);
    return String(value);
}

/** Escape a value for a CSV field (quote when it contains a comma, quote or newline). */
function csvField(s: string): string {
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Build CSV text (UTF-8 BOM) from a DataTable, formatting cells like the grid. */
export function tableToCsv(data: DataTable): string {
    const cols = data.columns;
    const header = cols.map((c) => csvField(c.displayName ?? c.name)).join(",");
    const lines = data.rows.map((row) =>
        cols.map((c, i) => csvField(formatCell(row[i], c.format))).join(","),
    );
    return "﻿" + [header, ...lines].join("\r\n");
}

/** Sanitise a string into a safe filename stem. */
export function safeFilename(stem: string): string {
    return stem.replace(/[^\w\-. ]+/g, " ").replace(/\s+/g, " ").trim() || "export";
}

/** Download a DataTable as a .csv file (opens in Excel). */
export function downloadTableCsv(data: DataTable, filenameStem: string): void {
    const blob = new Blob([tableToCsv(data)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeFilename(filenameStem)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}
