import { verifyAuth, handleAuthError } from '../lib/auth-middleware.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  let user;
  try {
    user = await verifyAuth(req);
  } catch (err) {
    return handleAuthError(res, err);
  }

  res.status(200).json({
    uid: user.uid,
    email: user.email,
    has_generator: user.hasGenerator,
    is_admin: user.isAdmin,
    credits: user.credits,
    credits_reserved: user.creditsReserved
  });
}
