export function getContinuityContext(project, previousEpisodes = []) {
  if (!previousEpisodes || previousEpisodes.length === 0) {
    return `EPISÓDIO: 1 (início da série)
O projeto "${project?.title || 'Nova Série'}" começa aqui. Não há histórico anterior.`;
  }

  const last = previousEpisodes[previousEpisodes.length - 1];
  const episodeCount = previousEpisodes.length;
  const nextEp = episodeCount + 1;

  let ctx = `CONTINUIDADE DA SÉRIE — "${project?.title || 'Série'}":

Episódio atual: ${nextEp}
Episódios anteriores: ${episodeCount}

ÚLTIMO ACONTECIMENTO (EP ${episodeCount}):
${last.continuity_summary || last.summary || 'Resumo não disponível'}

`;

  if (last.unresolved_conflicts) {
    ctx += `CONFLITOS EM ABERTO:\n${last.unresolved_conflicts}\n\n`;
  }

  if (last.next_episode_hook) {
    ctx += `GANCHO PARA ESTE EPISÓDIO:\n${last.next_episode_hook}\n\n`;
  }

  if (previousEpisodes.length > 1) {
    ctx += `RESUMO DOS EPISÓDIOS ANTERIORES (do mais antigo ao mais recente):\n`;
    for (const ep of previousEpisodes) {
      if (ep.episode_number && ep.continuity_summary) {
        ctx += `EP ${ep.episode_number}: ${ep.continuity_summary}\n`;
      }
    }
    ctx += '\n';
  }

  ctx += `REGRAS DE CONTINUIDADE:
- O episódio ${nextEp} começa a partir do último acontecimento
- Não repita eventos já narrados nos episódios anteriores
- Reutilize as identidades visuais dos personagens existentes sem alteração
- Preserve os ambientes recorrentes conforme estabelecido
- Resolva ou aprofunde os conflitos em aberto
- Use o gancho do episódio anterior como ponto de partida se houver`;

  return ctx;
}
