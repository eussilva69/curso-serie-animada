import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { getAdminConfig } from '../lib/admin-config.js';
import { getOpenAI, EPISODE_SCHEMA, estimateCostUsd } from '../lib/openai-client.js';

const SYSTEM_PROMPT = `Você é um gerador de histórias animadas em português brasileiro.

Dado o resumo da história fornecido pelo usuário, gere exatamente dois campos:

1. narration: narração completa em português, fluida e envolvente, adequada para ser lida em voz alta como um curta-metragem animado. Sem tags técnicas, sem colchetes, apenas texto puro.

2. animation_prompt: prompt detalhado em inglês para geração de animação 3D, descrevendo estilo visual, personagens, ambientes, iluminação, câmera e atmosfera. Seja específico e rico em detalhes visuais.

Responda apenas com o JSON estruturado conforme o schema.`;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const { idempotency_key, idea = '' } = body;

  if (!idempotency_key) return res.status(400).json({ error: 'idempotency_key obrigatório' });
  if (!idea || idea.trim().length === 0) return res.status(400).json({ error: 'Descreva sua história' });
  if (idea.length > 2000) return res.status(400).json({ error: 'Descrição muito longa (máx 2000 chars)' });

  const { db } = getFirebaseAdmin();
  const config = await getAdminConfig(db);

  if (config.generation_kill_switch) {
    return res.status(503).json({ error: 'Gerações temporariamente suspensas. Tente novamente em breve.' });
  }

  // Idempotency check
  const genRef = db.collection('generations').doc(idempotency_key);
  const existingGen = await genRef.get();
  if (existingGen.exists) {
    const d = existingGen.data();
    if (d.status === 'success') return res.status(200).json({ ...d.result, generation_id: idempotency_key });
    if (d.status === 'pending') return res.status(409).json({ error: 'Geração em andamento. Aguarde.' });
  }

  // Global USD daily limit
  const todayKey = new Date().toISOString().slice(0, 10);
  const globalSnap = await db.collection('admin_config').doc('global_usage').get();
  const globalData = globalSnap.exists ? globalSnap.data() : {};
  if (globalData.daily_date === todayKey && (globalData.daily_usd_used || 0) >= (config.daily_usd_limit || 10)) {
    return res.status(429).json({ error: 'Limite diário de gerações atingido. Tente amanhã.' });
  }

  // Per-IP daily limit
  const uid = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'anonymous';
  const DAILY_LIMIT = config.daily_generations_per_user || 4;
  const todayStr = todayKey;
  const userRef = db.collection('users').doc(uid);

  try {
    await db.runTransaction(async (txn) => {
      const snap = await txn.get(userRef);
      const data = snap.data() || {};
      const count = data.daily_reset_date === todayStr ? (data.daily_count || 0) : 0;
      if (count >= DAILY_LIMIT) throw new Error('daily_limit');
      txn.set(userRef, { daily_count: count + 1, daily_reset_date: todayStr, uid }, { merge: true });
    });
  } catch (err) {
    if (err.message === 'daily_limit') return res.status(429).json({ error: `Limite de ${DAILY_LIMIT} gerações por dia atingido.` });
    return res.status(500).json({ error: err.message });
  }

  await genRef.set({ uid, status: 'pending', created_at: FieldValue.serverTimestamp() });

  const genAI = getOpenAI();
  const model = genAI.getGenerativeModel({
    model: config.gemini_model || process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: EPISODE_SCHEMA.schema,
      maxOutputTokens: config.max_tokens_per_generation || 8192
    }
  });

  let inputTokens = 0, outputTokens = 0, result;

  try {
    const response = await model.generateContent(SYSTEM_PROMPT + '\n\nHistória: ' + idea);
    const usage = response.response.usageMetadata;
    inputTokens = usage?.promptTokenCount || 0;
    outputTokens = (usage?.candidatesTokenCount || 0) + (usage?.thoughtsTokenCount || 0);
    const rawText = response.response.text();
    if (!rawText) throw new Error('Resposta vazia do Gemini');
    result = JSON.parse(rawText);
  } catch (aiErr) {
    await db.runTransaction(async (txn) => {
      txn.set(userRef, { daily_count: FieldValue.increment(-1) }, { merge: true });
    });
    await genRef.update({ status: 'failed', error: aiErr.message });
    console.error('[Generate] Gemini error:', aiErr);
    return res.status(502).json({
      error: 'Erro ao gerar conteúdo. Tente novamente.',
      details: aiErr?.message || 'Erro desconhecido no Gemini'
    });
  }

  if (!result.narration || !result.animation_prompt) {
    await genRef.update({ status: 'failed', error: 'Campos ausentes na resposta' });
    return res.status(502).json({ error: 'Resposta incompleta do modelo. Tente novamente.' });
  }

  const costUsd = estimateCostUsd(inputTokens, outputTokens);

  await db.runTransaction(async (txn) => {
    txn.set(userRef, { daily_tokens_used: FieldValue.increment(inputTokens + outputTokens) }, { merge: true });
    txn.update(genRef, { status: 'success', input_tokens: inputTokens, output_tokens: outputTokens, cost_usd_estimated: costUsd, result });
  });

  // Update global usage (non-critical)
  try {
    const globalRef = db.collection('admin_config').doc('global_usage');
    await db.runTransaction(async (txn) => {
      const snap = await txn.get(globalRef);
      const d = snap.exists ? snap.data() : {};
      txn.set(globalRef, {
        daily_date: todayKey,
        daily_usd_used: d.daily_date === todayKey ? (d.daily_usd_used || 0) + costUsd : costUsd,
        monthly_date: todayKey.slice(0, 7),
        monthly_usd_used: d.monthly_date === todayKey.slice(0, 7) ? (d.monthly_usd_used || 0) + costUsd : costUsd
      }, { merge: true });
    });
  } catch (e) {
    console.warn('[Generate] Could not update global usage:', e.message);
  }

  return res.status(200).json({
    narration: result.narration,
    animation_prompt: result.animation_prompt,
    generation_id: idempotency_key
  });
}
