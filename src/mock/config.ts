//-----------------------------------------------------------------------
// Local-preview switch.
//
// The app is wired to the real SM_UK_CaseMgt semantic model and that is the
// default everywhere. This flag ONLY turns on a Fabric-free mock view for
// local development, and ONLY when the URL carries `?mock` — so production
// builds and ordinary `npm run dev` are completely unaffected.
//
//   http://localhost:5173/?mock   → sample data, no auth gate (UI preview)
//   http://localhost:5173/        → real data path (auth-gated, as normal)
//-----------------------------------------------------------------------

export function isMockMode(): boolean {
    if (!import.meta.env.DEV) return false; // never in a production build
    try {
        return new URLSearchParams(window.location.search).has("mock");
    } catch {
        return false;
    }
}
