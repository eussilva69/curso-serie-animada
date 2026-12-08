import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { normalizeKey } from '../lib/activation-keys.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const rawKey = req.query.key || req.body?.key || req.query.token || req.body?.token;
  const key = normalizeKey(rawKey);
  if (!key) return res.status(400).json({ error: 'Key obrigatória' });

  const { db } = getFirebaseAdmin();
  const snap = await db.collection('activation_keys').doc(key).get();

  if (!snap.exists) return res.status(404).json({ error: 'Key inválida' });

  const data = snap.data();
  if (data.used) return res.status(410).json({ error: 'Esta key já foi utilizada' });

  return res.status(200).json({
    valid: true,
    key: data.key,
    email: data.buyer_email || '',
    name: data.buyer_name || ''
  });
}
