// Tests firestore.rules with the Firebase Rules API `projects.test` (no emulator, nothing deployed).
// Usage: GCP_TOKEN="$(gcloud auth print-access-token)" node tools/rules-test.mjs [projectId]
// Exit code 0 only when every case gets the expected ALLOW/DENY.
import { readFileSync } from 'node:fs';

const project = process.argv[2] ?? 'rb-two-manuals-23ef';
const token = process.env.GCP_TOKEN;
if (!token) {
  console.error('GCP_TOKEN is not set');
  process.exit(2);
}
const source = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const DB = '/databases/(default)/documents';
const T = '2026-11-24T00:00:00Z';

const check = (i, over = {}) => ({
  id: `c${i}`,
  title: `Check ${i}`,
  photo_must_show: 'The tether hook closed around the anchor.',
  seat_page: 44,
  car_page: 79,
  safety_tag: true,
  ...over,
});
const pack = (over = {}) => ({
  seat: 'demo-seat',
  car: 'sienna',
  car_year: 2026,
  seat_edition: 'rev-2024-03',
  car_edition: 'om08082u',
  checks: [0, 1, 2, 3, 4].map((i) => check(i)),
  model: 'gemini-3.5-flash-lite',
  createdBy: 'u1',
  createdAt: T,
  ...over,
});
const req = (method, path, { uid = 'u1', data } = {}) => ({
  ...(uid ? { auth: { uid } } : {}),
  path: `${DB}${path}`,
  method,
  time: T,
  ...(data ? { resource: { data } } : {}),
});
const existing = { data: pack() };

const U = '/users/u1/packs';
const K = 'demo-seat__sienna__2026__rev-2024-03__om08082u';
const S = `/packs/${K}`;
const without = (field) => {
  const p = pack();
  delete p[field];
  return p;
};
const cases = [
  ['anonymous user reads a shared pack', 'ALLOW', req('get', S), existing],
  ['signed-out read of a shared pack is denied', 'DENY', req('get', S, { uid: null }), existing],
  ['client cannot create a shared pack (no planting)', 'DENY', req('create', S, { data: pack() })],
  ['client cannot update a shared pack', 'DENY', req('update', S, { data: pack() }), existing],
  ['client cannot delete a shared pack', 'DENY', req('delete', S), existing],
  ['listing shared packs is denied', 'DENY', req('list', S)],
  ['owner creates a valid own pack', 'ALLOW', req('create', `${U}/${K}`, { data: pack() })],
  ['own pack key with child details', 'ALLOW', req('create', `${U}/${K}__forward-31lb`, { data: pack() })],
  ['own pack with 7 checks', 'ALLOW', req('create', `${U}/${K}`, { data: pack({ checks: [0, 1, 2, 3, 4, 5, 6].map((i) => check(i)) }) })],
  ['check citing only the car manual', 'ALLOW', req('create', `${U}/${K}`, { data: pack({ checks: [check(0, { seat_page: null })] }) })],
  ['owner reads own pack', 'ALLOW', req('get', `${U}/${K}`), existing],
  ['owner deletes own pack (to rebuild)', 'ALLOW', req('delete', `${U}/${K}`), existing],
  ['another user reads my pack', 'DENY', req('get', `${U}/${K}`, { uid: 'u2' }), existing],
  ['another user creates in my folder', 'DENY', req('create', `${U}/${K}`, { uid: 'u2', data: pack({ createdBy: 'u2' }) })],
  ['owner cannot update own pack', 'DENY', req('update', `${U}/${K}`, { data: pack() }), existing],
  ['listing own packs is denied', 'DENY', req('list', `${U}/${K}`)],
  ['signed-out create', 'DENY', req('create', `${U}/${K}`, { uid: null, data: pack() })],
  ['createdBy is someone else', 'DENY', req('create', `${U}/${K}`, { data: pack({ createdBy: 'u2' }) })],
  ['createdAt is not the request time', 'DENY', req('create', `${U}/${K}`, { data: pack({ createdAt: '2020-01-01T00:00:00Z' }) })],
  ['8 checks', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => check(i)) }) })],
  ['no checks', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [] }) })],
  ['check with no page at all', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [check(0, { seat_page: null, car_page: null })] }) })],
  ['check with a page of 0', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [check(0, { car_page: 0 })] }) })],
  ['bad check in the 5th slot', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [0, 1, 2, 3].map((i) => check(i)).concat([check(4, { safety_tag: 'yes' })]) }) })],
  ['extra field on a check', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [check(0, { photo: 'data:...' })] }) })],
  ['extra field on the pack', 'DENY', req('create', `${U}/${K}`, { data: pack({ childName: 'x' }) })],
  ['over-long title', 'DENY', req('create', `${U}/${K}`, { data: pack({ checks: [check(0, { title: 'x'.repeat(121) })] }) })],
  ['key with uppercase or no separator', 'DENY', req('create', `${U}/Demo`, { data: pack() })],
  ['any other collection is closed', 'DENY', req('create', '/photos/p1', { data: { x: 1 } })],
  // model year and manual editions (reg:e1ee913e, TM-05)
  ['old key without year and editions', 'DENY', req('create', `${U}/demo-seat__sienna`, { data: pack() })],
  ['old key with child details only', 'DENY', req('create', `${U}/demo-seat__sienna__forward-31lb`, { data: pack() })],
  ['key with seven parts', 'DENY', req('create', `${U}/${K}__forward-31lb__x`, { data: pack() })],
  ['key year is not the document year', 'DENY', req('create', `${U}/demo-seat__sienna__2025__rev-2024-03__om08082u`, { data: pack() })],
  ['key seat edition is not the document one', 'DENY', req('create', `${U}/demo-seat__sienna__2026__rev-2022-01__om08082u`, { data: pack() })],
  ['key car edition is not the document one', 'DENY', req('create', `${U}/demo-seat__sienna__2026__rev-2024-03__om0e232u`, { data: pack() })],
  ['key year that is not a year', 'DENY', req('create', `${U}/demo-seat__sienna__abcd__rev-2024-03__om08082u`, { data: pack() })],
  ['document without car_year', 'DENY', req('create', `${U}/${K}`, { data: without('car_year') })],
  ['document without seat_edition', 'DENY', req('create', `${U}/${K}`, { data: without('seat_edition') })],
  ['document without car_edition', 'DENY', req('create', `${U}/${K}`, { data: without('car_edition') })],
  ['car_year as a string', 'DENY', req('create', `${U}/${K}`, { data: pack({ car_year: '2026' }) })],
  ['car_year out of range', 'DENY', req('create', `${U}/demo-seat__sienna__1980__rev-2024-03__om08082u`, { data: pack({ car_year: 1980 }) })],
  ['edition not a lowercase slug', 'DENY', req('create', `${U}/${K}`, { data: pack({ car_edition: 'OM08082U' }) })],
  ['another model year with its own key is allowed', 'ALLOW', req('create', `${U}/demo-seat__sienna__2025__rev-2024-03__om08082u`, { data: pack({ car_year: 2025 }) })],
];

const body = {
  source: { files: [{ name: 'firestore.rules', content: source }] },
  testSuite: {
    testCases: cases.map(([, expectation, request, resource]) => ({
      expectation,
      request,
      ...(resource ? { resource } : {}),
    })),
  },
};
const res = await fetch(`https://firebaserules.googleapis.com/v1/projects/${project}:test`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': project },
  body: JSON.stringify(body),
});
const out = await res.json();
if (!res.ok) {
  console.error(JSON.stringify(out, null, 2));
  process.exit(2);
}
if (out.issues?.length) console.error('compile issues:', JSON.stringify(out.issues, null, 2));
let pass = 0;
let fail = 0;
out.testResults.forEach((r, i) => {
  const ok = r.state === 'SUCCESS';
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${cases[i][1].padEnd(5)}  ${cases[i][0]}${ok ? '' : `  ${JSON.stringify(r.debugMessages ?? r.errorPosition ?? '')}`}`);
});
console.log(`rules: ${pass} passed, ${fail} failed, ${cases.length} total`);
process.exit(fail ? 1 : 0);
