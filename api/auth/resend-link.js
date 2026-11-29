import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { sendMagicLinkToEmail } from './send-link.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { email } = body || {};

  if (!email) return res.status(400).json({ error: 'email obrigatório' });

  const { db } = getFirebaseAdmin();
  const snap = await db.collection('users').where('email', '==', email).limit(1).get();

  if (snap.empty) {
    return res.status(404).json({ error: 'E-mail não encontrado. Verifique se usou o e-mail da compra.' });
  }

  const user = snap.docs[0].data();
  if (!user.has_generator) {
    return res.status(403).json({ error: 'Este e-mail não possui acesso ao Gerador de Histórias IA.' });
  }

  try {
    await sendMagicLinkToEmail(email);
    return res.status(200).json({ sent: true });
  } catch (err) {
    console.error('[ResendLink]', err.message);
    return res.status(500).json({ error: 'Erro ao enviar link. Tente novamente.', debug: err.message });
  }
}
