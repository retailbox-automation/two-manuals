/**
 * Pack cache. A pack is built once per "seat × car × child details" and kept in Firestore.
 *
 * Two levels, because Spark has no Cloud Functions (no trusted server writer):
 * - packs/{key}               shared, READ-ONLY for clients; written only by an admin tool
 *                             (prebuilt packs for the demo pairs), so nobody can plant a pack
 *                             that every other parent would then receive;
 * - users/{uid}/packs/{key}   the signed-in user's own packs, created by the client.
 * Both are guarded by firestore.rules.
 * Key: {seat}__{car}__{year}__{seatEdition}__{carEdition}[__{direction}-{weight}lb] — the model
 * year and both manual editions are in the key, so a new edition or another model year of the
 * same car never gets an old pack.
 */
import { doc, getDoc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { PackSchema, type Pack } from '../schema';
import { editionId, type ChildFacts, type ManualEditions } from './packBuilder';

export interface PackCache {
  get(key: string): Promise<Pack | null>;
  put(key: string, pack: Pack): Promise<void>;
}

function slug(s: string, max: number): string {
  const v = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max);
  return v || 'unknown';
}

/** Child details that change the installation method become part of the key. */
function factsPart(f?: ChildFacts): string {
  if (!f) return '';
  const bits: string[] = [];
  if (f.direction) bits.push(f.direction);
  if (f.childWeightLb !== undefined && Number.isFinite(f.childWeightLb)) bits.push(`${Math.round(f.childWeightLb)}lb`);
  return bits.join('-');
}

/** Firestore document id: lowercase slugs joined by "__" (no slashes). */
export function packKey(seat: string, car: string, carYear: number, editions: ManualEditions, facts?: ChildFacts): string {
  const year = Number.isInteger(carYear) ? String(carYear) : 'unknown';
  const base = [slug(seat, 60), slug(car, 60), year, editionId(editions.seat) || 'unknown', editionId(editions.car) || 'unknown'].join('__');
  const f = factsPart(facts);
  return f ? `${base}__${f}` : base;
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

/** One Firestore collection of packs. `collectionPath` is "packs" or "users/{uid}/packs". */
export class FirestorePackCache implements PackCache {
  constructor(
    private db: Firestore,
    private collectionPath: string,
    /** Signed-in (anonymous) user id; written into the document as createdBy. */
    private uid: string,
    /** Cloud model that built the pack, stored for the README table and debugging. */
    private model: string,
  ) {}

  async get(key: string): Promise<Pack | null> {
    const snap = await getDoc(doc(this.db, this.collectionPath, key));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      seat: d.seat,
      car: d.car,
      car_year: d.car_year,
      seat_edition: d.seat_edition,
      car_edition: d.car_edition,
      checks: d.checks,
      ...(Array.isArray(d.reminders) ? { reminders: d.reminders } : {}),
    } as Pack;
  }

  async put(key: string, pack: Pack): Promise<void> {
    await setDoc(doc(this.db, this.collectionPath, key), {
      seat: pack.seat,
      car: pack.car,
      car_year: pack.car_year,
      seat_edition: pack.seat_edition,
      car_edition: pack.car_edition,
      // The user's own packs keep only the six fields the security rules accept for a check;
      // quotes, the installation method and reminders exist only in the shared (admin-built) packs.
      checks: pack.checks.map(({ id, title, photo_must_show, seat_page, car_page, safety_tag }) => ({
        id,
        title,
        photo_must_show,
        seat_page,
        car_page,
        safety_tag,
      })),
      model: this.model,
      createdBy: this.uid,
      createdAt: serverTimestamp(),
    });
  }
}

/** Reads the shared cache first, then the user's own; writes only to the user's own. */
export class TwoLevelPackCache implements PackCache {
  constructor(
    private shared: PackCache,
    private user: PackCache,
  ) {}

  async get(key: string): Promise<Pack | null> {
    try {
      const p = await this.shared.get(key);
      if (p) return p;
    } catch {
      // shared read failed (offline or denied): try the user's own cache
    }
    return this.user.get(key);
  }

  async put(key: string, pack: Pack): Promise<void> {
    await this.user.put(key, pack);
  }
}

export interface PackLookup {
  pack: Pack;
  from: 'cache' | 'cloud';
  /** Set when the cache could not be written; the pack is still usable. */
  cacheError?: string;
}

/**
 * @param accept extra check of a cached pack against the request (seat, car, page ranges of the
 *               sections the caller would send); a rejected pack is rebuilt and not overwritten.
 */
export async function getOrBuildPack(
  cache: PackCache,
  key: string,
  build: () => Promise<Pack>,
  accept: (pack: Pack) => boolean = () => true,
): Promise<PackLookup> {
  let cached: Pack | null = null;
  let cachedRejected = false;
  try {
    cached = await cache.get(key);
  } catch {
    cached = null; // offline or denied: build fresh
  }
  if (cached) {
    const parsed = PackSchema.safeParse(cached);
    if (parsed.success && accept(parsed.data)) return { pack: parsed.data, from: 'cache' };
    cachedRejected = true; // rules forbid updates, so leave the bad document alone
  }
  const pack = await build();
  if (cachedRejected) return { pack, from: 'cloud' };
  try {
    await cache.put(key, pack);
    return { pack, from: 'cloud' };
  } catch (e) {
    return { pack, from: 'cloud', cacheError: e instanceof Error ? e.message : String(e) };
  }
}
