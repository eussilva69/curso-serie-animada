import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';
import { normalizeKey } from '../lib/activation-keys.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { key, email, password, name } = body || {};

  const normalizedKey = normalizeKey(key);
  const normalizedEmail = String(email || '').trim().toLowerCase();

  if (!normalizedKey) {
    return res.status(400).json({ error: 'Key de acesso obrigatória.' });
  }
  if (!normalizedEmail || !password) {
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Senha deve ter pelo menos 6 caracteres.' });
  }

  const { db, auth } = getFirebaseAdmin();
  const keyRef = db.collection('activation_keys').doc(normalizedKey);

  // Atomically validate and claim the activation key
  let keyData;
  try {
    keyData = await db.runTransaction(async (txn) => {
      const snap = await txn.get(keyRef);
      if (!snap.exists) {
        const err = new Error('Key inválida. Verifique se digitou corretamente.');
        err.status = 404;
        throw err;
      }
      const data = snap.data();
      if (data.used) {
        const err = new Error('Esta key já foi utilizada.');
        err.status = 410;
        throw err;
      }
      txn.update(keyRef, {
        used: true,
        used_by_email: normalizedEmail,
        used_at: FieldValue.serverTimestamp()
      });
      return data;
    });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }

  const releaseKey = async () => {
    await keyRef.update({
      used: false,
      used_by_email: null,
      used_at: null
    }).catch(() => {});
  };

  const config = await getAdminConfig(db);
  const initialCredits = config.initial_credits || 50;

  let uid;
  let isNew = false;

  // Check if user already exists in Firebase Auth
  try {
    const existing = await auth.getUserByEmail(normalizedEmail);
    uid = existing.uid;
    const existingDoc = await db.collection('users').doc(uid).get();
    if (existingDoc.exists && existingDoc.data().has_generator) {
      await releaseKey();
      return res.status(409).json({ error: 'Este e-mail já possui uma conta ativa. Faça login em Entrar.' });
    }
    await auth.updateUser(uid, {
      password,
      displayName: (name || '').trim() || existing.displayName || undefined
    });
  } catch (lookupErr) {
    if (lookupErr.code && lookupErr.code !== 'auth/user-not-found') {
      await releaseKey();
      return res.status(400).json({ error: lookupErr.message });
    }
    try {
      const created = await auth.createUser({
        email: normalizedEmail,
        password,
        displayName: (name || '').trim() || undefined
      });
      uid = created.uid;
      isNew = true;
    } catch (createErr) {
      await releaseKey();
      return res.status(400).json({ error: createErr.message });
    }
  }

  // Upsert user doc in Firestore
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  const refId = keyData.payment_id || normalizedKey;

  if (!userSnap.exists) {
    await userRef.set({
      email: normalizedEmail,
      name: (name || '').trim(),
      uid,
      has_generator: true,
      is_admin: false,
      credits: initialCredits,
      credits_reserved: 0,
      daily_tokens_used: 0,
      activation_key: normalizedKey,
      created_at: FieldValue.serverTimestamp()
    });
    await db.collection('credits_ledger').add({
      uid,
      delta: initialCredits,
      balance_after: initialCredits,
      reason: 'activation_key',
      ref_id: refId,
      created_at: FieldValue.serverTimestamp()
    });
  } else {
    const existing = userSnap.data();
    await userRef.update({
      has_generator: true,
      credits: FieldValue.increment(initialCredits),
      name: (name || '').trim() || existing.name || '',
      activation_key: normalizedKey
    });
    await db.collection('credits_ledger').add({
      uid,
      delta: initialCredits,
      balance_after: (existing.credits || 0) + initialCredits,
      reason: 'activation_key',
      ref_id: refId,
      created_at: FieldValue.serverTimestamp()
    });
  }

  // Link uid onto the activation key
  await keyRef.update({ used_by_uid: uid }).catch(() => {});

  // Update linked payment record if key came from a purchase
  if (keyData.payment_id) {
    await db.collection('payments').doc(String(keyData.payment_id)).update({
      uid,
      activated: true,
      activated_email: normalizedEmail
    }).catch(() => {});
  }

  // Generate custom token for immediate login
  const customToken = await auth.createCustomToken(uid);
  return res.status(200).json({ success: true, custom_token: customToken, uid, is_new: isNew });
}
