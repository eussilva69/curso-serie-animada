import { randomBytes } from 'crypto';
import nodemailer from 'nodemailer';
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';

const SITE_URL = process.env.SITE_URL || 'https://lucasvideos.vercel.app';
const SMTP_USER = process.env.SMTP_USER || 'glcodingweb@gmail.com';
const SMTP_PASS = process.env.SMTP_PASS;

async function sendActivationEmail(email, name, token) {
  if (!SMTP_PASS) return;
  const link = `${SITE_URL}/register.html?token=${token}`;
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: SMTP_USER, pass: SMTP_PASS }
  });
  await transporter.sendMail({
    from: `"Gerador de Histórias IA" <${SMTP_USER}>`,
    to: email,
    subject: '🔑 Ative seu acesso ao Gerador de Histórias IA',
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#fff;border-radius:12px">
      <h2 style="margin:0 0 8px;color:#1a1a1a">Olá, ${name || 'Aluno(a)'}!</h2>
      <p style="color:#555;margin:0 0 24px">Encontramos sua compra. Clique abaixo para criar sua conta e acessar o Gerador de Histórias IA.</p>
      <a href="${link}" style="display:inline-block;padding:14px 28px;background:#ff6b35;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px">Criar minha conta →</a>
      <p style="color:#999;font-size:12px;margin:24px 0 0">Link válido por 7 dias. Se não pediu isso, ignore.</p>
    </div>`
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { email } = body || {};
  if (!email) return res.status(400).json({ error: 'email obrigatório' });

  const { db } = getFirebaseAdmin();

  // Find approved upsell payment for this email that hasn't been activated
  const paymentsSnap = await db.collection('payments')
    .where('buyer_email', '==', email.toLowerCase())
    .where('type', '==', 'upsell')
    .where('status', '==', 'approved')
    .limit(5)
    .get();

  if (paymentsSnap.empty) {
    return res.status(404).json({ error: 'Nenhuma compra encontrada para este e-mail.' });
  }

  // Find unactivated payment
  let payment = null;
  paymentsSnap.forEach(doc => {
    if (!payment && !doc.data().activated) payment = { id: doc.id, ...doc.data() };
  });

  if (!payment) {
    return res.status(409).json({ error: 'Sua compra já foi ativada. Faça login normalmente.' });
  }

  // Generate new activation token
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.collection('activation_tokens').doc(token).set({
    email: email.toLowerCase(), name: payment.buyer_name || '',
    payment_id: payment.id, used: false,
    created_at: FieldValue.serverTimestamp(), expires_at: expires
  });

  await sendActivationEmail(email, payment.buyer_name, token);
  return res.status(200).json({ sent: true });
}
