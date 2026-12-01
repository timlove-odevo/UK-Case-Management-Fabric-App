// Dev-only: read the opco_kpi Delta table schema from OneLake (_delta_log)
// using the Azure CLI token cache. Reports the current column names.
import { PublicClientApplication, LogLevel } from '@azure/msal-node';
import { DataProtectionScope, PersistenceCreator, PersistenceCachePlugin } from '@azure/msal-node-extensions';
import { homedir } from 'node:os';
import { join } from 'node:path';

const WS = '5cd9c64a-1289-4030-8dba-0a5ba1838d7d';   // ODW UK - Dev (lakehouse workspace)
const ITEM = 'e4f726b4-96cd-4a7e-a45b-c16a663b9ab1'; // LH_UK_Gold
const AZ_CLIENT_ID = '04b07795-8ddb-461a-bbee-02f9e1bf7b46';
const TENANT = '732d5009-e0ae-4ea2-87e6-9eaf7ddca52c';
const SCOPE = 'https://storage.azure.com/.default';

const persistence = await PersistenceCreator.createPersistence({
  cachePath: join(homedir(), '.azure', 'msal_token_cache.bin'),
  dataProtectionScope: DataProtectionScope.CurrentUser,
  serviceName: 'azure-cli', accountName: 'msal', usePlaintextFileOnLinux: false,
});
const pca = new PublicClientApplication({
  auth: { clientId: AZ_CLIENT_ID, authority: `https://login.microsoftonline.com/${TENANT}` },
  cache: { cachePlugin: new PersistenceCachePlugin(persistence) },
  system: { loggerOptions: { logLevel: LogLevel.Error, loggerCallback() {}, piiLoggingEnabled: false } },
});
const accounts = await pca.getTokenCache().getAllAccounts();
const account = accounts.find((a) => a.username?.toLowerCase() === 'tim.love@odevo.com') || accounts[0];
const { accessToken: token } = await pca.acquireTokenSilent({ account, scopes: [SCOPE] });
const h = { Authorization: `Bearer ${token}`, 'x-ms-version': '2021-08-06' };

async function tryTable(tablePath) {
  const logDir = `${ITEM}/Tables/${tablePath}/_delta_log`;
  const listUrl = `https://onelake.dfs.fabric.microsoft.com/${WS}?resource=filesystem&recursive=false&directory=${encodeURIComponent(logDir)}`;
  const res = await fetch(listUrl, { headers: h });
  if (!res.ok) return null;
  const data = await res.json();
  const jsons = (data.paths ?? [])
    .map((p) => p.name)
    .filter((n) => n.endsWith('.json'))
    .sort();
  if (!jsons.length) return { tablePath, error: 'no commit json found', paths: (data.paths ?? []).map((p) => p.name) };
  // Scan newest-first for a metaData action.
  for (const name of jsons.reverse()) {
    const c = await fetch(`https://onelake.dfs.fabric.microsoft.com/${WS}/${name}`, { headers: h });
    if (!c.ok) continue;
    const text = await c.text();
    for (const line of text.split('\n').filter(Boolean)) {
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (obj.metaData?.schemaString) {
        const schema = JSON.parse(obj.metaData.schemaString);
        return { tablePath, commit: name.split('/').pop(), columns: schema.fields.map((f) => `${f.name} : ${typeof f.type === 'string' ? f.type : JSON.stringify(f.type)}`) };
      }
    }
  }
  return { tablePath, error: 'no metaData in json commits' };
}

for (const tp of ['Rpt/opco_kpi', 'opco_kpi']) {
  const r = await tryTable(tp);
  if (r) { console.log(JSON.stringify(r, null, 2)); break; }
  else console.log(`path ${tp}: not found`);
}
