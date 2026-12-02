// Dev-only: trigger a Power BI dataset refresh (Direct Lake reframe) for
// SM_Dwellant using an Azure CLI token, then poll until it completes.
// Needs `az login` first.
import { execSync } from 'node:child_process';

const TENANT = '732d5009-e0ae-4ea2-87e6-9eaf7ddca52c';
const WS = 'd3047548-0579-4fb9-824a-f939e44c373d';
const DATASET = '81b4b101-f486-4e8c-8bfe-6728883b3b89'; // SM_Dwellant
const RESOURCE = 'https://analysis.windows.net/powerbi/api';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token;
try {
  token = execSync(
    `az account get-access-token --resource ${RESOURCE} --tenant ${TENANT} --query accessToken -o tsv`,
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
} catch (e) {
  console.error('Could not get a token from the Azure CLI — run `az login` first.\n', e.stderr?.toString() || e.message);
  process.exit(2);
}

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
