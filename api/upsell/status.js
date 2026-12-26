import { getFirebaseAdmin } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';
import { issueActivationKey, sendActivationKeyEmail, sendCourseEmail } from '../lib/activation-keys.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const paymentId = req.query?.id;
  if (!paymentId) return res.status(400).json({ error: 'id obrigatório' });

  const { db } = getFirebaseAdmin();
  const mpToken = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

  try {
    const paymentSnap = await db.collection('payments').doc(String(paymentId)).get();
    const paymentData = paymentSnap.exists ? paymentSnap.data() : null;

    // Already processed — return cached result
    if (paymentData?.processed) {
      const config = await getAdminConfig(db);
      const productType = paymentData.product_type || 'generator';
      const response = {
        status: 'approved',
        already_processed: true,
        email: paymentData.buyer_email || ''
      };
      if (productType === 'generator' || productType === 'bundle') {
        response.activation_key = paymentData.activation_key || '';
      }
      if (productType === 'course_2d3d' || productType === 'bundle') {
        response.course_url = config.course_2d3d_url;
      }
      return res.status(200).json(response);
    }

    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${mpToken}`, 'User-Agent': 'Vercel-Checkout-Pix/1.0' }
    });
    if (!mpRes.ok) return res.status(200).json({ status: 'pending' });

    const mpData = await mpRes.json();
    const status = mpData.status;

    if (status === 'approved' && paymentData) {
      const config = await getAdminConfig(db);
      const productType = paymentData.product_type || 'generator';
      const response = { status: 'approved', email: paymentData.buyer_email || '' };

      const needsKey = productType === 'generator' || productType === 'bundle';
      const needsCourse = productType === 'course_2d3d' || productType === 'bundle';

      if (needsKey) {
        const { key, created } = await issueActivationKey(db, {
          buyerEmail: paymentData.buyer_email,
          buyerName: paymentData.buyer_name,
          paymentId: String(paymentId),
          source: 'purchase'
        });
        response.activation_key = key;
        if (created && paymentData.buyer_email) {
          await sendActivationKeyEmail(
            paymentData.buyer_email.toLowerCase(),
            paymentData.buyer_name,
            key
          ).catch(e => console.warn('[UpsellStatus] key email failed:', e.message));
        }
      }

      if (needsCourse) {
        response.course_url = config.course_2d3d_url;
        if (!needsKey) {
          // Mark processed for course-only
          await db.collection('payments').doc(String(paymentId)).set(
            { processed: true, status: 'approved' },
            { merge: true }
          );
        }
        // Send course email (once — check processed flag was just set above or key was just created)
        if (paymentData.buyer_email) {
          await sendCourseEmail(
            paymentData.buyer_email.toLowerCase(),
            paymentData.buyer_name,
            config.course_2d3d_url
          ).catch(e => console.warn('[UpsellStatus] course email failed:', e.message));
        }
      }

      return res.status(200).json(response);
    }

    return res.status(200).json({ status });
  } catch (err) {
    console.error('[Upsell Status]', err);
    return res.status(200).json({ status: 'pending', error: err.message });
  }
}
