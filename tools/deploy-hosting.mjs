#!/usr/bin/env node
// Deploys a built directory to Firebase Hosting through the Hosting REST API (what `firebase
// deploy --only hosting` does): create a version, upload the gzipped files it asks for, finalize,
// release. `--disable` instead creates a SITE_DISABLE release (rollback for a first deploy).
//   GCP_TOKEN="$(gcloud auth print-access-token)" node tools/deploy-hosting.mjs --site <site> --project <id> [--dir dist]
//   GCP_TOKEN=... node tools/deploy-hosting.mjs --site <site> --project <id> --disable
//   GCP_TOKEN=... node tools/deploy-hosting.mjs --site <site> --project <id> --releases
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const opt = (n, d) => (args.indexOf(`--${n}`) >= 0 ? args[args.indexOf(`--${n}`) + 1] : d);
const site = opt('site');
const project = opt('project', site);
const dir = opt('dir', 'dist');
const token = process.env.GCP_TOKEN;
if (!site || !token) throw new Error('--site and GCP_TOKEN are required');
const API = 'https://firebasehosting.googleapis.com/v1beta1';
const headers = { Authorization: `Bearer ${token}`, 'x-goog-user-project': project, 'Content-Type': 'application/json' };
async function call(method, url, body) {
  const r = await fetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

if (args.includes('--releases')) {
  const r = await call('GET', `${API}/sites/${site}/releases?pageSize=5`);
  console.log(JSON.stringify((r.releases ?? []).map((x) => ({ name: x.name.split('/').pop(), type: x.type, time: x.releaseTime, version: x.version?.name?.split('/').pop(), files: x.version?.fileCount })), null, 1));
  process.exit(0);
}
if (args.includes('--disable')) {
  const r = await call('POST', `${API}/sites/${site}/releases`, { type: 'SITE_DISABLE', message: 'rollback: disable site' });
  console.log(JSON.stringify({ release: r.name, type: r.type, time: r.releaseTime }));
  process.exit(0);
}

const config = {
  headers: [
    { glob: '/assets/**', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
    { glob: '/fonts/**', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
    { glob: '/', headers: { 'Cache-Control': 'no-cache' } },
    { glob: '/index.html', headers: { 'Cache-Control': 'no-cache' } },
    { glob: '/packs/**', headers: { 'Cache-Control': 'no-cache' } },
    { glob: '/samples/samples.json', headers: { 'Cache-Control': 'no-cache' } },
    { glob: '**', headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' } },
  ],
};

function walk(d) {
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    if (n.startsWith('.')) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(dir).map((p) => {
  const gz = gzipSync(readFileSync(p), { level: 9 });
  return { path: '/' + relative(dir, p).split(sep).join('/'), gz, hash: createHash('sha256').update(gz).digest('hex') };
});
const version = await call('POST', `${API}/sites/${site}/versions`, { config });
const pop = await call('POST', `${API}/${version.name}:populateFiles`, { files: Object.fromEntries(files.map((f) => [f.path, f.hash])) });
const need = new Set(pop.uploadRequiredHashes ?? []);
for (const f of files.filter((x) => need.has(x.hash))) {
  const r = await fetch(`${pop.uploadUrl}/${f.hash}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': project, 'Content-Type': 'application/octet-stream' }, body: f.gz });
  if (!r.ok) throw new Error(`upload ${f.path} → ${r.status}`);
}
const fin = await call('PATCH', `${API}/${version.name}?update_mask=status`, { status: 'FINALIZED' });
const rel = await call('POST', `${API}/sites/${site}/releases?versionName=${encodeURIComponent(version.name)}`, { message: 'Two Manuals web app' });
console.log(JSON.stringify({ version: version.name.split('/').pop(), files: files.length, uploaded: need.size, status: fin.status, release: rel.name.split('/').pop(), time: rel.releaseTime }));
