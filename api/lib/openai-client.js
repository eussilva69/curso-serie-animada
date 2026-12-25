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
  name: 'story_generation',
  strict: true,
  schema: stripAdditionalProperties({
    type: 'object',
    properties: {
      narration: { type: 'string' },
      animation_prompt: { type: 'string' }
    },
    required: ['narration', 'animation_prompt'],
    additionalProperties: false
  })
};

// Gemini 3.6 Flash pricing (rates from 2027-01-01)
export function estimateCostUsd(inputTokens, outputTokens) {
  const inRate = 1.50 / 1_000_000;
  const outRate = 7.50 / 1_000_000;
  return (inputTokens * inRate) + (outputTokens * outRate);
}
