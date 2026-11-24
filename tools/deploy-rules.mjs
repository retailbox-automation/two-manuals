// Deploys firestore.rules through the Firebase Rules REST API (no firebase-tools needed).
// Usage: GCP_TOKEN="$(gcloud auth print-access-token)" node tools/deploy-rules.mjs [projectId]
// Run tools/rules-test.mjs first; this script refuses to deploy if the rules do not compile.
import { readFileSync } from 'node:fs';

const project = process.argv[2] ?? 'rb-two-manuals-23ef';
const token = process.env.GCP_TOKEN;
if (!token) {
  console.error('GCP_TOKEN is not set');
  process.exit(2);
}
const API = `https://firebaserules.googleapis.com/v1/projects/${project}`;
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': project };
const call = async (method, url, body) => {
  const r = await fetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: j };
};

const content = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const rs = await call('POST', `${API}/rulesets`, { source: { files: [{ name: 'firestore.rules', content }] } });
if (!rs.ok) {
  console.error('ruleset create failed', rs.status, JSON.stringify(rs.body));
  process.exit(1);
}
const rulesetName = rs.body.name;
console.log('ruleset', rulesetName);

const releaseName = `projects/${project}/releases/cloud.firestore`;
const existing = await call('GET', `https://firebaserules.googleapis.com/v1/${releaseName}`);
const rel = existing.ok
  ? await call('PATCH', `https://firebaserules.googleapis.com/v1/${releaseName}`, {
      release: { name: releaseName, rulesetName },
    })
  : await call('POST', `${API}/releases`, { name: releaseName, rulesetName });
if (!rel.ok) {
  console.error('release failed', rel.status, JSON.stringify(rel.body));
  process.exit(1);
}
const back = await call('GET', `https://firebaserules.googleapis.com/v1/${releaseName}`);
console.log('release', back.body.name, '→', back.body.rulesetName, back.body.updateTime);
process.exit(back.body.rulesetName === rulesetName ? 0 : 1);
