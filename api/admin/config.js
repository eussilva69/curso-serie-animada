import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { verifyAdmin, handleAuthError } from '../lib/auth-middleware.js';
import { getAdminConfig } from '../lib/admin-config.js';

const ALLOWED_FIELDS = [
  'upsell_price', 'upsell_enabled', 'initial_credits', 'generation_credits_cost',
  'credit_packs', 'generation_kill_switch', 'max_tokens_per_generation',
  'max_context_chars', 'max_daily_tokens_per_user', 'daily_usd_limit',
  'monthly_usd_limit', 'openai_model', 'system_prompt_base'
];

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try { await verifyAdmin(req); } catch (err) { return handleAuthError(res, err); }

  const { db } = getFirebaseAdmin();

  if (req.method === 'GET') {
    const config = await getAdminConfig(db);
    return res.status(200).json(config);
  }

  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const update = {};
    for (const field of ALLOWED_FIELDS) {
      if (field in body) update[field] = body[field];
    }

    await db.collection('admin_config').doc('settings').set(update, { merge: true });
    const updated = await getAdminConfig(db);
    return res.status(200).json(updated);
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
