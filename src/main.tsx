//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from "react-error-boundary";

import App from './App.tsx';
import { ErrorFallback } from './ErrorFallback';
import { useAppTheme } from './hooks/use-theme';
import { ThemeContext } from './hooks/theme.context';
import { AuthProvider } from './hooks/use-auth';
import { bootstrapAuth } from './services/rayfin-auth.service';
import { AuthGate } from './components/auth-gate.component';
import { isMockMode } from './mock/config';

import "./global.css"

// The dev-only mock preview (?mock) runs on sample data and never touches
// Fabric, so we skip the auth handoff entirely (bootstrapAuth would otherwise
// throw when the Fabric env vars are absent standalone).
const mock = isMockMode();
const rayfinAuthService = mock ? null : bootstrapAuth();

function Root() {
    const { isDark, toggleTheme } = useAppTheme();

    const content = mock ? (
        <App />
    ) : (
        <AuthProvider rayfinAuthService={rayfinAuthService!}>
            <AuthGate>
                <App />
            </AuthGate>
        </AuthProvider>
    );

    return (
        <ThemeContext.Provider value={{ isDark, toggleTheme }}>
            <ErrorBoundary FallbackComponent={ErrorFallback}>{content}</ErrorBoundary>
        </ThemeContext.Provider>
    );
}

createRoot(document.getElementById('root')!).render(<Root />)
