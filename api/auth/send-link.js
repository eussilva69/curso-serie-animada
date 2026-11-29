/**
 * Sends a Firebase Auth email sign-in link via Firebase Auth REST API.
 * No Firebase Admin SDK required — uses FIREBASE_WEB_API_KEY (public key).
 * Firebase sends the email via its own SMTP.
 */

const WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY;
const SITE_URL = process.env.SITE_URL || 'http://localhost:3000';

export async function sendMagicLinkToEmail(email) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${WEB_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'EMAIL_SIGNIN',
        email,
        continueUrl: `${SITE_URL}/generator.html`
      })
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Failed to send sign-in link');
  }
  return true;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { email } = body || {};

  if (!email) return res.status(400).json({ error: 'email obrigatório' });

  try {
    await sendMagicLinkToEmail(email);
    return res.status(200).json({ sent: true });
  } catch (err) {
    console.error('[SendLink]', err.message);
    return res.status(500).json({ error: 'Erro ao enviar link de acesso.' });
  }
}
