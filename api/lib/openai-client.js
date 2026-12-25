import { GoogleGenerativeAI } from '@google/generative-ai';

let _genAI = null;
export function getOpenAI() {
  if (!_genAI) _genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  return _genAI;
}

// Strip additionalProperties (not supported in Gemini responseSchema)
function stripAdditionalProperties(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const { additionalProperties, ...rest } = schema;
  if (rest.properties) {
    rest.properties = Object.fromEntries(
      Object.entries(rest.properties).map(([k, v]) => [k, stripAdditionalProperties(v)])
    );
  }
  if (rest.items) rest.items = stripAdditionalProperties(rest.items);
  return rest;
}

export const EPISODE_SCHEMA = {
  name: 'episode_generation',
  strict: true,
  schema: stripAdditionalProperties({
    type: 'object',
    properties: {
      project_title: { type: 'string' },
      story_summary: { type: 'string' },
      episode_number: { type: 'integer' },
      episode_title: { type: 'string' },
      narration: { type: 'string' },
      word_count: { type: 'integer' },
      estimated_duration_seconds: { type: 'number' },
      characters: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            age: { type: 'string' },
            appearance: { type: 'string' },
            clothing: { type: 'string' },
            personality: { type: 'string' },
            movement_style: { type: 'string' },
            relationships: { type: 'string' }
          },
          required: ['id','name','age','appearance','clothing','personality','movement_style','relationships'],
          additionalProperties: false
        }
      },
      environments: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            objects_and_furniture: { type: 'string' },
            colors: { type: 'string' },
            lighting: { type: 'string' },
            time_of_day: { type: 'string' },
            atmosphere: { type: 'string' }
          },
          required: ['id','name','description','objects_and_furniture','colors','lighting','time_of_day','atmosphere'],
          additionalProperties: false
        }
      },
      scenes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            scene_number: { type: 'integer' },
            time_start: { type: 'string' },
            time_end: { type: 'string' },
            narration_excerpt: { type: 'string' },
            environment_id: { type: 'string' },
            characters_present: { type: 'array', items: { type: 'string' } },
            initial_positions: { type: 'string' },
            character_actions: { type: 'string' },
            facial_expressions: { type: 'string' },
            body_movement: { type: 'string' },
            camera_framing: { type: 'string' },
            camera_movement: { type: 'string' },
            lighting_notes: { type: 'string' },
            sound_effects: { type: 'string' },
            music: { type: 'string' },
            transition: { type: 'string' }
          },
          required: [
            'scene_number','time_start','time_end','narration_excerpt',
            'environment_id','characters_present','initial_positions',
            'character_actions','facial_expressions','body_movement',
            'camera_framing','camera_movement','lighting_notes',
            'sound_effects','music','transition'
          ],
          additionalProperties: false
        }
      },
      animation_prompt: { type: 'string' },
      sound_design: { type: 'string' },
      thumbnail_prompt: { type: 'string' },
      social_caption: { type: 'string' },
      cta: { type: 'string' },
      continuity_summary: { type: 'string' },
      unresolved_conflicts: { type: 'string' },
      next_episode_hook: { type: 'string' }
    },
    required: [
      'project_title','story_summary','episode_number','episode_title',
      'narration','word_count','estimated_duration_seconds',
      'characters','environments','scenes',
      'animation_prompt','sound_design','thumbnail_prompt',
      'social_caption','cta',
      'continuity_summary','unresolved_conflicts','next_episode_hook'
    ],
    additionalProperties: false
  })
};

// Gemini 2.0 Flash pricing
export function estimateCostUsd(inputTokens, outputTokens) {
  const inRate = 0.075 / 1_000_000;
  const outRate = 0.30 / 1_000_000;
  return (inputTokens * inRate) + (outputTokens * outRate);
}
