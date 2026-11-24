/**
 * Wires the real Firebase AI Logic models into the pure modules. UI code (screens come later)
 * and the test stand use only this.
 */
import { buildPack, type PackRequest } from './cloud/packBuilder';
import { FirestorePackCache, MemoryPackCache, getOrBuildPack, packKey, type PackLookup } from './cloud/packCache';
import { createCloudChecker } from './cloud/cloudChecker';
import { createDeviceChecker, getDeviceStatus, type DeviceChecker, type LanguageModelLike } from './device/photoCheck';
import { createRouter, type Router } from './device/router';
import { cloudCheckModel, deviceModel, packModel } from './firebase/models';
import type { Services } from './firebase/init';

export interface TwoManuals {
  services: Services;
  device: DeviceChecker;
  router: Router;
  deviceStatus: () => ReturnType<typeof getDeviceStatus>;
  getPack(req: PackRequest): Promise<PackLookup & { dropped?: Array<{ id: string; why: string }> }>;
}

export function createTwoManuals(services: Services): TwoManuals {
  const { ai, config, db, uid } = services;
  const lm = (globalThis as { LanguageModel?: LanguageModelLike }).LanguageModel;
  const deviceStatus = () => getDeviceStatus(lm);

  const device = createDeviceChecker({
    decide: deviceModel(ai, true),
    describe: deviceModel(ai, false),
    approach: config.deviceApproach,
    timeoutMs: config.deviceTimeoutMs,
    status: deviceStatus,
  });
  const cloud = createCloudChecker({ model: cloudCheckModel(ai, config.cloudCheckModel), timeoutMs: config.cloudTimeoutMs });
  const router = createRouter({ device, cloud, config });
  const cache = uid ? new FirestorePackCache(db, uid, config.packModel) : new MemoryPackCache();

  return {
    services,
    device,
    router,
    deviceStatus,
    async getPack(req) {
      let dropped: Array<{ id: string; why: string }> | undefined;
      const lookup = await getOrBuildPack(cache, packKey(req.seat, req.car), async () => {
        const out = await buildPack(req, packModel(ai, config.packModel), {
          minChecks: config.packMinChecks,
          maxChecks: config.packMaxChecks,
        });
        dropped = out.dropped;
        return out.pack;
      });
      return dropped ? { ...lookup, dropped } : lookup;
    },
  };
}
