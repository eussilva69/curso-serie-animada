export function getNarrationInstructions(durationSeconds, wpm = 135) {
  const targetWords = Math.round((durationSeconds / 60) * wpm);
  const minWords = Math.round(targetWords * 0.85);
  const maxWords = Math.round(targetWords * 1.15);

  return `NARRAÇÃO — REGRAS OBRIGATÓRIAS:

DURAÇÃO: ${durationSeconds} segundos → alvo de ${targetWords} palavras (mínimo ${minWords}, máximo ${maxWords}).
Velocidade de referência: ${wpm} palavras por minuto. O tempo real depende da configuração no ElevenLabs.

FORMATO:
- Texto puro, sem nenhuma marcação
- Parágrafos curtos separados por linha em branco
- Frases curtas ou médias (máximo 20 palavras por frase)
- Pontuação favorece pausas naturais (vírgulas, reticências, pontos)
- Terceira pessoa preferencialmente
- Diálogos incorporados com travessão: — Frase do personagem.
- Português brasileiro natural e cotidiano

PROIBIDO na narração:
- Timestamps (00:00, [0:05], etc.)
- Tags como [cena], [câmera], [efeito], [pausa]
- Instruções para o narrador: (fale mais rápido), (emocionado)
- Nomes de seções: Introdução, Clímax, Conclusão
- Markdown: *, **, #, -, listas numeradas
- Emojis de qualquer tipo
- Comentários da IA: "Note que...", "Observe que..."
- Cabeçalhos de qualquer tipo

MODELO DE ESTILO:
"Esse aqui é o Lucas.

Tem 19 anos, mora com os pais e passa praticamente o dia inteiro no celular.

Até que, numa noite, ele escuta uma conversa que não deveria.

O pai estava reclamando com a mãe.

— Esse menino não faz nada da vida! Passa o dia inteiro nesse quarto!

Lucas ficou em silêncio.

Naquela noite, ele decidiu que precisava mudar a própria história."

APÓS GERAR: conte as palavras e informe em estimated_duration_seconds e word_count.`;
}
