// Dev-only: trigger a Power BI dataset refresh (Direct Lake reframe) for
// SM_Dwellant using the Azure CLI token cache, then poll until it completes.
import { PublicClientApplication, LogLevel } from '@azure/msal-node';
import { DataProtectionScope, PersistenceCreator, PersistenceCachePlugin } from '@azure/msal-node-extensions';
import { homedir } from 'node:os';
import { join } from 'node:path';

const AZ_CLIENT_ID = '04b07795-8ddb-461a-bbee-02f9e1bf7b46';
const TENANT = '732d5009-e0ae-4ea2-87e6-9eaf7ddca52c';
const WS = 'd3047548-0579-4fb9-824a-f939e44c373d';
const DATASET = '81b4b101-f486-4e8c-8bfe-6728883b3b89'; // SM_Dwellant
const SCOPE = 'https://analysis.windows.net/powerbi/api/.default';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const base = `https://api.powerbi.com/v1.0/myorg/groups/${WS}/datasets/${DATASET}`;
const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const post = await fetch(`${base}/refreshes`, { method: 'POST', headers: h, body: JSON.stringify({ notifyOption: 'NoNotification' }) });
console.log('POST /refreshes ->', post.status);
if (!post.ok) { console.error('Refresh request failed:', await post.text()); process.exit(1); }
console.log('Refresh accepted; polling status...');

for (let i = 0; i < 40; i++) {
  await sleep(3000);
  const r = await fetch(`${base}/refreshes?$top=1`, { headers: h });
  const j = await r.json();
  const st = j.value?.[0];
  console.log(`  [${i}] status=${st?.status} start=${st?.startTime ?? ''} end=${st?.endTime ?? ''}`);
  if (st?.status && st.status !== 'Unknown') {
    if (st.status !== 'Completed') { console.error('Refresh did not complete:', JSON.stringify(st)); process.exit(1); }
    console.log('✅ Refresh completed.');
    process.exit(0);
  }
}
console.error('Timed out waiting for refresh to complete.');
process.exit(1);
