// Public Firebase web config of the rb-two-manuals-23ef project. These values are not secrets:
// the browser key is restricted to Firebase APIs, and App Check guards the AI Logic calls.
export const FIREBASE_WEB_CONFIG = {
  apiKey: '<FIREBASE_API_KEY>',
  authDomain: 'rb-two-manuals-23ef.firebaseapp.com',
  projectId: 'rb-two-manuals-23ef',
  storageBucket: 'rb-two-manuals-23ef.firebasestorage.app',
  messagingSenderId: '<FIREBASE_MESSAGING_SENDER_ID>',
  appId: '<FIREBASE_APP_ID>',
} as const;

/** reCAPTCHA Enterprise site key (public) registered for twomanuals.retailbox-automation.com. */
export const RECAPTCHA_ENTERPRISE_SITE_KEY = '<RECAPTCHA_ENTERPRISE_SITE_KEY>';
