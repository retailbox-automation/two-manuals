// Firestore rules on the local emulator (firebase emulators:exec). Nothing is deployed.
// Keys are made with the app's own packKey(), so a key the app writes is a key the rules accept.
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { packKey } from '../../../src/cloud/packCache';

const ED = { seat: 'Rev 2024-03', car: 'OM08082U' };
const K = packKey('Demo Seat', 'Toyota Sienna', 2026, ED); // demo-seat__toyota-sienna__2026__rev-2024-03__om08082u
const KF = packKey('Demo Seat', 'Toyota Sienna', 2026, ED, { direction: 'forward', childWeightLb: 31 });

const check = (i: number, over: Record<string, unknown> = {}) => ({
  id: `c${i}`,
  title: `Check ${i}`,
  photo_must_show: 'The tether hook closed around the anchor.',
  seat_page: 44,
  car_page: 79,
  safety_tag: true,
  ...over,
});
const pack = (uid: string, over: Record<string, unknown> = {}) => ({
  seat: 'Demo Seat',
  car: 'Toyota Sienna',
  car_year: 2026,
  seat_edition: 'rev-2024-03',
  car_edition: 'om08082u',
  checks: [0, 1, 2, 3, 4].map((i) => check(i)),
  model: 'gemini-3.5-flash-lite',
  createdBy: uid,
  createdAt: serverTimestamp(),
  ...over,
});

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-two-manuals',
    firestore: { rules: readFileSync(new URL('../../../firestore.rules', import.meta.url), 'utf8') },
  });
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
});

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const own = (uid: string, key: string, db = as(uid)) => doc(db, `users/${uid}/packs`, key);

async function seed(path: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), data);
  });
}

describe('packs/{key} — shared, read-only for clients', () => {
  it('a signed-in user reads a shared pack', async () => {
    await seed(`packs/${K}`, pack('admin', { createdAt: 1 }));
    await assertSucceeds(getDoc(doc(as('u1'), 'packs', K)));
  });
  it('signed out cannot read', async () => {
    await seed(`packs/${K}`, pack('admin', { createdAt: 1 }));
    await assertFails(getDoc(doc(anon(), 'packs', K)));
  });
  it('a client cannot plant, change, delete or list shared packs', async () => {
    await assertFails(setDoc(doc(as('u1'), 'packs', K), pack('u1')));
    await seed(`packs/${K}`, pack('admin', { createdAt: 1 }));
    await assertFails(updateDoc(doc(as('u1'), 'packs', K), { car: 'x' }));
    await assertFails(deleteDoc(doc(as('u1'), 'packs', K)));
    await assertFails(getDocs(collection(as('u1'), 'packs')));
  });
});

describe('users/{uid}/packs/{key} — own packs', () => {
  it('the owner creates a valid pack with the app key', async () => {
    await assertSucceeds(setDoc(own('u1', K), pack('u1')));
  });
  it('the owner creates a pack whose key carries child details', async () => {
    await assertSucceeds(setDoc(own('u1', KF), pack('u1')));
  });
  it('7 checks are accepted, 8 are not (expression limit holds)', async () => {
    await assertSucceeds(setDoc(own('u1', K), pack('u1', { checks: [0, 1, 2, 3, 4, 5, 6].map((i) => check(i)) })));
    await assertFails(setDoc(own('u1', KF), pack('u1', { checks: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => check(i)) })));
  });
  it('owner reads and deletes; nobody updates; another user neither reads nor writes', async () => {
    await assertSucceeds(setDoc(own('u1', K), pack('u1')));
    await assertSucceeds(getDoc(own('u1', K)));
    await assertFails(updateDoc(own('u1', K), { car: 'other' }));
    await assertFails(getDoc(doc(as('u2'), 'users/u1/packs', K)));
    await assertFails(setDoc(doc(as('u2'), 'users/u1/packs', KF), pack('u2')));
    await assertFails(getDocs(collection(as('u1'), 'users/u1/packs')));
    await assertSucceeds(deleteDoc(own('u1', K)));
  });
  it('createdBy must be the writer, createdAt the request time', async () => {
    await assertFails(setDoc(own('u1', K), pack('u1', { createdBy: 'u2' })));
    await assertFails(setDoc(own('u1', K), pack('u1', { createdAt: 1 })));
  });
  it('bad checks and extra fields are refused', async () => {
    await assertFails(setDoc(own('u1', K), pack('u1', { checks: [] })));
    await assertFails(setDoc(own('u1', K), pack('u1', { checks: [check(0, { seat_page: null, car_page: null })] })));
    await assertFails(setDoc(own('u1', K), pack('u1', { checks: [check(0, { photo: 'data:...' })] })));
    await assertFails(setDoc(own('u1', K), pack('u1', { childName: 'x' })));
  });
  it('any other collection is closed', async () => {
    await assertFails(setDoc(doc(as('u1'), 'photos', 'p1'), { x: 1 }));
  });
});

describe('model year and manual editions in the key (reg:e1ee913e)', () => {
  it('the old key without year and editions is refused', async () => {
    await assertFails(setDoc(own('u1', 'demo-seat__toyota-sienna'), pack('u1')));
    await assertFails(setDoc(own('u1', 'demo-seat__toyota-sienna__forward-31lb'), pack('u1')));
  });
  it('the year in the key must be the year in the document', async () => {
    await assertFails(setDoc(own('u1', packKey('Demo Seat', 'Toyota Sienna', 2025, ED)), pack('u1')));
    await assertSucceeds(setDoc(own('u1', packKey('Demo Seat', 'Toyota Sienna', 2025, ED)), pack('u1', { car_year: 2025 })));
  });
  it('the editions in the key must be the editions in the document', async () => {
    await assertFails(setDoc(own('u1', packKey('Demo Seat', 'Toyota Sienna', 2026, { ...ED, car: 'OM0E232U' })), pack('u1')));
    await assertFails(setDoc(own('u1', packKey('Demo Seat', 'Toyota Sienna', 2026, { ...ED, seat: 'Rev 2022-01' })), pack('u1')));
  });
  it('year and editions are required and typed', async () => {
    for (const over of [{ car_year: '2026' }, { car_year: 2026.5 }, { car_edition: 'OM08082U' }, { seat_edition: '' }]) {
      await assertFails(setDoc(own('u1', K), pack('u1', over)));
    }
    const missing = pack('u1') as Record<string, unknown>;
    delete missing.car_year;
    await assertFails(setDoc(own('u1', K), missing));
  });
});
