import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { verifyAdmin, handleAuthError } from '../lib/auth-middleware.js';
import { getAdminConfig } from '../lib/admin-config.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try { await verifyAdmin(req); } catch (err) { return handleAuthError(res, err); }

  const { db } = getFirebaseAdmin();

  try {
    const [funnelSnap, globalSnap, usersSnap, genSnap] = await Promise.all([
      db.collection('funnel_events').get(),
      db.collection('admin_config').doc('global_usage').get(),
      db.collection('users').where('has_generator', '==', true).count().get(),
      db.collection('generations').get()
    ]);

    // Funnel metrics
    let upsell_views = 0, upsell_accepts = 0, upsell_rejects = 0;
    funnelSnap.docs.forEach(d => {
      const type = d.data().type;
      if (type === 'upsell_view') upsell_views++;
      else if (type === 'upsell_accept') upsell_accepts++;
      else if (type === 'upsell_reject') upsell_rejects++;
    });

    // Generation stats
    let total_gen = 0, success_gen = 0, failed_gen = 0;
    genSnap.docs.forEach(d => {
      const s = d.data().status;
      total_gen++;
      if (s === 'success') success_gen++;
      else if (s === 'failed') failed_gen++;
    });

    const globalData = globalSnap.exists ? globalSnap.data() : {};
    const generatorUsers = usersSnap.data().count;

    return res.status(200).json({
      upsell_views,
      upsell_accepts,
      upsell_rejects,
      conversion_rate: upsell_views > 0 ? ((upsell_accepts / upsell_views) * 100).toFixed(1) : '0.0',
      generator_users: generatorUsers,
      total_generations: total_gen,
      successful_generations: success_gen,
      failed_generations: failed_gen,
      daily_usd_used: globalData.daily_usd_used || 0,
      monthly_usd_used: globalData.monthly_usd_used || 0,
      daily_date: globalData.daily_date || null,
      monthly_date: globalData.monthly_date || null
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
