import { getAdminConfig } from '../lib/admin-config.js';
import { getFirebaseAdmin } from '../lib/firebase-admin.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { db } = getFirebaseAdmin();
    const config = await getAdminConfig(db);
    res.status(200).json({
      upsell_price: config.upsell_price,
      course_2d3d_price: config.course_2d3d_price,
      bundle_price: config.bundle_price,
      upsell_enabled: config.upsell_enabled !== false
    });
  } catch (err) {
    res.status(500).json({ error: 'Internal error' });
  }
}
