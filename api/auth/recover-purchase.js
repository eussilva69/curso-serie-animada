import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { issueActivationKey, sendActivationKeyEmail } from '../lib/activation-keys.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { email } = body || {};
  if (!email) return res.status(400).json({ error: 'email obrigatório' });

  const normalizedEmail = email.trim().toLowerCase();
  const { db } = getFirebaseAdmin();

  const paymentsSnap = await db.collection('payments')
    .where('buyer_email', '==', normalizedEmail)
    .where('type', '==', 'upsell')
    .where('status', '==', 'approved')
    .limit(5)
    .get();

  if (paymentsSnap.empty) {
    return res.status(404).json({ error: 'Nenhuma compra encontrada para este e-mail.' });
  }

  let payment = null;
  paymentsSnap.forEach(doc => {
    if (!payment && !doc.data().activated) payment = { id: doc.id, ...doc.data() };
  });

  if (!payment) {
    return res.status(409).json({ error: 'Sua compra já foi ativada. Faça login normalmente.' });
  }

  let key = payment.activation_key;
  if (key) {
    const keyDoc = await db.collection('activation_keys').doc(key).get();
    if (keyDoc.exists && keyDoc.data().used) {
      return res.status(409).json({ error: 'Sua compra já foi ativada. Faça login normalmente.' });
    }
  } else {
    const issued = await issueActivationKey(db, {
      buyerEmail: normalizedEmail,
      buyerName: payment.buyer_name,
      paymentId: payment.id,
      source: 'purchase'
    });
    key = issued.key;
  }

  await sendActivationKeyEmail(normalizedEmail, payment.buyer_name, key);
  return res.status(200).json({ sent: true });
}
