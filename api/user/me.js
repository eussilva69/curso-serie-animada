import { verifyAuth, handleAuthError } from '../lib/auth-middleware.js';
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';

const DAILY_LIMIT = 4;

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  let user;
  try {
    user = await verifyAuth(req);
  } catch (err) {
    return handleAuthError(res, err);
  }

  const { db } = getFirebaseAdmin();
  const todayStr = new Date().toISOString().slice(0, 10);

  // Auto-create user doc if missing
  const userRef = db.collection('users').doc(user.uid);
  const snap = await userRef.get();
  if (!snap.exists) {
    await userRef.set({
      email: user.email, name: '', uid: user.uid,
      has_generator: true, is_admin: false,
      daily_count: 0, daily_reset_date: todayStr,
      created_at: FieldValue.serverTimestamp()
    });
  }

  const data = snap.exists ? snap.data() : {};
  const dailyCount = data.daily_reset_date === todayStr ? (data.daily_count || 0) : 0;

  res.status(200).json({
    uid: user.uid,
    email: user.email,
    has_generator: true,
    is_admin: user.isAdmin,
    generations_today: dailyCount,
    generations_remaining: Math.max(0, DAILY_LIMIT - dailyCount),
    daily_limit: DAILY_LIMIT
  });
}
