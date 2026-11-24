// Live check of the deployed Firestore rules with the real SDK (no AI quota used).
// Writes and then deletes one synthetic pack under users/{uid}/packs/.
import { describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { deleteDoc, doc, getDoc, getFirestore, setDoc, updateDoc } from 'firebase/firestore';
import { FIREBASE_WEB_CONFIG } from '../../src/firebase/config';
import { FirestorePackCache, packKey } from '../../src/cloud/packCache';
import type { Pack } from '../../src/schema';

const live = process.env.LIVE === '1';

const pack: Pack = {
  seat: 'synthetic-seat',
  car: 'synthetic-car',
  car_year: 2026,
  seat_edition: 'synthetic-1',
  car_edition: 'synthetic-1',
  checks: [1, 2, 3, 4, 5].map((i) => ({
    id: `c${i}`,
    title: `Synthetic check ${i}`,
    photo_must_show: 'A synthetic part in a synthetic photo.',
    seat_page: 10 + i,
    car_page: i === 3 ? null : 60 + i,
    safety_tag: i % 2 === 1,
  })),
};

describe.runIf(live)('deployed Firestore rules', () => {
  it('own packs: create and read; shared packs: read-only; others blocked', async () => {
    const app = initializeApp(FIREBASE_WEB_CONFIG, `rules-${Date.now()}`);
    const cred = await signInAnonymously(getAuth(app));
    const uid = cred.user.uid;
    const db = getFirestore(app);
    const key = packKey(`synthetic-seat-${Date.now()}`, 'synthetic-car', 2026, { seat: 'synthetic-1', car: 'synthetic-1' }, {
      direction: 'forward',
      childWeightLb: 31,
    });
    const own = new FirestorePackCache(db, `users/${uid}/packs`, uid, 'none');

    await own.put(key, pack);
    expect(await own.get(key)).toEqual(pack);
    await expect(updateDoc(doc(db, `users/${uid}/packs`, key), { car: 'other' })).rejects.toMatchObject({ code: 'permission-denied' });

    // shared cache: clients cannot plant a pack
    await expect(new FirestorePackCache(db, 'packs', uid, 'none').put(key, pack)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(db, 'photos', 'p1'), { x: 1 })).rejects.toMatchObject({ code: 'permission-denied' });

    // another anonymous user cannot read my pack
    const other = initializeApp(FIREBASE_WEB_CONFIG, `other-${Date.now()}`);
    await signInAnonymously(getAuth(other));
    await expect(getDoc(doc(getFirestore(other), `users/${uid}/packs`, key))).rejects.toMatchObject({ code: 'permission-denied' });

    // owner may delete (to rebuild); then the doc is gone
    await deleteDoc(doc(db, `users/${uid}/packs`, key));
    expect(await own.get(key)).toBeNull();

    await deleteApp(other);
    await deleteApp(app);
  });
});
