/**
 * Firebase web config, read at build time from environment variables (Vite `VITE_*`), so no
 * project keys live in the repository. Copy `.env.example` to `.env.local` (git-ignored) and fill
 * in the web app config of YOUR Firebase project (Firebase console → Project settings → Your apps).
 * The values end up in the built bundle, as every Firebase web app's config does; App Check
 * (reCAPTCHA Enterprise) is what guards the AI Logic calls.
 */
const env = import.meta.env as Record<string, string | undefined>;

function read(name: string): string {
  return (env[name] ?? '').trim();
}

export const FIREBASE_WEB_CONFIG = {
  apiKey: read('VITE_FIREBASE_API_KEY'),
  authDomain: read('VITE_FIREBASE_AUTH_DOMAIN'),
  projectId: read('VITE_FIREBASE_PROJECT_ID'),
  storageBucket: read('VITE_FIREBASE_STORAGE_BUCKET'),
  messagingSenderId: read('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  appId: read('VITE_FIREBASE_APP_ID'),
} as const;

/** reCAPTCHA Enterprise site key registered for the domains the app is served from. */
export const RECAPTCHA_ENTERPRISE_SITE_KEY = read('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');

/** Names of the variables that are missing (empty list = the app can start). */
export function missingConfig(): string[] {
  const names: Record<string, string> = {
    VITE_FIREBASE_API_KEY: FIREBASE_WEB_CONFIG.apiKey,
    VITE_FIREBASE_PROJECT_ID: FIREBASE_WEB_CONFIG.projectId,
    VITE_FIREBASE_APP_ID: FIREBASE_WEB_CONFIG.appId,
    VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: RECAPTCHA_ENTERPRISE_SITE_KEY,
  };
  return Object.entries(names)
    .filter(([, v]) => !v)
    .map(([k]) => k);
}
