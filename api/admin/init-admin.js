// One-time setup: sets is_admin=true for ADMIN_EMAIL user
// Call once after deploy: GET /api/admin/init-admin?secret=<ADMIN_INIT_SECRET>
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') return res.status(405).end();

  const secret = req.query?.secret;
  const adminEmail = process.env.ADMIN_EMAIL;
  const expectedSecret = process.env.ADMIN_INIT_SECRET;

  if (!expectedSecret || !secret || secret !== expectedSecret) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (!adminEmail) return res.status(400).json({ error: 'ADMIN_EMAIL não configurado' });

  const { db } = getFirebaseAdmin();
  // Use email-based key (Firebase uid is unknown until first login)
  const uid = adminEmail.replace(/[^a-zA-Z0-9@._-]/g, '_');

  await db.collection('users').doc(uid).set({
    email: adminEmail,
    name: 'Admin',
    has_course: false,
    has_generator: true,
    is_admin: true,
    credits: 999999,
    credits_reserved: 0,
    reserved_until: null,
    daily_tokens_used: 0,
    daily_tokens_reset_at: FieldValue.serverTimestamp(),
    created_at: FieldValue.serverTimestamp()
  }, { merge: true });

  return res.status(200).json({ success: true, uid, email: adminEmail });
}
