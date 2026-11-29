import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';
import nodemailer from 'nodemailer';

// Reuse sendMagicLink + grantGeneratorAccess from status.js logic
// (duplicated here to keep Vercel functions self-contained)

async function sendMagicLink(auth, email, name) {
  const smtp = {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT || '465'),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || ''
  };
  if (!smtp.user || !smtp.pass) return false;

  const siteUrl = process.env.SITE_URL || 'https://lucasvideos.vercel.app';
  const link = await auth.generateSignInWithEmailLink(email, {
    url: `${siteUrl}/generator.html`,
    handleCodeInApp: true
  });

  const transporter = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: true,
    auth: { user: smtp.user, pass: smtp.pass },
    connectionTimeout: 10000, socketTimeout: 15000
  });

  const displayName = name || 'Aluno(a)';
  await transporter.sendMail({
    from: `"Gerador de Histórias IA" <${smtp.user}>`,
    to: email,
    subject: '🤖 Seu acesso ao Gerador de Histórias IA chegou!',
    html: `<div style="font-family:sans-serif;background:#FFF7F2;padding:20px;color:#16131F"><div style="max-width:540px;margin:0 auto;background:#fff;border:3px solid #16131F;border-radius:18px;padding:30px 24px;box-shadow:6px 6px 0 #16131F"><h1 style="font-size:24px;margin:0 0 12px">Olá, ${displayName}! 🎉</h1><p>Seu acesso ao <b>Gerador de Histórias IA</b> está liberado!</p><div style="text-align:center;margin:24px 0"><a href="${link}" style="display:inline-block;background:#FF5D8F;color:#fff;text-decoration:none;font-size:18px;font-weight:800;padding:16px 32px;border:2px solid #16131F;border-radius:12px">🚀 ACESSAR O GERADOR AGORA</a></div><p style="font-size:12px;color:#aaa;word-break:break-all">${link}</p></div></div>`
  });
  return true;
}

async function grantAccess(db, auth, paymentId, paymentData) {
  const config = await getAdminConfig(db);
  const initialCredits = config.initial_credits || 50;
  const { buyer_email: email, buyer_name: name } = paymentData;

  let uid;
  try {
    uid = (await auth.getUserByEmail(email)).uid;
  } catch {
    uid = (await auth.createUser({ email, displayName: name || undefined })).uid;
  }

  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    await userRef.set({
      email, name: name || '', has_course: false, has_generator: true,
      credits: initialCredits, credits_reserved: 0, reserved_until: null,
      daily_tokens_used: 0, daily_tokens_reset_at: FieldValue.serverTimestamp(),
      is_admin: false, created_at: FieldValue.serverTimestamp()
    });
    await db.collection('credits_ledger').add({
      uid, delta: initialCredits, balance_after: initialCredits,
      reason: 'purchase', ref_id: paymentId, created_at: FieldValue.serverTimestamp()
    });
  } else if (!userSnap.data().has_generator) {
    await userRef.update({ has_generator: true, credits: FieldValue.increment(initialCredits) });
    await db.collection('credits_ledger').add({
      uid, delta: initialCredits, balance_after: (userSnap.data().credits || 0) + initialCredits,
      reason: 'purchase', ref_id: paymentId, created_at: FieldValue.serverTimestamp()
    });
  }

  await db.collection('payments').doc(paymentId).update({ processed: true, status: 'approved', uid });
  await sendMagicLink(auth, email, name);
}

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

  const { auth, db } = getFirebaseAdmin();
  const token = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

  try {
    // Idempotency check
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
      await grantAccess(db, auth, String(paymentId), snap.data());
    }

    return res.status(200).json({ received: true, status: mpData.status });
  } catch (err) {
    console.error('[Upsell Webhook]', err);
    return res.status(200).json({ received: true, error: err.message });
  }
}
