/**
 * Loads the demo pack: the shared Firestore pack (read-only for clients, written by the admin seed
 * tool) first, then the bundled copy /demo-pack.json when offline or signed out.
 */
import { doc, getDoc, type Firestore } from 'firebase/firestore';
import { packKey } from '../cloud/packCache';
import { parsePack, type Pack } from '../schema';
import { DEMO } from './demo';

export interface LoadedPack {
  pack: Pack;
  from: 'firestore' | 'bundled';
  key: string;
  /** Cloud model that built the pack and when (shown under the header). */
  model: string | null;
  builtAt: string | null;
  error?: string;
}

export function demoKey(): string {
  return packKey(DEMO.seat, DEMO.car, DEMO.carYear, DEMO.editions, DEMO.facts);
}

function stamp(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v;
  const t = v as { toDate?: () => Date };
  return typeof t.toDate === 'function' ? t.toDate().toISOString() : null;
}

async function bundled(key: string, error?: string): Promise<LoadedPack> {
  const r = await fetch('/demo-pack.json');
  if (!r.ok) throw new Error(`demo pack not found (${r.status})${error ? `; Firestore: ${error}` : ''}`);
  const d = (await r.json()) as Record<string, unknown>;
  return {
    pack: parsePack(d),
    from: 'bundled',
    key,
    model: typeof d.model === 'string' ? d.model : null,
    builtAt: typeof d.builtAt === 'string' ? d.builtAt : null,
    ...(error ? { error } : {}),
  };
}

export async function loadDemoPack(db: Firestore, signedIn: boolean): Promise<LoadedPack> {
  const key = demoKey();
  if (!signedIn) return bundled(key, 'not signed in (offline?)');
  try {
    const snap = await getDoc(doc(db, 'packs', key));
    if (!snap.exists()) return bundled(key, 'shared pack not found');
    const d = snap.data();
    return {
      pack: parsePack({
        seat: d.seat,
        car: d.car,
        car_year: d.car_year,
        seat_edition: d.seat_edition,
        car_edition: d.car_edition,
        checks: d.checks,
        ...(Array.isArray(d.reminders) ? { reminders: d.reminders } : {}),
      }),
      from: 'firestore',
      key,
      model: typeof d.model === 'string' ? d.model : null,
      builtAt: stamp(d.createdAt),
    };
  } catch (e) {
    return bundled(key, e instanceof Error ? e.message : String(e));
  }
}
