import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { verifyAdmin, handleAuthError } from '../lib/auth-middleware.js';
import { issueActivationKey } from '../lib/activation-keys.js';

async function authorize(req) {
  const secret = req.query?.secret || req.headers['x-admin-secret'] || req.body?.secret;
  const expectedSecret = process.env.ADMIN_INIT_SECRET;
  if (expectedSecret && secret && secret === expectedSecret) {
    return { viaSecret: true };
  }
  return await verifyAdmin(req);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-admin-secret');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  req.body = body || {};

  try {
    await authorize(req);
  } catch (err) {
    return handleAuthError(res, err);
  }

  const { db } = getFirebaseAdmin();

  if (req.method === 'GET') {
    const snap = await db.collection('activation_keys')
      .orderBy('created_at', 'desc')
      .limit(50)
      .get();
    const keys = snap.docs.map(doc => {
      const d = doc.data();
      return {
        key: d.key || doc.id,
        used: Boolean(d.used),
        used_by_email: d.used_by_email || null,
        buyer_email: d.buyer_email || null,
        source: d.source || 'manual',
        created_at: d.created_at?.toDate?.()?.toISOString?.() || null,
        used_at: d.used_at?.toDate?.()?.toISOString?.() || null
      };
    });
    return res.status(200).json({ keys });
  }

  if (req.method === 'POST') {
    const count = Math.min(Math.max(parseInt(req.body.count || 5, 10) || 1, 1), 50);
    const note = String(req.body.note || '').trim();
    const createdKeys = [];

    for (let i = 0; i < count; i++) {
      const { key } = await issueActivationKey(db, {
        buyerName: note,
        source: 'manual'
      });
      createdKeys.push(key);
    }

    return res.status(201).json({ success: true, keys: createdKeys });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
