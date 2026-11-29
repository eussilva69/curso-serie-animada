import { randomBytes } from 'crypto';
import nodemailer from 'nodemailer';
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';

const SITE_URL = process.env.SITE_URL || 'https://lucasvideos.vercel.app';
const SMTP_USER = process.env.SMTP_USER || 'glcodingweb@gmail.com';
const SMTP_PASS = process.env.SMTP_PASS;

async function sendActivationEmail(email, name, token) {
  if (!SMTP_PASS) { console.warn('[Upsell] SMTP_PASS not set, skipping email'); return; }
  const link = `${SITE_URL}/register.html?token=${token}`;
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10000, socketTimeout: 15000
  });
  const displayName = name || 'Aluno(a)';
  await transporter.sendMail({
    from: `"Gerador de Histórias IA" <${SMTP_USER}>`,
    to: email,
    subject: '🎉 Pagamento aprovado! Crie sua conta agora',
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#fff;border-radius:12px">
      <h2 style="margin:0 0 8px;color:#1a1a1a">Olá, ${displayName}! 🎉</h2>
      <p style="color:#555;margin:0 0 24px">Seu pagamento foi aprovado! Clique abaixo para criar sua conta e acessar o <b>Gerador de Histórias IA</b>.</p>
      <a href="${link}" style="display:inline-block;padding:14px 28px;background:#ff6b35;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px">Criar minha conta →</a>
      <p style="color:#999;font-size:12px;margin:24px 0 0">Link válido por 7 dias. Se não reconhece esta compra, ignore.</p>
    </div>`
  });
}

async function grantAccess(db, paymentId, paymentData) {
  const { buyer_email: email, buyer_name: name } = paymentData;
  const normalizedEmail = email.toLowerCase();

  // Mark payment processed
  await db.collection('payments').doc(paymentId).update({ processed: true, status: 'approved' });

  // Generate single-use activation token (7 days)
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.collection('activation_tokens').doc(token).set({
    email: normalizedEmail, name: name || '',
    payment_id: paymentId, used: false,
    created_at: FieldValue.serverTimestamp(), expires_at: expires
  });

  await sendActivationEmail(normalizedEmail, name, token);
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

  const { db } = getFirebaseAdmin();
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
      await grantAccess(db, String(paymentId), snap.data());
    }

    return res.status(200).json({ received: true, status: mpData.status });
  } catch (err) {
    console.error('[Upsell Webhook]', err);
    return res.status(200).json({ received: true, error: err.message });
  }
}
