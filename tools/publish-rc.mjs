// Publishes config/remote-config.template.json as the project's Remote Config template.
// Dry run by default (prints the diff of parameter names/values); pass --apply to publish.
// Parameters on the server that are not in the template are kept, unless --prune is given.
// Usage: GCP_TOKEN="$(gcloud auth print-access-token)" node tools/publish-rc.mjs [--apply] [--prune] [projectId]
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const prune = args.includes('--prune');
const project = args.find((a) => !a.startsWith('--')) ?? 'rb-two-manuals-23ef';
const token = process.env.GCP_TOKEN;
if (!token) {
  console.error('GCP_TOKEN is not set');
  process.exit(2);
}
const url = `https://firebaseremoteconfig.googleapis.com/v1/projects/${project}/remoteConfig`;
const headers = { Authorization: `Bearer ${token}`, 'x-goog-user-project': project };

const cur = await fetch(url, { headers });
if (!cur.ok) {
  console.error('read failed', cur.status, await cur.text());
  process.exit(1);
}
const etag = cur.headers.get('etag');
const current = await cur.json();
const next = JSON.parse(readFileSync(new URL('../config/remote-config.template.json', import.meta.url), 'utf8'));

const before = current.parameters ?? {};
for (const [k, v] of Object.entries(next.parameters)) {
  const old = before[k]?.defaultValue?.value;
  const now = v.defaultValue.value;
  console.log(`${old === undefined ? '+' : old === now ? '=' : '~'} ${k}: ${old ?? '(none)'} → ${now}`);
}
for (const k of Object.keys(before)) if (!(k in next.parameters)) console.log(`- ${k} (${prune ? 'removed' : 'kept: not in template'})`);

if (!apply) {
  console.log('dry run; pass --apply to publish');
  process.exit(0);
}
const body = { ...current, parameters: prune ? { ...next.parameters } : { ...before, ...next.parameters } };
delete body.version; // the server assigns the next version
const put = await fetch(url, {
  method: 'PUT',
  headers: { ...headers, 'Content-Type': 'application/json; UTF-8', 'If-Match': etag ?? '*' },
  body: JSON.stringify(body),
});
console.log('publish', put.status, put.ok ? `version ${(await put.json()).version?.versionNumber}` : await put.text());
process.exit(put.ok ? 0 : 1);
