/**
 * Verifies Firebase ID tokens using jose + Google's public JWKS.
 * No Firebase Admin SDK required — only needs FIREBASE_PROJECT_ID.
 */
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { getFirebaseAdmin } from './firebase-admin.js';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS = createRemoteJWKSet(new URL(JWKS_URL));

export async function verifyAuth(req) {
  const header = req.headers['authorization'] || '';
  const raw = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!raw) throw { status: 401, message: 'Token não fornecido' };

  const { db } = getFirebaseAdmin();

  // Activation key path (ANIM-XXXX-XXXX-XXXX)
  if (/^ANIM-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(raw)) {
    const keySnap = await db.collection('activation_keys').doc(raw).get();
    if (!keySnap.exists) throw { status: 401, message: 'Key inválida' };
    const kd = keySnap.data();
    const uid = kd.buyer_email || raw;
    const userData = (await db.collection('users').doc(uid).get()).data() || {};
    return {
      uid,
      email: kd.buyer_email || '',
      hasGenerator: true,
      isAdmin: userData.is_admin === true,
      credits: 0, creditsReserved: 0, reservedUntil: null
    };
  }

  // Firebase JWT path
  let payload;
  try {
    const result = await jwtVerify(raw, JWKS, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID
    });
    payload = result.payload;
  } catch {
    throw { status: 401, message: 'Token inválido ou expirado' };
  }

  const uid = payload.sub;
  const email = payload.email || payload.user_id || uid;

  let userSnap = await db.collection('users').doc(uid).get();
  if (!userSnap.exists && email) {
    const byEmailId = await db.collection('users').doc(email).get();
    if (byEmailId.exists) {
      await db.collection('users').doc(uid).set({ ...byEmailId.data(), uid }, { merge: false });
      userSnap = await db.collection('users').doc(uid).get();
    } else {
      const byEmail = await db.collection('users').where('email', '==', email).limit(1).get();
      if (!byEmail.empty) {
        await db.collection('users').doc(uid).set({ ...byEmail.docs[0].data(), uid }, { merge: false });
        userSnap = await db.collection('users').doc(uid).get();
      }
    }
  }

  const userData = userSnap.exists ? userSnap.data() : {};
  return {
    uid,
    email: userData.email || email,
    hasGenerator: true,
    isAdmin: userData.is_admin === true,
    credits: userData.credits || 0,
    creditsReserved: userData.credits_reserved || 0,
    reservedUntil: userData.reserved_until || null
  };
}

export async function verifyAdmin(req) {
  const user = await verifyAuth(req);
  if (!user.isAdmin) throw { status: 403, message: 'Acesso negado' };
  return user;
}

export function handleAuthError(res, err) {
  const status = err.status || 500;
  const message = err.message || 'Erro de autenticação';
  return res.status(status).json({ error: message });
}
