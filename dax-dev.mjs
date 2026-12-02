// Dev-only DAX runner: gets a Power BI token from the Azure CLI
// (`az account get-access-token`) and runs a DAX query against SM_Dwellant
// through the executeQueries REST API. Needs `az login` first.
// Usage: node dax-dev.mjs "EVALUATE ..."   |   node dax-dev.mjs --file q.dax
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const TENANT = '732d5009-e0ae-4ea2-87e6-9eaf7ddca52c';
const WS = 'd3047548-0579-4fb9-824a-f939e44c373d';           // ODW UK - Data Product Dev
const DATASET = '81b4b101-f486-4e8c-8bfe-6728883b3b89';      // SM_Dwellant
const POWERBI_RESOURCE = 'https://analysis.windows.net/powerbi/api';

let dax;
const fi = process.argv.indexOf('--file');
if (fi !== -1) dax = readFileSync(process.argv[fi + 1], 'utf8');
else dax = process.argv[2];
if (!dax) { console.error('No DAX provided'); process.exit(1); }

let token;
try {
  token = execSync(
    `az account get-access-token --resource ${POWERBI_RESOURCE} --tenant ${TENANT} --query accessToken -o tsv`,
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
} catch (e) {
  console.error('Could not get a token from the Azure CLI — run `az login` first.\n', e.stderr?.toString() || e.message);
  process.exit(2);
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
