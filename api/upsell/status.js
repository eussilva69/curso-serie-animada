// Polling endpoint: checks MP payment status.
// Actual grant + activation token creation happens in webhook.js (server-to-server).
// This endpoint only triggers grant as a fallback when webhook was missed.
import { randomBytes } from 'crypto';
import nodemailer from 'nodemailer';
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';

const SITE_URL = process.env.SITE_URL || 'https://lucasvideos.vercel.app';
const SMTP_USER = process.env.SMTP_USER || 'glcodingweb@gmail.com';
const SMTP_PASS = process.env.SMTP_PASS;

async function sendActivationEmail(email, name, token) {
  if (!SMTP_PASS) return;
  const link = `${SITE_URL}/register.html?token=${token}&email=${encodeURIComponent(email)}`;
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: SMTP_USER, pass: SMTP_PASS }
  });
  await transporter.sendMail({
    from: `"Gerador de Histórias IA" <${SMTP_USER}>`,
    to: email,
    subject: '🎉 Pagamento aprovado! Crie sua conta agora',
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#fff;border-radius:12px">
      <h2 style="margin:0 0 8px;color:#1a1a1a">Olá, ${name || 'Aluno(a)'}!</h2>
      <p style="color:#555;margin:0 0 24px">Seu pagamento foi aprovado! Clique abaixo para criar sua conta.</p>
      <a href="${link}" style="display:inline-block;padding:14px 28px;background:#ff6b35;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px">Criar minha conta →</a>
      <p style="color:#999;font-size:12px;margin:24px 0 0">Link válido por 7 dias.</p>
    </div>`
  });
}

async function grantAccess(db, paymentId, paymentData) {
  const { buyer_email: email, buyer_name: name } = paymentData;
  const normalizedEmail = email.toLowerCase();

  await db.collection('payments').doc(paymentId).update({ processed: true, status: 'approved' });

  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.collection('activation_tokens').doc(token).set({
    email: normalizedEmail, name: name || '',
    payment_id: paymentId, used: false,
    created_at: FieldValue.serverTimestamp(), expires_at: expires
  });

  await sendActivationEmail(normalizedEmail, name, token).catch(e => console.warn('[UpsellStatus] email failed:', e.message));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const paymentId = req.query?.id;
  if (!paymentId) return res.status(400).json({ error: 'id obrigatório' });

  const { db } = getFirebaseAdmin();
  const mpToken = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();

  try {
    const paymentSnap = await db.collection('payments').doc(String(paymentId)).get();
    if (paymentSnap.exists && paymentSnap.data().processed) {
      return res.status(200).json({ status: 'approved', already_processed: true });
    }

    const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${mpToken}`, 'User-Agent': 'Vercel-Checkout-Pix/1.0' }
    });
    if (!mpRes.ok) return res.status(200).json({ status: 'pending' });

    const mpData = await mpRes.json();
    const status = mpData.status;

    if (status === 'approved' && paymentSnap.exists && !paymentSnap.data().processed) {
      await grantAccess(db, String(paymentId), paymentSnap.data());
      return res.status(200).json({ status: 'approved' });
    }

    return res.status(200).json({ status });
  } catch (err) {
    console.error('[Upsell Status]', err);
    return res.status(200).json({ status: 'pending', error: err.message });
  }
}
