import { getFirebaseAdmin } from '../lib/firebase-admin.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const token = req.query.token || req.body?.token;
  if (!token) return res.status(400).json({ error: 'Token obrigatório' });

  const { db } = getFirebaseAdmin();
  const snap = await db.collection('activation_tokens').doc(token).get();

  if (!snap.exists) return res.status(404).json({ error: 'Token inválido ou expirado' });

  const data = snap.data();
  if (data.used) return res.status(410).json({ error: 'Token já utilizado' });
  if (new Date(data.expires_at) < new Date()) return res.status(410).json({ error: 'Token expirado' });

  return res.status(200).json({ valid: true, email: data.email, name: data.name || '' });
}
