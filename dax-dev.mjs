// Dev-only DAX runner: reads the Azure CLI token cache (DPAPI), mints a
// Power BI-scoped token via the Azure CLI public client, and runs a DAX
// query against SM_Dwellant through the executeQueries REST API.
// Usage: node dax-dev.mjs "EVALUATE ..."   |   node dax-dev.mjs --file q.dax
import { PublicClientApplication, LogLevel } from '@azure/msal-node';
import { DataProtectionScope, PersistenceCreator, PersistenceCachePlugin } from '@azure/msal-node-extensions';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const AZ_CLIENT_ID = '04b07795-8ddb-461a-bbee-02f9e1bf7b46'; // Azure CLI public client
const TENANT = '732d5009-e0ae-4ea2-87e6-9eaf7ddca52c';
const WS = 'd3047548-0579-4fb9-824a-f939e44c373d';           // ODW UK - Power BI Dev
const DATASET = '81b4b101-f486-4e8c-8bfe-6728883b3b89';      // SM_Dwellant
const POWERBI_SCOPE = 'https://analysis.windows.net/powerbi/api/.default';

let dax;
const fi = process.argv.indexOf('--file');
if (fi !== -1) dax = readFileSync(process.argv[fi + 1], 'utf8');
else dax = process.argv[2];
if (!dax) { console.error('No DAX provided'); process.exit(1); }

const cachePath = join(homedir(), '.azure', 'msal_token_cache.bin');
const persistence = await PersistenceCreator.createPersistence({
  cachePath,
  dataProtectionScope: DataProtectionScope.CurrentUser,
  serviceName: 'azure-cli',
  accountName: 'msal',
  usePlaintextFileOnLinux: false,
});
const pca = new PublicClientApplication({
  auth: { clientId: AZ_CLIENT_ID, authority: `https://login.microsoftonline.com/${TENANT}` },
  cache: { cachePlugin: new PersistenceCachePlugin(persistence) },
  system: { loggerOptions: { logLevel: LogLevel.Error, loggerCallback() {}, piiLoggingEnabled: false } },
});

const accounts = await pca.getTokenCache().getAllAccounts();
if (!accounts.length) { console.error('No accounts in Azure CLI cache — run `az login` first.'); process.exit(2); }
const account = accounts.find(a => a.username?.toLowerCase() === 'tim.love@odevo.com') || accounts[0];

let token;
try {
  const r = await pca.acquireTokenSilent({ account, scopes: [POWERBI_SCOPE] });
  token = r.accessToken;
} catch (e) {
  console.error('SILENT_FAILED:', e.message);
  process.exit(3);
}

const url = `https://api.powerbi.com/v1.0/myorg/groups/${WS}/datasets/${DATASET}/executeQueries`;
const res = await fetch(url, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ queries: [{ query: dax }], serializerSettings: { includeNulls: true } }),
});
const text = await res.text();
if (!res.ok) { console.error('HTTP', res.status, text.slice(0, 1000)); process.exit(1); }
const data = JSON.parse(text);
const tables = data.results?.[0]?.tables ?? [];
for (const t of tables) console.log(JSON.stringify(t.rows, null, 2));
