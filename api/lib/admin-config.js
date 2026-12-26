const DEFAULTS = {
  upsell_price: 19.90,
  course_2d3d_price: 9.00,
  bundle_price: 22.00,
  course_2d3d_url: 'https://youtu.be/bcSQOIU7Jrk?is=i8R5xpgOzHQLw-aE',
  upsell_enabled: true,
  initial_credits: 50,
  generation_credits_cost: 5,
  credit_packs: [],
  generation_kill_switch: false,
  max_tokens_per_generation: 32768,
  max_context_chars: 8000,
  max_daily_tokens_per_user: 20000,
  daily_usd_limit: 10,
  monthly_usd_limit: 100,
  openai_model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  system_prompt_base: ''
};

export async function getAdminConfig(db) {
  try {
    const snap = await db.collection('admin_config').doc('settings').get();
    if (snap.exists) return { ...DEFAULTS, ...snap.data() };
  } catch {}
  return { ...DEFAULTS };
}

export { DEFAULTS as CONFIG_DEFAULTS };
