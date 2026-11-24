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
  car: 'sienna-2026',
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

const cases = [
  ['anonymous user reads a pack', 'ALLOW', req('get', '/packs/demo-seat__sienna-2026'), existing],
  ['signed-out read is denied', 'DENY', req('get', '/packs/demo-seat__sienna-2026', { uid: null }), existing],
  ['listing packs is denied', 'DENY', req('list', '/packs/demo-seat__sienna-2026')],
  ['valid create', 'ALLOW', req('create', '/packs/demo-seat__sienna-2026', { data: pack() })],
  ['create with 7 checks', 'ALLOW', req('create', '/packs/a__b', { data: pack({ checks: [0, 1, 2, 3, 4, 5, 6].map((i) => check(i)) }) })],
  ['check citing only the car manual', 'ALLOW', req('create', '/packs/a__b', { data: pack({ checks: [check(0, { seat_page: null })] }) })],
  ['signed-out create', 'DENY', req('create', '/packs/a__b', { uid: null, data: pack() })],
  ['createdBy is someone else', 'DENY', req('create', '/packs/a__b', { data: pack({ createdBy: 'u2' }) })],
  ['createdAt is not the request time', 'DENY', req('create', '/packs/a__b', { data: pack({ createdAt: '2020-01-01T00:00:00Z' }) })],
  ['8 checks', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => check(i)) }) })],
  ['no checks', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [] }) })],
  ['check with no page at all', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [check(0, { seat_page: null, car_page: null })] }) })],
  ['check with a page of 0', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [check(0, { car_page: 0 })] }) })],
  ['bad check in the 5th slot', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [0, 1, 2, 3].map((i) => check(i)).concat([check(4, { safety_tag: 'yes' })]) }) })],
  ['extra field on a check', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [check(0, { photo: 'data:...' })] }) })],
  ['extra field on the pack', 'DENY', req('create', '/packs/a__b', { data: pack({ childName: 'x' }) })],
  ['over-long title', 'DENY', req('create', '/packs/a__b', { data: pack({ checks: [check(0, { title: 'x'.repeat(121) })] }) })],
  ['key with uppercase or no separator', 'DENY', req('create', '/packs/Demo', { data: pack() })],
  ['update is denied', 'DENY', req('update', '/packs/demo-seat__sienna-2026', { data: pack() }), existing],
  ['delete is denied', 'DENY', req('delete', '/packs/demo-seat__sienna-2026'), existing],
  ['any other collection is closed', 'DENY', req('create', '/photos/p1', { data: { x: 1 } })],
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
