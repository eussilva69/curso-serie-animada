// Polling endpoint: checks MP payment status and returns the buyer's activation key once approved.
import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { issueActivationKey, sendActivationKeyEmail } from '../lib/activation-keys.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const paymentId = req.query?.id;
  if (!paymentId) return res.status(400).json({ error: 'id obrigatório' });

  const { db } = getFirebaseAdmin();
  const mpToken = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

  try {
    const paymentSnap = await db.collection('payments').doc(String(paymentId)).get();
    if (paymentSnap.exists && paymentSnap.data().processed && paymentSnap.data().activation_key) {
      const pData = paymentSnap.data();
      return res.status(200).json({
        status: 'approved',
        already_processed: true,
        activation_key: pData.activation_key,
        email: pData.buyer_email || ''
      });
    }

    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${mpToken}`, 'User-Agent': 'Vercel-Checkout-Pix/1.0' }
    });
    if (!mpRes.ok) return res.status(200).json({ status: 'pending' });

    const mpData = await mpRes.json();
    const status = mpData.status;

    if (status === 'approved' && paymentSnap.exists) {
      const paymentData = paymentSnap.data();
      const { key, created } = await issueActivationKey(db, {
        buyerEmail: paymentData.buyer_email,
        buyerName: paymentData.buyer_name,
        paymentId: String(paymentId),
        source: 'purchase'
      });

      if (created && paymentData.buyer_email) {
        await sendActivationKeyEmail(
          paymentData.buyer_email.toLowerCase(),
          paymentData.buyer_name,
          key
        ).catch(e => console.warn('[UpsellStatus] email failed:', e.message));
      }

      return res.status(200).json({
        status: 'approved',
        activation_key: key,
        email: paymentData.buyer_email || ''
      });
    }

    return res.status(200).json({ status });
  } catch (err) {
    console.error('[Upsell Status]', err);
    return res.status(200).json({ status: 'pending', error: err.message });
  }
}
