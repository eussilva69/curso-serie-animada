import nodemailer from 'nodemailer';
import { getFirebaseAdmin } from '../lib/firebase-admin.js';

const SITE_URL = process.env.SITE_URL || 'https://lucasvideos.vercel.app';
const SMTP_USER = process.env.SMTP_USER || 'glcodingweb@gmail.com';
const SMTP_PASS = process.env.SMTP_PASS;

export async function sendMagicLinkToEmail(email) {
  const { auth } = getFirebaseAdmin();

  const link = await auth.generateSignInWithEmailLink(email, {
    url: `${SITE_URL}/generator.html`,
    handleCodeInApp: true,
  });

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });

  await transporter.sendMail({
    from: `"Gerador de Histórias IA" <${SMTP_USER}>`,
    to: email,
    subject: '🔑 Seu link de acesso ao Gerador IA',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#fff;border-radius:12px">
        <h2 style="margin:0 0 8px;color:#1a1a1a">Gerador de Histórias IA</h2>
        <p style="color:#555;margin:0 0 24px">Clique no botão abaixo para acessar o gerador. O link é válido por 1 hora.</p>
        <a href="${link}" style="display:inline-block;padding:14px 28px;background:#ff6b35;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px">
          Acessar Gerador →
        </a>
        <p style="color:#999;font-size:12px;margin:24px 0 0">Se não pediu este e-mail, ignore-o.</p>
      </div>
    `,
  });

  return true;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { email } = body || {};

  if (!email) return res.status(400).json({ error: 'email obrigatório' });

  try {
    await sendMagicLinkToEmail(email);
    return res.status(200).json({ sent: true });
  } catch (err) {
    console.error('[SendLink]', err.message);
    return res.status(500).json({ error: 'Erro ao enviar link de acesso.', debug: err.message });
  }
}
