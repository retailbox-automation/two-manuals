/**
 * Pack cache: a pack is built once per "seat × car" pair and kept in Firestore at
 * packs/{seat}__{car}. Firestore security rules (firestore.rules) make cached packs
 * read-only and validate their shape on create.
 */
import { doc, getDoc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { PackSchema, type Pack } from '../schema';

export interface PackCache {
  get(key: string): Promise<Pack | null>;
  put(key: string, pack: Pack): Promise<void>;
}

function half(s: string): string {
  const v = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return v || 'unknown';
}

/** Firestore document id for a pair: lowercase slugs joined by "__" (no slashes). */
export function packKey(seat: string, car: string): string {
  return `${half(seat)}__${half(car)}`;
}

export class MemoryPackCache implements PackCache {
  private m = new Map<string, Pack>();
  async get(key: string): Promise<Pack | null> {
    return this.m.get(key) ?? null;
  }
  async put(key: string, pack: Pack): Promise<void> {
    this.m.set(key, pack);
  }
}

export class FirestorePackCache implements PackCache {
  constructor(
    private db: Firestore,
    /** Signed-in (anonymous) user id; written into the document as createdBy. */
    private uid: string,
    /** Cloud model that built the pack, stored for the README table and debugging. */
    private model: string,
  ) {}

  async get(key: string): Promise<Pack | null> {
    const snap = await getDoc(doc(this.db, 'packs', key));
    if (!snap.exists()) return null;
    const d = snap.data();
    return { seat: d.seat, car: d.car, checks: d.checks } as Pack;
  }

  async put(key: string, pack: Pack): Promise<void> {
    await setDoc(doc(this.db, 'packs', key), {
      seat: pack.seat,
      car: pack.car,
      checks: pack.checks,
      model: this.model,
      createdBy: this.uid,
      createdAt: serverTimestamp(),
    });
  }
}

export interface PackLookup {
  pack: Pack;
  from: 'cache' | 'cloud';
  /** Set when the cache could not be written; the pack is still usable. */
  cacheError?: string;
}

export async function getOrBuildPack(cache: PackCache, key: string, build: () => Promise<Pack>): Promise<PackLookup> {
  let cached: Pack | null = null;
  let cachedInvalid = false;
  try {
    cached = await cache.get(key);
  } catch {
    cached = null; // offline or denied: build fresh
  }
  if (cached) {
    if (PackSchema.safeParse(cached).success) return { pack: cached, from: 'cache' };
    cachedInvalid = true; // rules forbid updates, so leave the bad document alone
  }
  const pack = await build();
  if (cachedInvalid) return { pack, from: 'cloud' };
  try {
    await cache.put(key, pack);
    return { pack, from: 'cloud' };
  } catch (e) {
    return { pack, from: 'cloud', cacheError: e instanceof Error ? e.message : String(e) };
  }
}
