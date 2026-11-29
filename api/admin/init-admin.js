// One-time setup endpoint.
// Create admin:  GET /api/admin/init-admin?secret=<ADMIN_INIT_SECRET>
// Create user:   GET /api/admin/init-admin?secret=<ADMIN_INIT_SECRET>&email=x@x.com&generator=true
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';

async function createUser(db, email, { isAdmin = false, hasGenerator = true, credits = 50 } = {}) {
  const uid = email.replace(/[^a-zA-Z0-9@._-]/g, '_');
  await db.collection('users').doc(uid).set({
    email,
    name: '',
    uid,
    has_course: false,
    has_generator: hasGenerator,
    is_admin: isAdmin,
    credits: isAdmin ? 999999 : credits,
    credits_reserved: 0,
    reserved_until: null,
    daily_tokens_used: 0,
    created_at: new Date().toISOString()
  }, { merge: true });
  return uid;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') return res.status(405).end();

  const secret = req.query?.secret;
  const expectedSecret = process.env.ADMIN_INIT_SECRET;
  if (!expectedSecret || !secret || secret !== expectedSecret) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const { db } = getFirebaseAdmin();
  const results = [];

  // Always create the ADMIN_EMAIL as admin
  const adminEmail = process.env.ADMIN_EMAIL;
  if (adminEmail) {
    const uid = await createUser(db, adminEmail, { isAdmin: true, hasGenerator: true });
    results.push({ email: adminEmail, uid, role: 'admin' });
  }

  // Optional: create extra user via ?email=x@x.com&generator=true
  const extraEmail = req.query?.email;
  if (extraEmail && extraEmail !== adminEmail) {
    const uid = await createUser(db, extraEmail, {
      isAdmin: false,
      hasGenerator: req.query?.generator !== 'false',
      credits: parseInt(req.query?.credits || '100')
    });
    results.push({ email: extraEmail, uid, role: 'user' });
  }

  return res.status(200).json({ success: true, created: results });
}
