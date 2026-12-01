//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import { Dashboard } from "@/components/dashboard";
import { DATA_SOURCE } from "@/data-source";
import { LiveDataGate } from "@/live/case-live";

function App() {
    // In live mode, load the real model rows into the selectors before rendering.
    if (DATA_SOURCE === "live") {
        return (
            <LiveDataGate>
                <Dashboard />
            </LiveDataGate>
        );
    }
    return <Dashboard />;
}

export default App;
