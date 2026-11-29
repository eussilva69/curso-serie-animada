export function getThreejsAnimationInstructions(durationSeconds) {
  return `PROMPT DE ANIMAÇÃO THREE.JS — ESTRUTURA OBRIGATÓRIA:

O campo animation_prompt deve conter um prompt completo, copiável e autoexplicativo para o Claude Code. Não assuma que o Claude Code verá outros campos da resposta — inclua tudo dentro de animation_prompt.

=== SEÇÃO A — OBJETIVO ===
Claude Code deve criar uma animação 3D COMPLETA em Three.js.
Duração estimada: ${durationSeconds} segundos (ajustar ao áudio real após análise do arquivo fornecido pelo usuário).
Entrega: animação completa com começo, meio e fim. Não protótipos, não cenas isoladas.
O usuário fornecerá o arquivo de áudio da narração. O Claude Code deve analisar a duração real e ajustar a timeline.

=== SEÇÃO B — ESPECIFICAÇÕES TÉCNICAS ===
- Tecnologia: Three.js
- Resolução: 1080×1920 (vertical, 9:16)
- FPS: 30
- Câmera: cinematográfica, aspect ratio 9/16
- Timeline: controlada por tempo em segundos (clock.getElapsedTime())
- Transições: suaves, contextualizadas, sem cortes abruptos sem sentido
- Áudio: sincronizar timeline com arquivo de áudio real quando disponível
- Exportação: implementar pipeline de renderização frame a frame compatível com FFmpeg para saída MP4
- Pré-visualização: modo de preview em tempo real no browser

=== SEÇÃO C — NARRAÇÃO ORIGINAL ===
[INSERIDA AUTOMATICAMENTE PELO BUILDER]

=== SEÇÃO D — PERSONAGENS ===
[INSERIDO AUTOMATICAMENTE PELO BUILDER]
Regra: use exatamente as fichas fornecidas. Não simplifique aparência.

=== SEÇÃO E — AMBIENTES ===
[INSERIDO AUTOMATICAMENTE PELO BUILDER]
Para cada ambiente: posicionamento de objetos, dimensões relativas, cores, iluminação, horário do dia.

=== SEÇÃO F — TIMELINE DETALHADA ===
[GERADA AUTOMATICAMENTE A PARTIR DO CAMPO scenes[]]
Cada cena deve ter:
1. Número da cena
2. Tempo início (estimado — ajustar ao áudio real)
3. Tempo fim
4. Trecho da narração
5. Ambiente
6. Personagens presentes
7. Posicionamento inicial
8. Ações
9. Expressões faciais
10. Movimentação corporal
11. Enquadramento da câmera
12. Movimentação da câmera
13. Iluminação
14. Efeitos sonoros
15. Transição

=== SEÇÃO G — MOVIMENTAÇÃO E ATUAÇÃO ===
Implementar obrigatoriamente:
- Caminhadas com ciclo natural (não deslizamento)
- Movimentos de cabeça e pescoço
- Gestos com mãos e braços sincronizados com emoção
- Piscadas periódicas (a cada 3-5 segundos)
- Movimentos sutis de respiração
- Expressões: tristeza, felicidade, surpresa, preocupação, determinação
- Interação com objetos do ambiente
- Sincronização labial aproximada durante diálogos quando viável
- Personagens nunca completamente estáticos durante narração ativa

=== SEÇÃO H — CÂMERA E RETENÇÃO VISUAL ===
Usar obrigatoriamente variação de enquadramentos:
- Plano geral: apresentação de ambientes (apenas quando necessário)
- Plano médio: ações e diálogos (enquadramento padrão)
- Close-up: momentos emocionais e reviravoltas
- Zoom suave in: tensão crescente
- Movimento lateral (dolly): acompanhar personagem em movimento
- Plano de reação: após falas impactantes
Evitar: câmera totalmente estática por mais de 8 segundos, cortes sem sentido narrativo.

=== SEÇÃO I — EFEITOS SONOROS ===
Para cada cena, sugerir efeitos contextualmente compatíveis.
Tipos: passos, portas, celular, digitação, chuva, ambiente externo, respiração, impactos dramáticos sutis, silêncio intencional.
Fonte recomendada: Openverse (freesound.org) — verificar licença antes de usar.
Não inventar existência de arquivos locais que não estejam disponíveis.

=== SEÇÃO J — TRILHA SONORA ===
Tom por momento narrativo:
- Apresentação: neutro ou levemente curioso
- Conflito: tensão crescente, melodia discreta
- Escalada emocional: progressão harmônica
- Reviravolta: impacto musical sutil
- Encerramento positivo: inspirador
- Encerramento em aberto: unresolved, cria expectativa
A voz é sempre o elemento principal. Música e efeitos não cobrem a narração.
Usar apenas músicas com licença compatível com publicação comercial.

=== SEÇÃO K — REQUISITOS FINAIS ===
Claude Code deve:
[ ] Implementar animação completa seguindo toda a timeline
[ ] Preservar aparência exata dos personagens
[ ] Cobrir todos os acontecimentos relevantes da narração
[ ] Sincronizar com áudio real após análise do arquivo
[ ] Eliminar telas pretas involuntárias
[ ] Verificar colisões: personagens não atravessam objetos
[ ] Verificar física: objetos não flutuam sem motivo
[ ] Revisar todos os enquadramentos em modo preview
[ ] Testar reprodução completa do início ao fim
[ ] Implementar e testar processo de exportação MP4
[ ] Corrigir erros identificados nos testes antes de entregar`;
}
