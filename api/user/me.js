export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  res.status(200).json({ has_generator: true, is_admin: false, generations_remaining: 999, daily_limit: 999 });
}
