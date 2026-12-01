# Case Management KPIs — build notes

A Fabric Analytics app (React + Vite + Rayfin), retargeted from the Dwellant AP KPIs template.

## Data source
Wired to the **SM_UK_CaseMgt** semantic model (connection alias `casemgt` in `fabric.yaml`,
workspace `d3047548-…`, item `c31e4cdc-428e-465e-b5d6-aa8d2a2f4e85`). Not a mockup anymore —
`MOCK_MODE = false`, so it renders only inside the Fabric portal (auth-gated). Preview via the
portal `&devUri` pointing at `http://localhost:5173`, same as Dwellant.

- `src/queries/case-management.ts` — DAX builders + parsers.
- `src/hooks/use-dax.ts` — `useDax(query, parse)` over `useSemanticModelQuery`.
- Old mock layer removed (`mock/dataset.ts` deleted; `mock/config.ts` kept only for the
  `MOCK_MODE` flag main.tsx reads).

## Model shape → app shape
`fact_incidents` (grain: `opco_name` × `report_start_date`) + `dim_calendar`. No managing-agent
dimension, so the hierarchy is **OpCo → Month** (2 levels). No stored measures — the 5 KPIs are
computed from count columns:

| KPI | expression | dir |
|-----|-----------|-----|
| Avg Resolution Days | `avg_resolution_days` weighted by closed | lower better |
| Complaints % | complaints / opened | lower better |
| Cases Reopened % | reopened / closed | lower better |
| FPOC Resolution % | first_point_resolution / closed | higher better |
| Cases Opened via Portal % | portal / opened | higher better |

`*_pct` columns in the model are 0–100; the app recomputes from counts as 0–1 fractions.
Incomplete (current/future) months are excluded. Data currently exists only for
**Rendall & Rittner** (Oct 2025 – Jul 2026); other OpCos show blank until their data lands.

## Run / build / deploy
```bash
npm install
npm run dev            # localhost:5173 (view via portal devUri)
npm run dev            # then open localhost:5173/?mock — Fabric-free UI preview (sample data)
npm run build:fabric   # typecheck + bundle
npx rayfin up          # first run creates a NEW Fabric item (no binding copied)
```

## Local UI preview without Fabric (dev only)
Append **`?mock`** to the dev URL to render the full dashboard on deterministic sample data —
no Fabric, no auth gate. It is gated on `import.meta.env.DEV`, so production builds and normal
dev (no `?mock`) always use the real model. Implementation: `src/mock/config.ts` `isMockMode()`,
`src/mock/mock-dax.ts` (synthetic result tables fed to the real parsers), and a guarded branch
in `src/hooks/use-dax.ts`. The real-data wiring (`queries/case-management.ts`, dashboard) is
untouched. In this workspace the browser-preview runs it on **port 5175** — open
`http://localhost:5175/?mock=1`.

## Dev DAX
Query the model directly with `C:\code\dwellant-ap-kpis\dax-any.mjs <datasetId> "<DAX>"`
(reuses the Azure CLI token cache).
