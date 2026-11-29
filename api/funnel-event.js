import { getFirebaseAdmin, FieldValue } from './lib/firebase-admin.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const { type, pid } = body;
  const validTypes = ['upsell_view', 'upsell_accept', 'upsell_reject'];
  if (!type || !validTypes.includes(type)) {
    return res.status(400).json({ error: 'type inválido' });
  }

  try {
    const { db } = getFirebaseAdmin();
    await db.collection('funnel_events').add({
      type,
      pid: pid || null,
      created_at: FieldValue.serverTimestamp()
    });
    return res.status(200).json({ recorded: true });
  } catch (err) {
    return res.status(200).json({ recorded: false, error: err.message });
  }
}
