/**
 * Browser start-up: Firebase app, App Check, anonymous Auth, Remote Config and AI Logic.
 *
 * App Check: reCAPTCHA Enterprise in production. In development (`vite` dev server) the debug
 * provider is used: put a registered debug token into .env.local as VITE_APPCHECK_DEBUG_TOKEN
 * (never commit it), or leave it empty and the SDK prints a new token to the console, which
 * then has to be registered in Firebase console → App Check → Apps → Manage debug tokens.
 *
 * Everything that needs the network is optional: offline in the garage the app keeps working
 * with in-code Remote Config defaults and the on-device model.
 */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import { FIREBASE_WEB_CONFIG, RECAPTCHA_ENTERPRISE_SITE_KEY, missingConfig } from './config';
import { RC_DEFAULTS, readAppConfig, type AppConfig, type RcKey } from '../config/rc';
import { applyStringsOverride, type Strings } from '../ui/strings';
import { withTimeout } from '../ai/types';

export interface Services {
  app: FirebaseApp;
  ai: AI;
  db: Firestore;
  config: AppConfig;
  strings: Strings;
  /** Anonymous user id, or null when offline (the pack cache is skipped then). */
  uid: string | null;
  /** Where each config value came from: "remote", "default" or "static". */
  configSources: Partial<Record<RcKey, string>>;
}

declare global {
  // App Check debug switch read by the SDK (see firebase docs: app-check/web/debug-provider).
  var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;
}

export interface InitOptions {
  /** Use the App Check debug provider (default: Vite dev mode). */
  appCheckDebug?: boolean;
  /** Registered debug token; default: VITE_APPCHECK_DEBUG_TOKEN from .env.local. */
  appCheckDebugToken?: string;
  /** How long to wait for Remote Config and anonymous sign-in before going on without them. */
  networkTimeoutMs?: number;
}

export async function initFirebase(opts: InitOptions = {}): Promise<Services> {
  const missing = missingConfig();
  if (missing.length) {
    throw new Error(`Firebase config missing: ${missing.join(', ')}. Copy .env.example to .env.local and fill it in.`);
  }
  const app = initializeApp(FIREBASE_WEB_CONFIG);
  const timeout = opts.networkTimeoutMs ?? 5000;

  const debug = opts.appCheckDebug ?? import.meta.env.DEV;
  if (debug) {
    const token = opts.appCheckDebugToken ?? (import.meta.env.VITE_APPCHECK_DEBUG_TOKEN as string | undefined);
    globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = token && token.trim() ? token.trim() : true;
  }
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });

  const rc = getRemoteConfig(app);
  rc.defaultConfig = { ...RC_DEFAULTS };
  rc.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 3_600_000;
  try {
    await withTimeout(fetchAndActivate(rc), timeout, 'Remote Config');
  } catch {
    // offline or slow: keep defaults
  }
  const configSources: Partial<Record<RcKey, string>> = {};
  const config = readAppConfig((key) => {
    const v = getValue(rc, key);
    configSources[key] = v.getSource();
    return v.asString();
  });

  let uid: string | null = null;
  try {
    uid = (await withTimeout(signInAnonymously(getAuth(app)), timeout, 'anonymous sign-in')).user.uid;
  } catch {
    uid = null;
  }

  // Standard App Check tokens, not limited-use ones: with limited-use tokens the AI Logic SDK aborts
  // the request when no token can be obtained (getLimitedUseToken throws), so a browser whose
  // reCAPTCHA check fails would get no verdict at all. With standard tokens the SDK sends the request
  // with the token it has and logs a warning; whether that request is accepted is then decided by App
  // Check enforcement on the server. Standard tokens are also cached, so fewer reCAPTCHA assessments.
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  return {
    app,
    ai,
    db: getFirestore(app),
    config,
    strings: applyStringsOverride(config.uiStringsOverride),
    uid,
    configSources,
  };
}
