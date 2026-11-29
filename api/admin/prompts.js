import { verifyAdmin, handleAuthError } from '../lib/auth-middleware.js';
import { getFirebaseAdmin } from '../lib/firebase-admin.js';

const ALLOWED_PROMPT_FIELDS = [
  'system_base',
  'extra_instructions',
  'narration_rules',
  'character_rules',
  'animation_rules',
  'continuity_rules',
  'publication_rules'
];

export default async function handler(req, res) {
  let user;
  try {
    user = await verifyAdmin(req);
  } catch (err) {
    return handleAuthError(res, err);
  }

  const { db } = getFirebaseAdmin();
  const ref = db.collection('admin_config').doc('prompts');

  if (req.method === 'GET') {
    const snap = await ref.get();
    return res.status(200).json(snap.exists ? snap.data() : {});
  }

  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const update = {};
    for (const field of ALLOWED_PROMPT_FIELDS) {
      if (body[field] !== undefined) {
        update[field] = typeof body[field] === 'string' ? body[field] : '';
      }
    }
    await ref.set(update, { merge: true });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
