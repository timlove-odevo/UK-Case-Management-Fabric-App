# Data-source logos

Drop the **official** brand logo (`.svg` or `.png`) for each data source here, named by its source id:

- `dynamics.svg` — Microsoft Dynamics 365 (official icon pack: https://learn.microsoft.com/dynamics365/get-started/icons)
- `dwellant.svg` — Dwellant (from dwellant.com brand assets / favicon)
- `posthog.svg` — PostHog (https://posthog.com/brand)
- `lovable.svg` — Lovable

Any file present is picked up automatically (via `import.meta.glob` in `src/lib/data-sources.tsx`)
and shown in the "Data sources" strip. Until a file is added, a neutral fallback mark is shown.

These are third-party trademarks, used only to identify the data sources feeding this internal
dashboard. Use the vendors' official assets per their brand guidelines.
