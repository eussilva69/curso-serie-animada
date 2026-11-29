/**
 * Drop-in replacement for Firebase Admin SDK.
 * - Auth: token verification via jose + Google public JWKS (needs only FIREBASE_PROJECT_ID)
 * - Database: in-memory store with JSON persistence (api/lib/db.js)
 * - Magic links: Firebase Auth REST API (needs only FIREBASE_WEB_API_KEY)
 */
import { getDb, FieldValue, Timestamp } from './db.js';
export { FieldValue, Timestamp };

// auth shim — real verification is in auth-middleware.js via jose
// Files that destructure `const { auth, db } = getFirebaseAdmin()` get a null auth
// (auth is only used in auth/send-link.js and auth/resend-link.js, which are rewritten)
export function getFirebaseAdmin() {
  return { db: getDb(), auth: null };
}
