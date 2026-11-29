import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';
import { sendMagicLinkToEmail } from '../auth/send-link.js';

async function grantGeneratorAccess(db, paymentId, paymentData) {
  const { buyer_email: email, buyer_name: name, amount } = paymentData;
  const config = await getAdminConfig(db);
  const initialCredits = config.initial_credits || 50;

  // Use email as the doc key for pre-auth user records
  const emailKey = email.replace(/[^a-zA-Z0-9@._-]/g, '_');
  const userRef = db.collection('users').doc(emailKey);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    await userRef.set({
      email,
      name: name || '',
      uid: emailKey,
      has_course: false,
      has_generator: true,
      credits: initialCredits,
      credits_reserved: 0,
      reserved_until: null,
      daily_tokens_used: 0,
      is_admin: false,
      created_at: new Date().toISOString()
    });
    // Credits ledger
    const ledgerRef = db.collection('credits_ledger').doc();
    await ledgerRef.set({
      uid: emailKey,
      delta: initialCredits,
      balance_after: initialCredits,
      reason: 'purchase',
      ref_id: paymentId,
      created_at: new Date().toISOString()
    });
  } else if (!userSnap.data().has_generator) {
    await userRef.update({
      has_generator: true,
      credits: FieldValue.increment(initialCredits)
    });
  }

  await db.collection('payments').doc(paymentId).update({
    processed: true,
    status: 'approved',
    uid: emailKey
  });

  // Send magic link via Firebase Auth REST API
  let emailSent = false;
  try {
    await sendMagicLinkToEmail(email);
    emailSent = true;
  } catch (err) {
    console.warn('[UpsellStatus] Magic link failed:', err.message);
  }

  return { emailSent };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const paymentId = req.query?.id;
  if (!paymentId) return res.status(400).json({ error: 'id obrigatório' });

  const { db } = getFirebaseAdmin();
  const token = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

  try {
    const paymentSnap = await db.collection('payments').doc(String(paymentId)).get();
    if (paymentSnap.exists && paymentSnap.data().processed) {
      return res.status(200).json({ status: 'approved', email_sent: true, already_processed: true });
    }

    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { 'Authorization': `Bearer ${token}`, 'User-Agent': 'Vercel-Checkout-Pix/1.0' }
    });
    if (!mpRes.ok) return res.status(200).json({ status: 'pending' });

    const mpData = await mpRes.json();
    const status = mpData.status;

    if (status === 'approved' && paymentSnap.exists && !paymentSnap.data().processed) {
      const { emailSent } = await grantGeneratorAccess(db, String(paymentId), paymentSnap.data());
      return res.status(200).json({ status: 'approved', email_sent: emailSent });
    }

    return res.status(200).json({ status, email_sent: false });
  } catch (err) {
    console.error('[Upsell Status]', err);
    return res.status(200).json({ status: 'pending', error: err.message });
  }
}
