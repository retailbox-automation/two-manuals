// Live check of the deployed Firestore rules with the real SDK (no AI quota used).
// Writes one synthetic pack under packs/synthetic-seat-<ts>__synthetic-car.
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
  it('lets an anonymous user create and read a pack, and blocks update, delete and signed-out reads', async () => {
    const app = initializeApp(FIREBASE_WEB_CONFIG, `rules-${Date.now()}`);
    const cred = await signInAnonymously(getAuth(app));
    const db = getFirestore(app);
    const key = packKey(`synthetic-seat-${Date.now()}`, 'synthetic-car');
    const cache = new FirestorePackCache(db, cred.user.uid, 'none');

    await cache.put(key, pack);
    expect(await cache.get(key)).toEqual(pack);

    await expect(updateDoc(doc(db, 'packs', key), { car: 'other' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteDoc(doc(db, 'packs', key))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(db, 'photos', 'p1'), { x: 1 })).rejects.toMatchObject({ code: 'permission-denied' });

    const anon = initializeApp(FIREBASE_WEB_CONFIG, `signed-out-${Date.now()}`);
    await expect(getDoc(doc(getFirestore(anon), 'packs', key))).rejects.toMatchObject({ code: 'permission-denied' });

    await deleteApp(anon);
    await deleteApp(app);
  });
});
