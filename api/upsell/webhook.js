import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { issueActivationKey, sendActivationKeyEmail, sendCourseEmail } from '../lib/activation-keys.js';
import { getAdminConfig } from '../lib/admin-config.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const paymentId = body?.data?.id || body?.id || req.query?.['data.id'] || req.query?.id;
  if (!paymentId) return res.status(200).json({ received: true, note: 'no payment id' });

  const { db } = getFirebaseAdmin();
  const token = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

  try {
    const snap = await db.collection('payments').doc(String(paymentId)).get();
    if (snap.exists && snap.data().processed) {
      return res.status(200).json({ received: true, status: 'already_processed' });
    }
    if (!snap.exists || snap.data().type !== 'upsell') {
      return res.status(200).json({ received: true, note: 'not an upsell payment' });
    }

    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { 'Authorization': `Bearer ${token}`, 'User-Agent': 'Vercel-Checkout-Pix/1.0' }
    });
    if (!mpRes.ok) return res.status(200).json({ received: true, status: 'fetch_failed' });

    const mpData = await mpRes.json();
    if (mpData.status === 'approved') {
      const paymentData = snap.data();
      const productType = paymentData.product_type || 'generator';
      const needsKey = productType === 'generator' || productType === 'bundle';

      if (needsKey) {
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
          ).catch(e => console.warn('[Upsell Webhook] email failed:', e.message));
        }
      } else {
        // course_2d3d — mark processed, send course email
        const config = await getAdminConfig(db);
        await db.collection('payments').doc(String(paymentId)).set(
          { processed: true, status: 'approved' },
          { merge: true }
        );
        if (paymentData.buyer_email) {
          await sendCourseEmail(
            paymentData.buyer_email.toLowerCase(),
            paymentData.buyer_name,
            config.course_2d3d_url
          ).catch(e => console.warn('[Upsell Webhook] course email failed:', e.message));
        }
      }

      // Bundle: also send course email
      if (productType === 'bundle' && paymentData.buyer_email) {
        const config = await getAdminConfig(db);
        await sendCourseEmail(
          paymentData.buyer_email.toLowerCase(),
          paymentData.buyer_name,
          config.course_2d3d_url
        ).catch(e => console.warn('[Upsell Webhook] bundle course email failed:', e.message));
      }
    }

    return res.status(200).json({ received: true, status: mpData.status });
  } catch (err) {
    console.error('[Upsell Webhook]', err);
    return res.status(200).json({ received: true, error: err.message });
  }
}
