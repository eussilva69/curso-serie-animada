import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { token, email, password, name } = body || {};

  if (!email || !password) return res.status(400).json({ error: 'email e senha obrigatórios' });
  if (password.length < 6) return res.status(400).json({ error: 'Senha deve ter pelo menos 6 caracteres' });

  const { db, auth } = getFirebaseAdmin();

  let tokenData = null;
  let tokenRef = null;

  if (token) {
    // Validate activation token (email link flow)
    tokenRef = db.collection('activation_tokens').doc(token);
    const tokenSnap = await tokenRef.get();
    if (!tokenSnap.exists) return res.status(404).json({ error: 'Token inválido' });
    tokenData = tokenSnap.data();
    if (tokenData.used) return res.status(410).json({ error: 'Token já utilizado' });
    if (new Date(tokenData.expires_at) < new Date()) return res.status(410).json({ error: 'Token expirado' });
    if (tokenData.email.toLowerCase() !== email.toLowerCase()) {
      return res.status(403).json({ error: 'E-mail não corresponde ao da compra' });
    }
  } else {
    // No token: check if email has an approved upsell payment
    const normalizedEmail = email.toLowerCase();
    const paymentSnap = await db.collection('payments')
      .where('buyer_email', '==', normalizedEmail)
      .where('type', '==', 'upsell')
      .where('status', '==', 'approved')
      .limit(1).get();
    if (paymentSnap.empty) {
      return res.status(403).json({ error: 'Nenhuma compra encontrada para este e-mail. Use o link recebido por e-mail após a compra.' });
    }
    tokenData = { payment_id: paymentSnap.docs[0].id };
  }

  const config = await getAdminConfig(db);
  const initialCredits = config.initial_credits || 50;

  let uid;
  let isNew = false;

  // Create or get Firebase Auth user
  try {
    const existing = await auth.getUserByEmail(email);
    uid = existing.uid;
    // Update password if user exists
    await auth.updateUser(uid, { displayName: name || existing.displayName });
  } catch {
    try {
      const created = await auth.createUser({ email, password, displayName: name || undefined });
      uid = created.uid;
      isNew = true;
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (!isNew) {
    // Update password for existing user
    try { await auth.updateUser(uid, { password }); } catch {}
  }

  // Upsert user doc in Firestore
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    await userRef.set({
      email, name: name || '', uid,
      has_generator: true, is_admin: false,
      credits: initialCredits, credits_reserved: 0,
      daily_tokens_used: 0, created_at: FieldValue.serverTimestamp()
    });
    await db.collection('credits_ledger').add({
      uid, delta: initialCredits, balance_after: initialCredits,
      reason: 'purchase', ref_id: tokenData.payment_id,
      created_at: FieldValue.serverTimestamp()
    });
  } else {
    const existing = userSnap.data();
    if (!existing.has_generator) {
      await userRef.update({ has_generator: true, credits: FieldValue.increment(initialCredits), name: name || existing.name });
      await db.collection('credits_ledger').add({
        uid, delta: initialCredits, balance_after: (existing.credits || 0) + initialCredits,
        reason: 'purchase', ref_id: tokenData.payment_id,
        created_at: FieldValue.serverTimestamp()
      });
    }
  }

  // Mark token as used and link uid
  await tokenRef.update({ used: true, used_at: FieldValue.serverTimestamp(), uid });

  // Update payment record
  if (tokenData.payment_id) {
    await db.collection('payments').doc(tokenData.payment_id).update({ uid, activated: true }).catch(() => {});
  }

  // Generate custom token for immediate login
  const customToken = await auth.createCustomToken(uid);
  return res.status(200).json({ success: true, custom_token: customToken, uid });
}
