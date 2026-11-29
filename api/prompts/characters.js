export function getCharacterInstructions(existingCharacters = []) {
  const hasExisting = existingCharacters && existingCharacters.length > 0;

  let existing = '';
  if (hasExisting) {
    existing = `\nPERSONAGENS EXISTENTES (mantenha EXATAMENTE estas características):\n`;
    for (const c of existingCharacters) {
      existing += `\n${c.name} (${c.id}):\n`;
      existing += `  Aparência: ${c.appearance}\n`;
      existing += `  Vestimenta: ${c.clothing}\n`;
      existing += `  Personalidade: ${c.personality}\n`;
      existing += `  Movimentação: ${c.movement_style}\n`;
      if (c.relationships) existing += `  Relacionamentos: ${c.relationships}\n`;
    }
    existing += `\nNÃO modifique nenhuma dessas características sem justificativa narrativa explícita.\n`;
  }

  return `IDENTIDADE VISUAL DOS PERSONAGENS:${existing}

PARA CADA PERSONAGEM (novo ou existente relevante no episódio), defina no campo characters[]:
- id: identificador único (ex: char_lucas_01) — reutilize o mesmo id nos episódios seguintes
- name: nome completo
- age: idade com unidade (ex: "19 anos")
- appearance: altura, proporções, tom de pele, formato do rosto, olhos, cabelo
- clothing: roupa completa incluindo calçados e acessórios
- personality: traços de personalidade e expressões características
- movement_style: postura, forma de se mover, como evolui ao longo da história
- relationships: relação com outros personagens

ESTILO 3D PADRÃO:
- Personagens cartunizados tridimensionais
- Geometria estilizada com proporções levemente exageradas
- Materiais de aparência suave
- Expressões faciais perceptíveis
- NÃO represente personagens como caixas, esferas ou objetos geométricos sem identidade visual

CONSISTÊNCIA ENTRE EPISÓDIOS:
- Reutilize exatamente a mesma descrição dos episódios anteriores
- Mudanças intencionais (corte de cabelo, nova roupa) devem ser explicitadas como parte da narrativa
- Inclua a ficha completa mesmo em episódios de continuação`;
}
