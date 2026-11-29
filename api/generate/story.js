import { getFirebaseAdmin, FieldValue } from '../lib/firebase-admin.js';
import { verifyAuth, handleAuthError } from '../lib/auth-middleware.js';
import { getAdminConfig } from '../lib/admin-config.js';
import { getOpenAI, EPISODE_SCHEMA, estimateCostUsd } from '../lib/openai-client.js';
import { buildPrompt } from '../prompts/builder.js';

function countWords(text) {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function validateQuality(result, durationSeconds, wpm = 135) {
  const errors = [];
  const targetWords = Math.round((durationSeconds / 60) * wpm);
  const actual = result.word_count || countWords(result.narration);
  const tolerance = 0.20;

  if (actual < targetWords * (1 - tolerance)) {
    errors.push(`Narração curta: ${actual} palavras, esperado ~${targetWords}`);
  }
  if (actual > targetWords * (1 + tolerance)) {
    errors.push(`Narração longa: ${actual} palavras, esperado ~${targetWords}`);
  }
  if (!result.narration || result.narration.length < 50) {
    errors.push('Narração ausente ou muito curta');
  }
  if (!result.scenes || result.scenes.length === 0) {
    errors.push('Nenhuma cena gerada');
  }
  if (!result.animation_prompt || result.animation_prompt.length < 200) {
    errors.push('Prompt de animação ausente ou incompleto');
  }
  if (!result.characters || result.characters.length === 0) {
    errors.push('Nenhum personagem definido');
  }
  if (!result.thumbnail_prompt) {
    errors.push('Thumbnail prompt ausente');
  }

  // Check narration is clean (no technical tags leaked in)
  const techTagPattern = /\[\d+:\d+\]|\[cena\]|\[câmera\]|<[a-z]+>/i;
  if (techTagPattern.test(result.narration)) {
    errors.push('Narração contém tags técnicas');
  }

  // Check scene timestamps don't overlap (basic check)
  if (result.scenes && result.scenes.length > 1) {
    for (let i = 1; i < result.scenes.length; i++) {
      const prev = result.scenes[i - 1];
      const curr = result.scenes[i];
      if (prev.time_end && curr.time_start && prev.time_end > curr.time_start) {
        errors.push(`Cenas ${i} e ${i + 1} com timestamps sobrepostos`);
        break;
      }
    }
  }

  return errors;
}

async function clearStaleReservation(db, uid, userData) {
  const reservedUntil = userData.reserved_until?.toDate?.() || userData.reserved_until;
  if (!reservedUntil) return;
  if (new Date(reservedUntil) < new Date()) {
    await db.collection('users').doc(uid).update({
      credits_reserved: 0,
      reserved_until: null
    });
  }
}

async function loadPreviousEpisodes(db, projectId, uid) {
  try {
    const snap = await db.collection('episodes')
      .where('project_id', '==', projectId)
      .where('uid', '==', uid)
      .orderBy('number', 'asc')
      .limit(10)
      .get();
    return snap.docs.map(d => ({ ...d.data(), episode_number: d.data().number }));
  } catch {
    return [];
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let user;
  try {
    user = await verifyAuth(req);
  } catch (err) {
    return handleAuthError(res, err);
  }

  if (!user.hasGenerator) {
    return res.status(403).json({ error: 'Sem acesso ao gerador. Adquira o Gerador de Histórias IA.' });
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const {
    idempotency_key,
    project_id,
    episode_number = 1,
    total_episodes = 1,
    idea = '',
    style = '',
    duration_seconds = 60,
    product_plug = '',
    cta_goal = '',
    wpm
  } = body;

  if (!idempotency_key) return res.status(400).json({ error: 'idempotency_key obrigatório' });
  if (!idea || idea.trim().length === 0) return res.status(400).json({ error: 'idea obrigatória' });
  if (idea.length > 2000) return res.status(400).json({ error: 'idea muito longa (máx 2000 chars)' });
  if (duration_seconds < 10 || duration_seconds > 600) {
    return res.status(400).json({ error: 'duration_seconds deve estar entre 10 e 600' });
  }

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
    if (d.status === 'success') {
      return res.status(200).json({ ...d.result, generation_id: idempotency_key, credits_remaining: user.credits });
    }
    if (d.status === 'pending') {
      return res.status(409).json({ error: 'Geração em andamento. Aguarde.' });
    }
  }

  // Global USD limits
  const globalSnap = await db.collection('admin_config').doc('global_usage').get();
  const globalData = globalSnap.exists ? globalSnap.data() : {};
  const todayKey = new Date().toISOString().slice(0, 10);
  if (globalData.daily_date === todayKey && (globalData.daily_usd_used || 0) >= (config.daily_usd_limit || 10)) {
    return res.status(429).json({ error: 'Limite diário de gerações atingido. Tente amanhã.' });
  }

  const creditCost = config.generation_credits_cost || 5;
  const uid = user.uid;

  const userRef = db.collection('users').doc(uid);
  const freshUserSnap = await userRef.get();
  const freshUser = freshUserSnap.data();

  await clearStaleReservation(db, uid, freshUser);
  const currentCredits = freshUser.credits || 0;

  const reservedUntil = freshUser.reserved_until?.toDate?.() || freshUser.reserved_until;
  if (reservedUntil && new Date(reservedUntil) > new Date()) {
    return res.status(409).json({ error: 'Uma geração já está em andamento. Aguarde concluir.' });
  }
  if (currentCredits < creditCost) {
    return res.status(402).json({ error: `Créditos insuficientes. Você tem ${currentCredits} crédito(s), necessário: ${creditCost}.` });
  }

  // Atomic credit reservation
  const reservedUntilTime = new Date(Date.now() + 5 * 60 * 1000);
  try {
    await db.runTransaction(async (txn) => {
      const snap = await txn.get(userRef);
      const data = snap.data();
      if ((data.credits || 0) < creditCost) throw new Error('credits_insufficient');
      txn.update(userRef, {
        credits: FieldValue.increment(-creditCost),
        credits_reserved: FieldValue.increment(creditCost),
        reserved_until: reservedUntilTime
      });
    });
  } catch (err) {
    const msg = err.message === 'credits_insufficient' ? 'Créditos insuficientes.' : err.message;
    return res.status(402).json({ error: msg });
  }

  await genRef.set({
    uid,
    project_id: project_id || null,
    episode_number,
    status: 'pending',
    created_at: FieldValue.serverTimestamp()
  });

  // Load project context
  let project = null;
  let existingCharacters = [];
  let previousEpisodes = [];
  let adminPromptOverrides = {};

  if (project_id) {
    try {
      const projSnap = await db.collection('projects').doc(project_id).get();
      if (projSnap.exists && projSnap.data().uid === uid) {
        project = { id: project_id, ...projSnap.data() };
        existingCharacters = project.characters || [];
        previousEpisodes = await loadPreviousEpisodes(db, project_id, uid);
      }
    } catch (e) {
      console.warn('[Generate] Could not load project context:', e.message);
    }
  }

  // Load admin prompt overrides from Firestore
  try {
    const promptsSnap = await db.collection('admin_config').doc('prompts').get();
    if (promptsSnap.exists) adminPromptOverrides = promptsSnap.data();
  } catch { /* use defaults */ }

  // Build the prompt using modular system
  const { systemPrompt, userMessage } = buildPrompt({
    storyIdea: idea,
    durationSeconds: duration_seconds,
    episodeNumber: episode_number,
    totalEpisodes: total_episodes,
    style,
    productPlug: product_plug,
    ctaGoal: cta_goal,
    existingCharacters,
    project,
    previousEpisodes,
    wpm: wpm || config.narration_wpm || 135,
    adminPromptOverrides
  });

  const openai = getOpenAI();
  let inputTokens = 0, outputTokens = 0, result;

  try {
    const response = await openai.responses.create({
      model: config.openai_model || process.env.OPENAI_MODEL || 'gpt-4o-mini',
      instructions: systemPrompt,
      input: [{ role: 'user', content: userMessage }],
      text: {
        format: {
          type: 'json_schema',
          json_schema: EPISODE_SCHEMA
        }
      },
      max_output_tokens: config.max_tokens_per_generation || 6000
    });

    inputTokens = response.usage?.input_tokens || 0;
    outputTokens = response.usage?.output_tokens || 0;
    result = JSON.parse(response.output_text);
  } catch (aiErr) {
    await db.runTransaction(async (txn) => {
      txn.update(userRef, {
        credits: FieldValue.increment(creditCost),
        credits_reserved: FieldValue.increment(-creditCost),
        reserved_until: null
      });
    });
    await genRef.update({ status: 'failed', error: aiErr.message });
    console.error('[Generate] OpenAI error:', aiErr);
    return res.status(502).json({ error: 'Erro ao gerar conteúdo. Créditos devolvidos. Tente novamente.' });
  }

  // Quality validation (programmatic — no extra API calls)
  const qualityErrors = validateQuality(result, duration_seconds, wpm || config.narration_wpm || 135);
  if (qualityErrors.length > 0) {
    console.warn('[Generate] Quality warnings:', qualityErrors);
    // Non-fatal: log but don't fail. Surface to client as warnings.
  }

  // Enrich word_count if AI didn't set it correctly
  if (!result.word_count) {
    result.word_count = countWords(result.narration);
  }

  const costUsd = estimateCostUsd(inputTokens, outputTokens);

  let episodeId;
  await db.runTransaction(async (txn) => {
    txn.update(userRef, {
      credits_reserved: FieldValue.increment(-creditCost),
      reserved_until: null,
      daily_tokens_used: FieldValue.increment(inputTokens + outputTokens)
    });

    txn.update(genRef, {
      status: 'success',
      model: config.openai_model || 'gpt-4o-mini',
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cost_usd_estimated: costUsd,
      credits_used: creditCost,
      quality_warnings: qualityErrors,
      result
    });

    const ledgerRef = db.collection('credits_ledger').doc();
    txn.set(ledgerRef, {
      uid,
      delta: -creditCost,
      balance_after: currentCredits - creditCost,
      reason: 'generation',
      ref_id: idempotency_key,
      created_at: FieldValue.serverTimestamp()
    });

    if (project_id) {
      const epRef = db.collection('episodes').doc();
      episodeId = epRef.id;
      txn.set(epRef, {
        project_id,
        uid,
        number: episode_number,
        title: result.episode_title,
        summary: result.continuity_summary,
        narration: result.narration,
        word_count: result.word_count,
        estimated_duration_seconds: result.estimated_duration_seconds,
        animation_prompt: result.animation_prompt,
        scenes: result.scenes || [],
        characters: result.characters || [],
        environments: result.environments || [],
        sound_design: result.sound_design || '',
        social_caption: result.social_caption,
        thumbnail_prompt: result.thumbnail_prompt,
        cta: result.cta,
        continuity_summary: result.continuity_summary,
        unresolved_conflicts: result.unresolved_conflicts,
        next_episode_hook: result.next_episode_hook,
        generation_id: idempotency_key,
        created_at: FieldValue.serverTimestamp()
      });

      const projRef = db.collection('projects').doc(project_id);
      txn.update(projRef, {
        characters: result.characters || existingCharacters,
        episode_count: FieldValue.increment(1),
        updated_at: FieldValue.serverTimestamp()
      });
    }
  });

  // Update global usage (non-critical)
  try {
    const globalRef = db.collection('admin_config').doc('global_usage');
    await db.runTransaction(async (txn) => {
      const snap = await txn.get(globalRef);
      const d = snap.exists ? snap.data() : {};
      const isToday = d.daily_date === todayKey;
      const isThisMonth = d.monthly_date === todayKey.slice(0, 7);
      txn.set(globalRef, {
        daily_date: todayKey,
        daily_usd_used: isToday ? (d.daily_usd_used || 0) + costUsd : costUsd,
        monthly_date: todayKey.slice(0, 7),
        monthly_usd_used: isThisMonth ? (d.monthly_usd_used || 0) + costUsd : costUsd
      }, { merge: true });
    });
  } catch (e) {
    console.warn('[Generate] Could not update global usage:', e.message);
  }

  const freshSnap = await userRef.get();
  const creditsRemaining = freshSnap.data()?.credits || 0;

  return res.status(200).json({
    ...result,
    generation_id: idempotency_key,
    episode_id: episodeId || null,
    credits_remaining: creditsRemaining,
    quality_warnings: qualityErrors.length > 0 ? qualityErrors : undefined
  });
}
