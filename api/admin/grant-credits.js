import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { verifyAdmin, handleAuthError } from '../lib/auth-middleware.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try { await verifyAdmin(req); } catch (err) { return handleAuthError(res, err); }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const { email, credits, reason } = body;
  if (!email || !credits || credits <= 0) {
    return res.status(400).json({ error: 'email e credits (>0) obrigatórios' });
  }

  const { db } = getFirebaseAdmin();

  // Look up by email
  const byEmail = await db.collection('users').where('email', '==', email).limit(1).get();
  if (byEmail.empty) return res.status(404).json({ error: 'Usuário não encontrado' });

  const userDoc = byEmail.docs[0];
  const uid = userDoc.id;
  const userRef = db.collection('users').doc(uid);
  const snap = userDoc;

  const currentBalance = snap.data().credits || 0;
  const newBalance = currentBalance + Number(credits);

  await db.runTransaction(async (txn) => {
    txn.update(userRef, { credits: FieldValue.increment(Number(credits)) });
    const ledgerRef = db.collection('credits_ledger').doc();
    txn.set(ledgerRef, {
      uid,
      delta: Number(credits),
      balance_after: newBalance,
      reason: 'admin_grant',
      ref_id: reason || 'manual',
      created_at: FieldValue.serverTimestamp()
    });
  });

  return res.status(200).json({ success: true, uid, email, credits_granted: Number(credits), balance_after: newBalance });
}
