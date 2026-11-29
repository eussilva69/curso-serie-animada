import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { verifyAuth, handleAuthError } from '../lib/auth-middleware.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let user;
  try { user = await verifyAuth(req); } catch (err) { return handleAuthError(res, err); }
  if (!user.hasGenerator) return res.status(403).json({ error: 'Sem acesso ao gerador' });

  const { db } = getFirebaseAdmin();

  if (req.method === 'GET') {
    try {
      const snap = await db.collection('projects')
        .where('uid', '==', user.uid)
        .orderBy('updated_at', 'desc')
        .limit(50)
        .get();
      const projects = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      return res.status(200).json({ projects });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const { title, style, characters, world } = body;
    if (!title || !title.trim()) return res.status(400).json({ error: 'title obrigatório' });

    try {
      const docRef = await db.collection('projects').add({
        uid: user.uid,
        title: title.trim(),
        style: style || 'emocionante',
        characters: characters || [],
        world: world || { setting: '', visual_style: '', palette: '', recurring_locations: '' },
        episode_count: 0,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp()
      });
      const snap = await docRef.get();
      return res.status(201).json({ id: docRef.id, ...snap.data() });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
