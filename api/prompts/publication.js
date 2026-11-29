export function getPublicationInstructions(episodeNumber, totalEpisodes, productPlug, ctaGoal) {
  const isMultiPart = totalEpisodes && totalEpisodes > 1;
  const partLabel = isMultiPart ? ` — PARTE ${episodeNumber}` : '';

  let productSection = '';
  if (productPlug && productPlug.trim()) {
    productSection = `\nINTEGRAÇÃO DE PRODUTO/SERVIÇO:
O usuário quer divulgar: "${productPlug}"
Regras:
- Introduza naturalmente dentro do contexto narrativo
- Não transforme a história em propaganda
- A divulgação surge como parte coerente dos acontecimentos
- Não invente faturamentos, depoimentos ou resultados comerciais
- Se a história for fictícia, não apresente como depoimento real\n`;
  }

  let ctaSection = '';
  if (ctaGoal && ctaGoal.trim()) {
    ctaSection = `\nOBJETIVO DO CTA: ${ctaGoal}\n`;
  }

  return `THUMBNAIL:
- Formato: vertical 9:16
- Personagem principal em destaque com expressão relacionada ao episódio
- Cenário relevante ao contexto
- Composição simples, foco no personagem
- Texto curto e impactante no campo thumbnail_prompt
- Se houver sequência, incluir identificação: "NOME${partLabel}"
- Evitar excesso de elementos visuais

LEGENDA (social_caption):
- Curta e que desperte curiosidade sem revelar tudo
- Português brasileiro natural
- Sem promessas de viralização ou garantias de resultado
- CTA contextualizado no campo cta
- Hashtags relevantes ao nicho quando adequado
${productSection}${ctaSection}`;
}
