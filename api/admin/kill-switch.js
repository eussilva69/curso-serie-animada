import { getFirebaseAdmin } from '../lib/firebase-admin.js';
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
  const enabled = !!body?.enabled;

  const { db } = getFirebaseAdmin();
  await db.collection('admin_config').doc('settings').set({ generation_kill_switch: enabled }, { merge: true });
  return res.status(200).json({ kill_switch: enabled });
}
