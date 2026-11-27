/**
 * Wires the real Firebase AI Logic models into the pure modules. UI code (screens come later)
 * and the test stand use only this.
 */
import { buildPack, packFitsRequest, type PackRequest } from './cloud/packBuilder';
import {
  FirestorePackCache,
  MemoryPackCache,
  TwoLevelPackCache,
  getOrBuildPack,
  packKey,
  type PackLookup,
} from './cloud/packCache';
import { createCloudChecker } from './cloud/cloudChecker';
import { createDeviceChecker, getDeviceStatus, type DeviceChecker } from './device/photoCheck';
import { detectDeviceModel, type DeviceModelInfo, type LanguageModelApi } from './device/modelFingerprint';
import { createRouter, type Router } from './device/router';
import { cloudCheckModel, deviceModel, deviceTextModel, packModel } from './firebase/models';
import type { PromptModel } from './ai/types';
import type { Services } from './firebase/init';

export interface TwoManuals {
  services: Services;
  device: DeviceChecker;
  router: Router;
  /** Which on-device model this browser has; decides whether the hint is shown (Gemma 4 only). */
  deviceModel: () => Promise<DeviceModelInfo>;
  getPack(req: PackRequest): Promise<PackLookup & { dropped?: Array<{ id: string; why: string }> }>;
  /** On-device text model for the offline guide (used only when the fingerprint says Gemma 4). */
  guideModel: PromptModel;
}

export function createTwoManuals(services: Services): TwoManuals {
  const { ai, config, db, uid } = services;
  const lm = (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;
  const deviceStatus = () => getDeviceStatus(lm);
  const identifyDeviceModel = () => detectDeviceModel(lm, config.fingerprint);

  const device = createDeviceChecker({
    decide: deviceModel(ai, true),
    describe: deviceModel(ai, false),
    approach: config.deviceApproach,
    timeoutMs: config.deviceTimeoutMs,
    status: deviceStatus,
  });
  const cloud = createCloudChecker({ model: cloudCheckModel(ai, config.cloudCheckModel), timeoutMs: config.cloudTimeoutMs });
  const router = createRouter({
    device,
    cloud,
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  });
  // Shared packs (prebuilt by an admin tool) are read-only; the user's own packs live under users/{uid}.
  const cache = uid
    ? new TwoLevelPackCache(
        new FirestorePackCache(db, 'packs', uid, config.packModel),
        new FirestorePackCache(db, `users/${uid}/packs`, uid, config.packModel),
      )
    : new MemoryPackCache();

  return {
    services,
    device,
    router,
    deviceModel: identifyDeviceModel,
    guideModel: deviceTextModel(ai),
    async getPack(req) {
      let dropped: Array<{ id: string; why: string }> | undefined;
      const key = packKey(req.seat, req.car, req.carYear, req.editions, req.facts);
      const lookup = await getOrBuildPack(cache, key, async () => {
        const out = await buildPack(req, packModel(ai, config.packModel), {
          minChecks: config.packMinChecks,
          maxChecks: config.packMaxChecks,
        });
        dropped = out.dropped;
        return out.pack;
      }, (p) => packFitsRequest(p, req));
      return dropped ? { ...lookup, dropped } : lookup;
    },
  };
}

// One import surface for the screens (screen B): flow rules and the plain-data view model.
export { createFlow, reduce, current, canAdvance, technicianPack, type FlowState, type FlowEvent } from './flow/stepMachine';
export { checkStrip, checkCard, whereToLook, type CheckCard, type StripItem, type Action, type Chip } from './ui/viewModel';
export type { DeviceModelInfo } from './device/modelFingerprint';
export type { RouteResult } from './device/router';
export { askGuide, whereToLookAnswer, type GuideAnswer } from './guide/offlineGuide';
export { manualQuotes, reminderList } from './ui/viewModel';
