import { randomUUID } from 'crypto';
import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';

const PRODUCT_DESCRIPTIONS = {
  generator: 'Gerador de Histórias IA',
  course_2d3d: 'Curso Estilo 2D + Cenário 3D',
  bundle: 'Gerador IA + Curso 2D/3D'
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const { payment_id, product_type = 'generator' } = body;
  if (!payment_id) return res.status(400).json({ error: 'payment_id obrigatório' });
  if (!['generator', 'course_2d3d', 'bundle'].includes(product_type)) {
    return res.status(400).json({ error: 'product_type inválido' });
  }

  const { db } = getFirebaseAdmin();
  const config = await getAdminConfig(db);

  if (!config.upsell_enabled) {
    return res.status(503).json({ error: 'Upsell temporariamente indisponível' });
  }

  const coursePaymentSnap = await db.collection('payments').doc(String(payment_id)).get();
  if (!coursePaymentSnap.exists) {
    return res.status(404).json({ error: 'Pagamento do curso não encontrado' });
  }
  const courseData = coursePaymentSnap.data();
  if (courseData.type !== 'course' || courseData.status !== 'approved') {
    return res.status(400).json({ error: 'Pagamento do curso não aprovado' });
  }

  const buyerEmail = (courseData.buyer_email || '').toLowerCase();
  const buyerName = courseData.buyer_name || 'Aluno(a)';

  const priceMap = {
    generator: Number(config.upsell_price || 19.90),
    course_2d3d: Number(config.course_2d3d_price || 9.00),
    bundle: Number(config.bundle_price || 22.00)
  };
  const price = priceMap[product_type];

  const token = (process.env.MERCADO_PAGO_ACCESS_TOKEN || '').trim();
  if (!token) return res.status(500).json({ error: 'Token MP não configurado' });

  const parts = buyerName.split(/\s+/);
  const firstName = parts[0] || 'Cliente';
  const lastName = parts.slice(1).join(' ') || 'Comprador';

  const mpPayload = {
    transaction_amount: price,
    description: PRODUCT_DESCRIPTIONS[product_type],
    payment_method_id: 'pix',
    notification_url: `${process.env.SITE_URL || 'https://lucasvideos.vercel.app'}/api/upsell/webhook`,
    metadata: {
      buyer_email: buyerEmail,
      buyer_name: buyerName,
      course_payment_id: payment_id,
      product_type
    },
    payer: {
      email: buyerEmail,
      first_name: firstName,
      last_name: lastName,
      identification: { type: 'CPF', number: '11067115803' }
    }
  };

  try {
    const mpRes = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': randomUUID(),
        'User-Agent': 'Vercel-Checkout-Pix/1.0'
      },
      body: JSON.stringify(mpPayload)
    });

    const mpData = await mpRes.json();
    if (!mpRes.ok) {
      return res.status(mpRes.status).json({ error: mpData.message || 'Erro MP', details: mpData });
    }

    const upsellPaymentId = String(mpData.id);

    try {
      await db.collection('payments').doc(upsellPaymentId).create({
        type: 'upsell',
        product_type,
        status: 'pending',
        amount: price,
        buyer_email: buyerEmail,
        buyer_name: buyerName,
        course_payment_id: payment_id,
        processed: false,
        uid: null,
        created_at: FieldValue.serverTimestamp()
      });
    } catch (e) {
      if (e.code !== 6) throw e;
    }

    const poi = mpData.point_of_interaction?.transaction_data || {};
    return res.status(200).json({
      success: true,
      payment_id: upsellPaymentId,
      buyer_email: buyerEmail,
      qr_code: poi.qr_code || '',
      qr_code_base64: poi.qr_code_base64 || '',
      amount: price
    });
  } catch (err) {
    console.error('[Upsell Create]', err);
    return res.status(500).json({ error: err.message || 'Erro interno' });
  }
}
