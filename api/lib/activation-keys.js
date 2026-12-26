import { randomBytes } from 'crypto';
import nodemailer from 'nodemailer';
import { FieldValue } from './firebase-admin.js';

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SITE_URL = process.env.SITE_URL || 'https://lucasvideos.vercel.app';
const SMTP_USER = process.env.SMTP_USER || 'glcodingweb@gmail.com';

export function normalizeKey(rawKey) {
  return String(rawKey || '').trim().toUpperCase();
}

export function generateKeyCode() {
  const bytes = randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  }
  return `ANIM-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/**
 * Generates an unused unique activation key in Firestore.
 * If paymentId is provided, atomically links it to payments/{paymentId} so
 * webhook + polling never generate duplicate keys for the same payment.
 */
export async function issueActivationKey(db, {
  buyerEmail = null,
  buyerName = '',
  paymentId = null,
  source = 'manual'
} = {}) {
  const normalizedEmail = buyerEmail ? buyerEmail.trim().toLowerCase() : null;

  if (paymentId) {
    const paymentRef = db.collection('payments').doc(String(paymentId));
    const candidateKey = generateKeyCode();

    const result = await db.runTransaction(async (txn) => {
      const paySnap = await txn.get(paymentRef);
      const payData = paySnap.exists ? paySnap.data() : {};

      if (payData.activation_key) {
        return { key: payData.activation_key, created: false };
      }

      const keyRef = db.collection('activation_keys').doc(candidateKey);
      const keySnap = await txn.get(keyRef);
      if (keySnap.exists) {
        throw new Error('key_collision_retry');
      }

      txn.set(keyRef, {
        key: candidateKey,
        used: false,
        used_by_uid: null,
        used_by_email: null,
        used_at: null,
        payment_id: String(paymentId),
        buyer_email: normalizedEmail,
        buyer_name: buyerName || '',
        source: 'purchase',
        created_at: FieldValue.serverTimestamp()
      });

      txn.set(paymentRef, {
        processed: true,
        status: 'approved',
        activation_key: candidateKey
      }, { merge: true });

      return { key: candidateKey, created: true };
    });

    return result;
  }

  // Manual generation (no paymentId)
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidateKey = generateKeyCode();
    const keyRef = db.collection('activation_keys').doc(candidateKey);
    const snap = await keyRef.get();
    if (snap.exists) continue;

    await keyRef.set({
      key: candidateKey,
      used: false,
      used_by_uid: null,
      used_by_email: null,
      used_at: null,
      payment_id: null,
      buyer_email: normalizedEmail,
      buyer_name: buyerName || '',
      source,
      created_at: FieldValue.serverTimestamp()
    });
    return { key: candidateKey, created: true };
  }

  throw new Error('Não foi possível gerar uma key única.');
}

export async function sendCourseEmail(email, name, courseUrl) {
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpPass || !email || !courseUrl) {
    console.warn('[CourseEmail] SMTP_PASS, email ou url ausente; e-mail ignorado.');
    return false;
  }
  const displayName = name || 'Aluno(a)';
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: SMTP_USER, pass: smtpPass },
    connectionTimeout: 10000, socketTimeout: 15000
  });
  await transporter.sendMail({
    from: `"Curso Série Animada" <${SMTP_USER}>`,
    to: email,
    subject: '🎬 Seu acesso ao Curso Estilo 2D + Cenário 3D chegou!',
    text: `Olá, ${displayName}!\n\nSeu pagamento foi aprovado!\n\nAcesse o curso aqui:\n${courseUrl}\n\nGuarde esse link — é o seu acesso permanente.`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px 24px;background:#fff;border-radius:12px;border:1px solid #eee">
      <h2 style="margin:0 0 8px;color:#1a1a1a">Olá, ${displayName}! 🎬</h2>
      <p style="color:#555;margin:0 0 20px;line-height:1.5">Seu pagamento foi aprovado! Clique abaixo para acessar o <b>Curso Estilo 2D + Cenário 3D</b>:</p>
      <a href="${courseUrl}" style="display:inline-block;padding:14px 28px;background:#0ea86d;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px">Acessar o Curso →</a>
      <p style="color:#999;font-size:12px;margin:24px 0 0">Guarde esse link — é o seu acesso permanente. Se não reconhece esta compra, ignore este e-mail.</p>
    </div>`
  });
  return true;
}

export async function sendActivationKeyEmail(email, name, key) {
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpPass || !email || !key) {
    console.warn('[ActivationKey] SMTP_PASS, email ou key ausente; e-mail ignorado.');
    return false;
  }

  const link = `${SITE_URL}/generator.html?access=${encodeURIComponent(key)}`;
  const displayName = name || 'Aluno(a)';

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: SMTP_USER, pass: smtpPass },
    connectionTimeout: 10000,
    socketTimeout: 15000
  });

  await transporter.sendMail({
    from: `"Gerador de Histórias IA" <${SMTP_USER}>`,
    to: email,
    subject: '🔑 Sua Key de Acesso chegou! — Gerador de Histórias IA',
    text: `Olá, ${displayName}!\n\nSeu pagamento foi aprovado!\n\nSua Key de Acesso ao Gerador de Prompts:\n${key}\n\nAcesse a página de cadastro e informe sua Key, seu e-mail e sua senha:\n${link}\n\nGuarde essa key — ela é de uso único para ativar sua conta.`,
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:32px 24px;background:#fff;border-radius:12px;border:1px solid #eee">
      <h2 style="margin:0 0 8px;color:#1a1a1a">Olá, ${displayName}! 🎉</h2>
      <p style="color:#555;margin:0 0 20px;line-height:1.5">Seu pagamento foi aprovado! Abaixo está a sua <b>Key de Acesso</b> para criar sua conta no <b>Gerador de Histórias IA</b>:</p>
      <div style="background:#f5f7fb;border:2px dashed #ff6b35;border-radius:10px;padding:16px;text-align:center;margin:0 0 24px">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;margin-bottom:6px;font-weight:bold">Sua Key de Acesso</div>
        <div style="font-family:monospace;font-size:22px;font-weight:bold;color:#111;letter-spacing:1.5px">${key}</div>
      </div>
      <p style="color:#555;margin:0 0 20px;font-size:14px">Acesse a página de cadastro, preencha essa Key, seu e-mail e crie sua senha:</p>
      <a href="${link}" style="display:inline-block;padding:14px 28px;background:#ff6b35;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px">Acessar o Gerador →</a>
      <p style="color:#999;font-size:12px;margin:24px 0 0">Guarde esse link — ele é o seu acesso permanente. Se não reconhece esta compra, ignore este e-mail.</p>
    </div>`
  });

  return true;
}
