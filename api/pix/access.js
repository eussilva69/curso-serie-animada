import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';

const MP_TOKEN = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();

  const { id: paymentId, type } = req.query;
  if (!paymentId || !['tutorial', 'pdf'].includes(type)) {
    return res.status(400).send('Parâmetros inválidos.');
  }

  try {
    // Check Firestore first (cached approval)
    const { db } = getFirebaseAdmin();
    const snap = await db.collection('payments').doc(String(paymentId)).get();
    let approved = snap.exists && snap.data().status === 'approved';

    // If not cached, verify with MP directly
    if (!approved) {
      const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Bearer ${MP_TOKEN}`, 'User-Agent': 'Vercel-Checkout-Pix/1.0' }
      });
      if (mpRes.ok) {
        const mpData = await mpRes.json();
        approved = mpData.status === 'approved';
        if (approved) {
          await db.collection('payments').doc(String(paymentId)).set({ status: 'approved' }, { merge: true });
        }
      }
    }

    if (!approved) {
      return res.status(403).send('Pagamento não confirmado. Verifique seu e-mail ou aguarde alguns instantes.');
    }

    const config = await getAdminConfig(db);
    const tutorialUrl = config.tutorial_url || process.env.TUTORIAL_URL;
    const pdfUrl = config.pdf_url || process.env.PDF_URL;

    const target = type === 'pdf' ? pdfUrl : tutorialUrl;
    if (!target) return res.status(500).send('URL não configurada.');

    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(302, target);
  } catch (err) {
    console.error('[Pix Access]', err);
    return res.status(500).send('Erro interno. Tente novamente.');
  }
}
