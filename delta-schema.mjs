// Dev-only: read the opco_kpi Delta table schema from OneLake (_delta_log)
// using an Azure CLI token. Reports the current column names.
// Needs `az login` first.
import { execSync } from 'node:child_process';

const WS = '5cd9c64a-1289-4030-8dba-0a5ba1838d7d';   // ODW UK - Dev (lakehouse workspace)
const ITEM = 'e4f726b4-96cd-4a7e-a45b-c16a663b9ab1'; // LH_UK_Gold
const TENANT = '732d5009-e0ae-4ea2-87e6-9eaf7ddca52c';
const RESOURCE = 'https://storage.azure.com';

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
