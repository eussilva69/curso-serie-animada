import { getFirebaseAdmin, FieldValue } from '../../lib/firebase-admin.js';
import { verifyAuth, handleAuthError } from '../../lib/auth-middleware.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let user;
  try { user = await verifyAuth(req); } catch (err) { return handleAuthError(res, err); }

  const projectId = req.query.id;
  if (!projectId) return res.status(400).json({ error: 'id obrigatório' });

  const { db } = getFirebaseAdmin();

  // Verify project ownership
  const projSnap = await db.collection('projects').doc(projectId).get();
  if (!projSnap.exists || projSnap.data().uid !== user.uid) {
    return res.status(403).json({ error: 'Acesso negado' });
  }

  if (req.method === 'GET') {
    const snap = await db.collection('episodes')
      .where('project_id', '==', projectId)
      .where('uid', '==', user.uid)
      .orderBy('number', 'asc')
      .get();
    return res.status(200).json({ episodes: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
  }

  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const docRef = await db.collection('episodes').add({
      project_id: projectId,
      uid: user.uid,
      number: body.number || 1,
      title: body.title || '',
      summary: body.summary || '',
      narration: body.narration || '',
      animation_prompt: body.animation_prompt || '',
      social_caption: body.social_caption || '',
      thumbnail_prompt: body.thumbnail_prompt || '',
      cta: body.cta || '',
      duration_seconds: body.duration_seconds || 60,
      format: '9:16',
      aspect_ratio: '1080x1920',
      generation_id: null,
      created_at: FieldValue.serverTimestamp()
    });

    await db.collection('projects').doc(projectId).update({
      episode_count: FieldValue.increment(1),
      updated_at: FieldValue.serverTimestamp()
    });

    const snap = await docRef.get();
    return res.status(201).json({ id: snap.id, ...snap.data() });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
