import { getFirebaseAdmin, FieldValue } from '../../lib/firebase-admin.js';
import { verifyAuth, handleAuthError } from '../../lib/auth-middleware.js';

const ALLOWED_UPDATE_FIELDS = ['title', 'style', 'characters', 'world'];

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let user;
  try { user = await verifyAuth(req); } catch (err) { return handleAuthError(res, err); }

  const projectId = req.query.id;
  if (!projectId) return res.status(400).json({ error: 'id obrigatório' });

  const { db } = getFirebaseAdmin();
  const docRef = db.collection('projects').doc(projectId);

  const snap = await docRef.get();
  if (!snap.exists) return res.status(404).json({ error: 'Projeto não encontrado' });
  if (snap.data().uid !== user.uid) return res.status(403).json({ error: 'Acesso negado' });

  if (req.method === 'GET') {
    return res.status(200).json({ id: snap.id, ...snap.data() });
  }

  if (req.method === 'PUT') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const update = {};
    for (const field of ALLOWED_UPDATE_FIELDS) {
      if (field in body) update[field] = body[field];
    }
    update.updated_at = FieldValue.serverTimestamp();

    await docRef.update(update);
    const updated = await docRef.get();
    return res.status(200).json({ id: updated.id, ...updated.data() });
  }

  if (req.method === 'DELETE') {
    // Delete all episodes first (batch)
    const episodesSnap = await db.collection('episodes')
      .where('project_id', '==', projectId)
      .where('uid', '==', user.uid)
      .get();

    const batch = db.batch();
    episodesSnap.docs.forEach(d => batch.delete(d.ref));
    batch.delete(docRef);
    await batch.commit();
    return res.status(204).end();
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
