#!/usr/bin/env node
// Seeds ONE shared pack into Firestore packs/{key} with admin credentials (the security rules make
// this collection read-only for clients, so only an owner can write it). Reads the pack JSON
// (public/demo-pack.json by default), validates the shape, writes it, then reads it back and
// compares field by field.
//
//   GCP_TOKEN="$(gcloud auth print-access-token)" node tools/seed-pack.mjs --project <id> [--file public/demo-pack.json] [--dry-run]
//   node tools/seed-pack.mjs --project <id> --get     (print what is stored now, for the before/after snapshot)
//   node tools/seed-pack.mjs --project <id> --delete  (rollback: remove the document)
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const project = opt('project');
const file = opt('file', 'public/demo-pack.json');
const token = process.env.GCP_TOKEN;
if (!project) throw new Error('--project is required');
if (!token) throw new Error('GCP_TOKEN is required (gcloud auth print-access-token)');

const pack = JSON.parse(readFileSync(file, 'utf8'));
const key = pack.key;
if (!/^[a-z0-9-]{1,60}__[a-z0-9-]{1,60}__(19|20|21)[0-9]{2}__[a-z0-9-]{1,40}__[a-z0-9-]{1,40}(__[a-z0-9-]{1,40})?$/.test(key)) throw new Error(`bad key ${key}`);
const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/packs/${key}`;
const headers = { Authorization: `Bearer ${token}`, 'x-goog-user-project': project, 'Content-Type': 'application/json' };

function toValue(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toValue(x)])) } };
}
function fromValue(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(fromValue);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, fromValue(x)]));
  throw new Error(`unknown value ${JSON.stringify(v)}`);
}

async function get() {
  const r = await fetch(url, { headers });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GET ${r.status} ${await r.text()}`);
  const d = await r.json();
  return Object.fromEntries(Object.entries(d.fields).map(([k, v]) => [k, fromValue(v)]));
}

if (args.includes('--get')) {
  console.log(JSON.stringify({ key, stored: await get() }, null, 1));
  process.exit(0);
}
if (args.includes('--delete')) {
  const r = await fetch(url, { method: 'DELETE', headers });
  console.log(JSON.stringify({ key, delete: r.status, after: await get() }));
  process.exit(r.ok ? 0 : 1);
}

const doc = {
  seat: pack.seat,
  car: pack.car,
  car_year: pack.car_year,
  seat_edition: pack.seat_edition,
  car_edition: pack.car_edition,
  checks: pack.checks,
  ...(pack.reminders ? { reminders: pack.reminders } : {}),
  model: pack.model,
  createdBy: 'admin-seed',
  provenance: pack.provenance,
};
for (const c of doc.checks) {
  if (!/^[a-z0-9_-]{1,64}$/.test(c.id) || !c.title || !c.photo_must_show || (c.seat_page == null && c.car_page == null)) throw new Error(`bad check ${c.id}`);
}
const fields = Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, toValue(v)]));
fields.createdAt = { timestampValue: pack.builtAt };
if (args.includes('--dry-run')) {
  console.log(JSON.stringify({ key, url, fields: Object.keys(fields), checks: doc.checks.length, reminders: doc.reminders?.length ?? 0 }));
  process.exit(0);
}
const r = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ fields }) });
if (!r.ok) throw new Error(`PATCH ${r.status} ${await r.text()}`);
const back = await get();
const same = JSON.stringify(back.checks) === JSON.stringify(doc.checks) && JSON.stringify(back.reminders ?? null) === JSON.stringify(doc.reminders ?? null) && back.seat === doc.seat && back.car === doc.car && back.car_year === doc.car_year;
console.log(JSON.stringify({ key, written: true, readBackMatches: same, checks: back.checks.length, reminders: back.reminders?.length ?? 0, createdAt: back.createdAt }));
process.exit(same ? 0 : 1);
