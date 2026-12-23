"use strict";

const $ = id => document.getElementById(id);

/* ================= idioma da página =================
   O painel é escrito em português; o inglês é a tradução. Duas metades:

   - texto do jogo (habilidade, artefato, efeito) vem pronto do servidor, que
     guarda o original em inglês e traduz na saída — daí o `idioma=en` colado
     em toda chamada de API;
   - texto do painel: o que está no HTML carrega o inglês num `data-en` ao
     lado, e o que o JavaScript escreve passa por `T()`.

   Trocar de idioma não recarrega: redesenha a aba à vista na hora. As
   escondidas ficam com o texto do idioma antigo até alguém voltar a elas, e
   `trocarGuia` confere em `idiomaDesenhadoPorAba` se é preciso redesenhar. */
const IDIOMAS = { pt: "PT", en: "EN" };
let idioma = "pt";
try { idioma = localStorage.getItem("idioma") === "en" ? "en" : "pt"; } catch { }
// aba que ninguém abriu ainda conta como desenhada no idioma da carga: algumas
// (o otimizador) montam os filtros ao subir, antes de qualquer visita
const idiomaDesenhadoPorAba = {};
const idiomaDaCarga = idioma;
window.idioma = idioma;

/* Sufixo para as chamadas de API. Em português não manda nada: o servidor já
   responde traduzido por padrão. */
function paramIdioma(juntar) {
  if (idioma !== "en") return "";
  return (juntar ? "&" : "?") + "idioma=en";
}

const UI_EN = {
  // ficha do personagem
  "Taxa de vitória": "Win rate", "Ataque": "Attack", "Defesa": "Defense", "Vida": "Health", "Velocidade": "Speed",
  "Chance de Acerto Crítico": "Critical Hit Chance", "Dano Crítico": "Critical Hit Damage",
  "Eficácia": "Effectiveness", "Resistência a Efeitos": "Effect Resistance",
  "Chance de Ataque Duplo": "Dual Attack Chance", "Ataque duplo": "Dual Attack",
  "Chance crítica": "Critical Hit Chance", "Resistência": "Effect Resistance",
  "Crítico": "Critical", "Crítico %": "Critical %", "Dano crít. %": "Crit Dmg %",
  "Efetividade %": "Effectiveness %", "Resistência %": "Effect Resistance %",
  "Nível": "Level", "Desperto": "Awakened",
  "Imprint próprio (SSS)": "Self Imprint (SSS)", "Exclusivo equipado": "EE Equipped",
  "Conjunto Enfraquecer": "Weakening Set", "Conjunto Velocidade": "Speed Set",
  "Liberação": "Imprint Release", "Concentração": "Imprint Concentration",
  "vale para o time": "applies to the whole team", "vale só para ele": "applies to this hero only",
  "Status": "Stats", "O que está contando": "What counts", "Imprint": "Imprint",
  "Status e imprint": "Stats / Imprint",
  "herói puro, sem equipamento — os interruptores refazem a conta":
    "bare hero, no gear — the switches redo the math",
  "tem curadoria do administrador": "has admin curation",
  "curadoria manual": "manual curation",
  "fonte indisponível": "source unavailable",
  "sem dados de build": "no build data",
  "builds analisadas": "builds analyzed",
  "sem builds suficientes pra filtrar": "not enough builds to filter",
  "nenhuma build real bate com esse filtro": "no real build matches this filter",
  "com esse filtro": "with this filter",
  "Não consegui buscar as builds agora (a fonte não respondeu). Tente de novo em instantes.":
    "Could not fetch builds right now (source did not respond). Try again in a moment.",
  "Ainda não há builds de jogadores suficientes pra calcular sets e artefatos deste personagem.":
    "There are not enough player builds yet to calculate sets and artifacts for this hero.",
  "Clique num conjunto ou artefato pra ver a média só daquele filtro — dá pra combinar os dois.":
    "Click a set or artifact to see averages for that filter — you can combine both.",
  "Nenhum personagem encontrado.": "No heroes found.",
  "Nenhum personagem com esses filtros.": "No heroes match these filters.",
  "Limpar filtros": "Clear filters",

  // habilidades
  "Habilidades": "Hero Skills", "Habilidade": "Skill", "Passiva": "Passive",
  "Ganha": "Acquire", "alma": "Soul", "almas": "Souls",
  "turno": "turn", "turnos": "turns",
  "Queima de alma": "Soulburn", "Aprimoramento": "Enhancement",
  "Aprimoramentos": "Skill Enhancements", "Multiplicadores": "Skill Multipliers",
  "Com aprimoramento": "Enhanced", "Sem": "Base",
  "valores no aprimoramento máximo": "values at max enhancement",
  "valores sem aprimoramento": "values without enhancement",

  // exclusivo e despertar
  "Equipamento exclusivo": "Exclusive Equipment", "Efeito": "Effect",
  "o efeito é sorteado: cada cópia sai com um dos três":
    "the effect is rolled: each copy gets one of the three",
  "Despertar": "Awakening", "Total dos seis nós": "Total of all six nodes",
  "Nó": "Node", "sobe habilidade": "skill upgrade",

  // artefatos
  "Artefatos": "Artifacts", "Raridade": "Rarity", "Todas": "All",
  "Classe": "Class", "Todas as classes": "All classes",
  "Sem classe (qualquer herói)": "No class (any hero)",
  "Ordenar por": "Sort by", "Nome (A–Z)": "Name (A–Z)",
  "Buscar artefato": "Search artifact",
  "Nome do artefato ou do herói...": "Artifact or hero name...",
  "Todos os artefatos": "All artifacts", "qualquer herói": "any hero",
  "exclusivo de": "exclusive to", "Efeito no rank máximo": "Effect at max rank",
  "Efeito no rank base": "Effect at base rank", "Nome em pt": "Name in pt",
  "Vem com": "Comes with", "Nenhum artefato com esses filtros.": "No artifact matches these filters.",
  "artefatos": "artifacts", "de": "of",
  "O efeito deste artefato ainda não está no compêndio — é lançamento recente.":
    "This artifact's effect is not in the compendium yet — recent release.",
  "sem texto": "no text",
  "Este artefato ainda não entrou no compêndio — só nome e status.":
    "This artifact is not in the compendium yet — name and stats only.",
  "Não deu para carregar este artefato.": "Could not load this artifact.",
  "Não deu para carregar o catálogo de artefatos.": "Could not load the artifact catalog.",

  // classes, elementos e signos
  "Guerreiro": "Warrior", "Cavaleiro": "Knight", "Mago": "Mage",
  "Arqueiro": "Ranger", "Manauser": "Soul Weaver", "Assassino": "Thief",
  "Atirador": "Ranger", "Tecelão de Almas": "Soul Weaver", "Ladrão": "Thief",
  "Novo": "New", "Anunciado": "Announced", "Não anunciado": "Unannounced",
  "Fogo": "Fire", "Gelo": "Ice", "Terra": "Earth", "Luz": "Light", "Trevas": "Dark", "Éter": "Aether",
  "Elemento": "Element", "Signo": "Zodiac",
  "Áries": "Aries", "Touro": "Taurus", "Gêmeos": "Gemini", "Câncer": "Cancer",
  "Leão": "Leo", "Virgem": "Virgo", "Libra": "Libra", "Escorpião": "Scorpio",
  "Sagitário": "Sagittarius", "Capricórnio": "Capricorn", "Aquário": "Aquarius", "Peixes": "Pisces",

  // busca e navegação
  "Buscar personagem": "Search hero", "Buscar...": "Search...",
  "carregando…": "loading…",
  "Voltar": "Back", "← Voltar": "← Back",
  "Voltar à lista (Esc)": "Back to list (Esc)",
  "Tentar de novo": "Try again",
  "Fechar": "Close",
  "Mostrar menos": "Show less",
  "« Primeira": "« First",
  "‹ Anterior": "‹ Previous",
  "Próxima ›": "Next ›",
  "Última »": "Last »",

  // RTA / Jogador
  "Protegido": "Protected", "Herói protegido": "Protected hero",
  "Herói protegido no draft (não pode ser banido)": "Protected hero in draft (cannot be banned)",
  "Hoje": "Today", "Ontem": "Yesterday",
  "Duração média": "Avg duration", "Sequência": "Streak",
  "sem partidas": "no matches", "no período escolhido": "in chosen period",
  "Nenhum herói com esse mínimo de partidas.": "No heroes with this minimum number of matches.",
  "Nenhum adversário com esse mínimo de partidas.": "No opponents with this minimum number of matches.",
  "Sem partidas no período.": "No matches in this period.",
  "Ninguém apareceu duas vezes no período.": "No one appeared twice in this period.",
  "Sem dados de prontidão nesta partida.": "No readiness data for this match.",
  "Nenhuma partida com esses filtros.": "No matches match these filters.",
  "ajuste os filtros para ver partidas": "adjust filters to view matches",
  "Nenhum jogador definido.": "No player selected.",
  "Não consegui falar com o servidor.": "Could not connect to the server.",
  "O registro oficial do jogo não respondeu.": "Official game log did not respond.",
  "Temporada inteira": "Full season", "Temporada atual": "Current season",
  "Todas as temporadas": "All seasons",
  "Nenhum preban registrado.": "No prebans recorded.",
  "Ninguém prebanou contra ele.": "No one prebanned against them.",
  "Nenhum banimento registrado.": "No bans recorded.",
  "Nenhum banimento sofrido.": "No bans suffered.",
  "Prontidão de combate inicial": "Initial Combat Readiness",
  "adversário": "opponent",
  "Vitória": "Victory", "Derrota": "Defeat",
  "Mínimo de partidas nos confrontos": "Minimum matches in matchups",
  "Sem parceiro com esse mínimo.": "No partners with this minimum.",
  "Sem adversário com esse mínimo.": "No opponents with this minimum.",
  "🤝 Melhores parceiros": "🤝 Best partners",
  "💔 Piores parceiros": "💔 Worst partners",
  "✅ Bom contra": "✅ Good against",
  "❌ Ruim contra": "❌ Bad against",
  "Posição no draft (1º pick)": "Draft position (1st pick)",
  "Posição no draft (2º pick)": "Draft position (2nd pick)",
  "Sem partidas desse lado.": "No matches on this side.",
  "primeiro herói escolhido no draft": "first hero chosen in draft",
  "Reviveu na partida": "Revived in match",
  "Escolheu primeiro": "First pick",

  // Explorador
  "Posição no draft": "Draft position",
  "Em que ordem o time escolhe este herói, e como ele se sai em cada uma.":
    "The order in which the team picks this hero, and how they perform in each.",
  "Aliados mais frequentes": "Most frequent allies",
  "Com quem ele costuma dividir o draft, e como a dupla se sai.":
    "Who they frequently share the draft with, and how the duo performs.",
  "Jogadores que mais usam": "Top players",
  "Quem mais jogou com este herói no recorte selecionado.":
    "Players who drafted this hero the most in the selected period.",
  "Histórico de partidas": "Match history",
  "Composições de time": "Team compositions",
  "Os três companheiros que mais aparecem juntos com ele.":
    "The three teammates most frequently drafted alongside them.",
  "Taxa de vitória contra cada herói": "Win rate against each hero",
  "O número à esquerda é a diferença para o aproveitamento normal dele: é o que diz se o confronto é bom, não a taxa de vitória sozinha.":
    "The number on the left is the difference from their normal win rate: this shows whether the matchup is favorable, not the raw win rate alone.",
  "Prebans do time dele": "Prebans made by his team",
  "O que o time tira do adversário antes de começar o draft.":
    "What the team bans from the opponent before the draft starts.",
  "Duplas de preban": "Preban pairs",
  "Os dois prebans que mais aparecem juntos.":
    "The two prebans most frequently banned together.",
  "Bans depois do draft": "Post-draft bans",
  "Quem o time dele tira do adversário com o draft já fechado.":
    "Who the team bans from the opponent after the draft concludes.",
  "Uso e aproveitamento de cada artefato equipado nele.":
    "Usage and win rate of each artifact equipped on them.",
  "Conjuntos de equipamento": "Gear sets",
  "Sets mais montados nele.": "Most equipped sets on them.",
  "Regra de guerra": "Battle frenzy rule",
  "Cada partida de RTA sorteia uma regra; esta é a diferença que ela faz para ele.":
    "Each RTA match rolls a battle frenzy rule; this is the performance difference it makes.",
  "Aliados por posição de draft": "Allies by draft position",
  "O que o time escolhe em cada posição quando ele entra no draft.":
    "What the team drafts in each position when they enter the draft.",
  "O que o inimigo escolheu nas derrotas": "Enemy draft in losses",
  "Taxas de vitória e escolha ao longo da temporada": "Win rate and pick rate across the season",
  "A linha cheia é a média móvel de 7 dias — o número cru de um dia balança demais para mostrar tendência.":
    "The solid line is the 7-day moving average — daily raw numbers fluctuate too much to show trends.",
  "Ainda sem partidas suficientes.": "Not enough matches yet.",
  "Ainda há poucos dias com partidas suficientes.": "Still too few days with sufficient matches.",
  "Nenhum herói com esse nome tem amostra suficiente neste recorte.":
    "No hero with this name has enough sample size in this selection.",
  "O acervo ainda não tem partidas neste recorte.":
    "The archive does not have matches in this selection yet.",
  "acervo indisponível": "archive unavailable",
  "herói indisponível neste recorte": "hero unavailable in this selection",
  "Mais enfrentados": "Most faced",
  "Maior taxa de vitória": "Highest win rate",
  "Menor taxa de vitória": "Lowest win rate",
  "Mais presentes nas derrotas": "Most present in losses",
  "Mínimo de partidas para a linha aparecer": "Minimum matches for line to appear",
  "fatia de uso": "usage share",
  "Geral": "Overall",
  "1º pick": "1st pick",
  "2º pick": "2nd pick",

  // Notas
  "Carregando a nota…": "Loading note…",
  "Carregar mais notas": "Load more notes",
  "Nenhuma nota com esse filtro.": "No notes match this filter.",
  "Nada por aqui ainda.": "Nothing here yet.",
  "ver no fórum ↗": "view on forum ↗",
  "As notas não estão disponíveis agora.": "Patch notes are unavailable right now.",
  "Essa publicação não faz parte das notas do Epic Seven.": "This post is not part of the Epic Seven patch notes.",
  "Não encontrei essa nota.": "Could not find this note.",

  // Bot e Twitch
  "O bot está rodando.": "The bot is running.",
  "O bot não está rodando no momento.": "The bot is not running right now.",
  "assistindo": "watching",
  "ao vivo agora": "live now",
  "Assistir": "Watch",
  "Ver canal": "View channel",

  // Tier Maker
  "Tier Maker": "Tier Maker",
  "Crie e exporte suas listas de tiers": "Create and export your tier lists",
  "Crie, personalize e exporte tier lists": "Create, customize and export tier lists",
  "Modo Tiers em Linha": "Row Tier Chart Mode",
  "Modo Gráfico XY (Alinhamento)": "Alignment Chart (XY) Mode",
  "Linhas": "Rows",
  "Gráfico XY": "XY Chart",
  "Modelos": "Templates",
  "Modelos ▾": "Templates ▾",
  "Salvar": "Save",
  "Minhas Listas": "My Lists",
  "Exportar PNG": "Export PNG",
  "JSON ▾": "JSON ▾",
  "Limpar": "Clear",
  "Adicionar Novo Tier": "Add New Tier",
  "Configurações da Tier List": "Tier List Settings",
  "Buscar personagem...": "Search hero...",
  "Ocultar ranqueados": "Hide ranked",
  "heróis": "heroes",
  "herói": "hero",
  "Arraste ou clique": "Drag or click",
  "Editar Linha de Tier": "Edit Tier Row",
  "Rótulo do Tier:": "Tier Label:",
  "Cor de Fundo do Rótulo:": "Label Background Color:",
  "Salvar Alterações": "Save Changes",
  "▲ Subir Linha": "▲ Move Up",
  "▼ Descer Linha": "▼ Move Down",
  "+ Novo Acima": "+ New Above",
  "+ Novo Abaixo": "+ New Below",
  "Limpar Heróis": "Clear Heroes",
  "Excluir Tier": "Delete Tier",
  "Opções do Herói": "Hero Options",
  "Anotação / Comentário (aparece como distintivo no card):": "Note / Comment (shows as badge on card):",
  "Mover para outro Tier:": "Move to another Tier:",
  "Remover da Lista": "Remove from List",
  "Remover do Tier": "Remove from Tier",
  "Configurações Visuais": "Visual Settings",
  "Tamanho dos Ícones:": "Icon Size:",
  "Pequeno (48px)": "Small (48px)",
  "Médio (60px)": "Medium (60px)",
  "Grande (76px)": "Large (76px)",
  "Largura do Rótulo das Linhas:": "Tier Label Width:",
  "Compacta (85px)": "Compact (85px)",
  "Normal (110px)": "Normal (110px)",
  "Larga (140px)": "Wide (140px)",
  "Exibir nome do herói abaixo do avatar nos cards": "Show hero name below avatar on cards",
  "Exibir indicador de elemento e raridade nos cards": "Show element & rarity badge on cards",
  "Minhas Tier Lists Salvas": "My Saved Tier Lists",
  "Salvar Nova": "Save New",
  "Salvar Lista": "Save List",
  "Carregar": "Load",
  "Excluir": "Delete",
  "Nenhuma lista salva ainda.": "No saved lists yet.",
  "Lista salva com sucesso!": "List saved successfully!",
  "Não foi possível salvar a lista: o armazenamento do navegador está cheio ou bloqueado.":
    "Could not save the list: browser storage is full or blocked.",
  "Não foi possível excluir a lista: o armazenamento do navegador está bloqueado.":
    "Could not delete the list: browser storage is blocked.",
  "Lista carregada!": "List loaded!",
  "Não foi possível abrir esta ferramenta.": "Could not open this tool.",
  "Tentar novamente": "Try again",
  "Carregando ferramenta…": "Loading tool…",
  "Lista excluída.": "List deleted.",
  "Deseja realmente limpar todos os heróis da lista?": "Do you really want to clear all heroes from the list?",
  "Trocar de modelo tira das linhas os heróis que você já colocou. Continuar?": "Switching templates removes the heroes you have already placed. Continue?",
  "Imagem exportada com sucesso!": "Image exported successfully!",
  "Exportar arquivo JSON": "Export JSON file",
  "Importar arquivo JSON": "Import JSON file",
  "Arquivo JSON inválido.": "Invalid JSON file.",
  "JSON importado com sucesso!": "JSON imported successfully!",
  "Adicionar ao Tier:": "Add to Tier:",
  "Tecelão": "Soul Weaver",
  "Cor personalizada": "Custom color",
  "Arraste para reordenar a linha": "Drag to reorder the row",
  "Clique para editar ou arraste para reordenar a linha": "Click to edit or drag to reorder the row",
  "Mostrar catálogo lateral de heróis": "Show hero side catalog",
  "Ocultar catálogo lateral (Tela cheia)": "Hide side catalog (Full screen)",
  "Nota:": "Note:",
  "Carregando…": "Loading…",
  "O fórum oficial não respondeu.": "The official forum did not respond.",
  "Ainda há poucos dias com partidas suficientes para gerar tendência.": "Still too few days with enough matches to build a trend.",
  "calculando…": "calculating…",
  "+ Adicionar ao Gráfico XY": "+ Add to XY Chart",
  "Tier": "Tier",
};

// UI_EN primeiro; o que só existe no dicionário do HTML ("Partidas",
// "Vitórias", "Carregando…") também vale para o texto montado pelo script
function T(txt) {
  if (idioma !== "en" || !txt) return txt;
  return UI_EN[txt] || ESTATICO_EN[txt] || txt;
}

// Sem lista fixa de herói ou artefato novo: ela envelhecia junto com o código
// (ficou presa em Lisette/Politis enquanto a Haru saía sem selo). Quem decide
// é o servidor, pela data de lançamento, e o selo entra e sai sozinho.
const ehNovoHeroi = h => Boolean(h && h.novo);
const ehHeroiAnunciado = h => Boolean(h && h.anunciado);
const ehHeroiNaoAnunciado = h => Boolean(h && h.nao_anunciado);
const ehNovoArt = a => Boolean(a && a.novo);
const ehArtAnunciado = a => Boolean(a && a.anunciado);

/* Texto que está escrito direto no HTML. A troca é por nó de texto inteiro,
   comparado com este dicionário — nada de marcar cada tag com um atributo, e
   o mesmo rótulo traduz igual em qualquer lugar onde apareça. */
const ESTATICO_EN = {
  // navegação e topo
  "Início": "Home", "Personagens": "Heroes", "Builds": "Builds", "RTA": "RTA", "Explorador": "Explorer",
  "Novo": "New",
  "Notas": "Patch Notes", "Discord": "Discord",
  "Entrar": "Sign in", "Epic Seven": "Epic Seven", "Builds e RTA": "Builds & RTA",
  "EpicSevenBuilds — builds e RTA": "EpicSevenBuilds — builds & RTA",
  "Ir para a tela inicial": "Go to home screen",
  "Abrir menu": "Open menu",
  "Seções do painel": "Dashboard sections",
  "Estado do bot no Discord": "Bot status on Discord",
  "Limpar busca": "Clear search",
  "Voltar": "Back",
  "← Todos os heróis": "← All heroes",
  "← Todos os artefatos": "← All artifacts",
  "✕ limpar": "✕ clear",
  "✕ limpar filtro": "✕ clear filter",

  // tela inicial
  "Atalhos": "Shortcuts", "Links rápidos": "Quick links",
  "Links externos abrem em nova aba.": "External links open in a new tab.",
  "Abre o catálogo com o cursor na busca": "Opens the catalog with the cursor in the search box",
  "Descobre uma build sem procurar": "Find a build without searching",
  "Personagem aleatório": "Random hero",
  "Partidas, picks e bans na aba RTA": "Matches, picks and bans in the RTA tab",
  "Patch, manutenção e avisos da Stove": "Patches, maintenance and Stove notices",
  "Habilidades, stats e builds cruas": "Skills, stats and raw builds",
  "Histórico de partidas": "Match history", "Histórico de RTA": "RTA history",
  "Notas de atualização": "Patch notes", "Notas de Atualizações": "Patch Notes",
  "Calculadora de dano": "Damage calculator",
  "Fribbels Hero Library": "Fribbels Hero Library",
  "Epic7 GG oficial": "Official Epic7 GG",
  "Taxas de pick e ban da Smilegate": "Smilegate pick and ban rates",
  "Fórum oficial (Stove)": "Official forum (Stove)",
  "Fonte das notas em inglês": "Source of the notes, in English",
  "Campeonato": "Tournament",
  "Assistir": "Watch",
  "ao vivo agora": "live now", "comunidade": "community",
  "A nota da semana sai na": "The weekly note comes out on",
  "quarta-feira": "Wednesday",

  // catálogo de builds
  "Todos": "All", "Fogo": "Fire", "Gelo": "Ice", "Terra": "Earth",
  "Luz": "Light", "Trevas": "Dark", "carregando…": "loading…",
  "Carregando…": "Loading…", "verificando…": "checking…",
  "curadoria do admin": "admin curation",

  // ficha do personagem
  "Status e imprint": "Stats / Imprint", "Status": "Stats",
  "Imprint": "Imprint",
  "Habilidades": "Hero Skills", "Equipamento exclusivo": "Exclusive Equipment",
  "Despertar": "Awakening",

  // artefatos
  "Raridade": "Rarity", "Todas": "All", "Classe": "Class",
  "Todas as classes": "All classes",
  "Arqueiro": "Ranger", "Manauser": "Soul Weaver", "Assassino": "Thief",
  "Sem classe (qualquer herói)": "No class (any hero)",
  "Ordenar por": "Sort by", "Nome (A–Z)": "Name (A–Z)", "Buscar artefato": "Search artifact",
  "Catálogo de artefatos": "Artifact catalog",

  // explorador
  "Liga": "Rank", "Todas as ligas": "All ranks", "Temporada": "Season",
  "Período": "Period", "Toda a temporada": "Full season",
  "Últimos 14 dias": "Last 14 days", "Últimos 7 dias": "Last 7 days",
  "Mais escolhido": "Most drafted", "Maior taxa de vitória": "Highest win rate",
  "Maior taxa de escolha": "Highest pick rate", "Buscar herói": "Search hero",
  "Mínimo de partidas": "Minimum matches", "Frequência": "Frequency",
  "Prebans que ele faz": "Prebans he makes", "Prebans contra ele": "Prebans against him",
  "Banimentos que ele faz": "Bans he makes", "Banimentos que ele sofre": "Bans against him",
  "antes do draft": "before the draft", "depois do draft": "after the draft",
  "o que tiram dele": "what they take from him",
  "% vs. média": "% vs. average", "Win rate": "Win rate",
  "Win rate contra cada herói": "Win rate against each hero",
  "Win rate por horário": "Win rate by time of day",
  "Partidas": "Matches", "Vitórias": "Wins", "Derrotas": "Losses",
  "Pool de heróis": "Hero pool", "Adversários recorrentes": "Recurring opponents",
  "Adversários por rank": "Opponents by rank",
  "Adversários por servidor": "Opponents by server",
  "Rank do adversário": "Opponent rank", "Todos os ranks": "All ranks",
  "Temporada atual": "Current season", "Temporada atual.": "Current season.",
  "1º pick": "1st pick", "2º pick": "2nd pick",
  "horário de São Paulo (UTC-3)": "São Paulo time (UTC-3)",
  "registro oficial do jogo ·": "official game record ·",
  "Estatísticas de draft por herói": "Draft statistics by hero",

  // notas
  "Tipo de publicação": "Post type", "Tudo": "All", "Atualização": "Update",
  "Manutenção": "Maintenance", "Aviso": "Notice", "Evento": "Event",
  "Nota do GM": "GM note", "do fórum oficial ·": "from the official forum ·",
  "Ajuste de Balanceamento": "Balance Adjustment", "Nota do Dev": "Developer Note",
  "e das": "and from", "notas do dev": "developer notes",
  "Buscar": "Search",

  // explorer & RTA titles, empty states and labels
  "Geral": "Overall",
  "Mais enfrentados": "Most faced",
  "Maior taxa de vitória": "Highest win rate",
  "Menor taxa de vitória": "Lowest win rate",
  "Mais presentes nas derrotas": "Most present in losses",
  "Mínimo de partidas para a linha aparecer": "Minimum matches for row to appear",
  "Mínimo de partidas nos confrontos": "Minimum matches in matchups",
  "fatia de uso": "usage share",
  "primeiro herói escolhido no draft": "first hero picked in draft",
  "Reviveu na partida": "Revived in match",
  "Escolheu primeiro": "Picked first",
  "Ainda sem partidas suficientes.": "Not enough matches yet.",
  "Ainda há poucos dias com partidas suficientes.": "Too few days with enough matches yet.",
  "Nenhum herói com esse nome tem amostra suficiente neste recorte.": "No hero with that name has enough sample in this filter.",
  "O acervo ainda não tem partidas neste recorte.": "The archive has no matches in this filter yet.",
  "acervo indisponível": "archive unavailable",
  "herói indisponível neste recorte": "hero unavailable in this filter",
  "Nenhum herói com esse mínimo de partidas.": "No hero with that minimum matches.",
  "Nenhum adversário com esse mínimo de partidas.": "No opponent with that minimum matches.",
  "Sem partidas no período.": "No matches in period.",
  "Ninguém apareceu duas vezes no período.": "No one appeared twice in the period.",
  "Sem dados de prontidão nesta partida.": "No combat readiness data for this match.",
  "Nenhuma partida com esses filtros.": "No matches with these filters.",
  "Nenhuma nota com esse filtro.": "No notes with this filter.",
  "Nada por aqui ainda.": "Nothing here yet.",
  "Nenhum preban registrado.": "No prebans recorded.",
  "Ninguém prebanou contra ele.": "Nobody prebanned against them.",
  "Nenhum banimento registrado.": "No bans recorded.",
  "Nenhum banimento sofrido.": "No bans suffered.",
  "🤝 Melhores parceiros": "🤝 Best partners",
  "💔 Piores parceiros": "💔 Worst partners",
  "✅ Bom contra": "✅ Good against",
  "❌ Ruim contra": "❌ Bad against",
  "Sem parceiro com esse mínimo.": "No partner with that minimum.",
  "Sem adversário com esse mínimo.": "No opponent with that minimum.",
  "Nenhum jogador definido.": "No player defined.",
  "Não consegui falar com o servidor.": "Could not connect to the server.",
  "O registro oficial do jogo não respondeu.": "The official game record did not respond.",
  "ajuste os filtros para ver partidas": "adjust filters to view matches",
  "Carregar mais notas": "Load more notes",
  "Tentar de novo": "Try again",
  "Voltar à lista (Esc)": "Back to list (Esc)",
  "Não deu para carregar o catálogo de artefatos.": "Could not load artifact catalog.",
  "Não deu para carregar este artefato.": "Could not load this artifact.",
  "Nenhum artefato com esses filtros.": "No artifacts with these filters.",
  "O efeito deste artefato ainda não está no compêndio — é lançamento recente.": "This artifact's effect is not in the compendium yet — newly released.",
  "Total dos seis nós": "Total of all six nodes",
  "Aprimoramento": "Skill Enhance",
  "Com aprimoramento": "Enhanced",
  "Sem": "Base",
  "Aprimoramentos": "Skill Enhancements",
  "Multiplicadores": "Multipliers",
  "Queima de alma": "Soulburn",
  "Passiva": "Passive",
  "Efeito": "Effect",
  "Efeito no rank base": "Base rank effect",
  "Efeito no rank máximo": "Max rank effect",
  "Posição no draft": "Draft position",
  "Em que ordem o time escolhe este herói, e como ele se sai em cada uma.": "In what order the team picks this hero, and how they perform in each.",
  "Aliados mais frequentes": "Most frequent allies",
  "Com quem ele costuma dividir o draft, e como a dupla se sai.": "Who they usually share the draft with, and how the pair performs.",
  "Jogadores que mais usam": "Top players",
  "Quem mais jogou com este herói no recorte selecionado.": "Who played this hero most in the selected filter.",
  "Composições de time": "Team compositions",
  "Os três companheiros que mais aparecem juntos com ele.": "The three teammates that appear together with them most.",
  "O número à esquerda é a diferença para o aproveitamento normal dele: é o que diz se o confronto é bom, não a taxa de vitória sozinha.": "The number on the left is the difference from normal win rate: this indicates matchup quality, not win rate alone.",
  "Prebans do time dele": "Team prebans",
  "O que o time tira do adversário antes de começar o draft.": "What the team bans from the opponent before the draft starts.",
  "Duplas de preban": "Preban pairs",
  "Os dois prebans que mais aparecem juntos.": "The two prebans that appear together most.",
  "Bans depois do draft": "Post-draft bans",
  "Quem o time dele tira do adversário com o draft já fechado.": "Who the team bans from the opponent after the draft is locked.",
  "Artefatos": "Artifacts",
  "Uso e aproveitamento de cada artefato equipado nele.": "Usage and performance of each artifact equipped on them.",
  "Conjuntos de equipamento": "Gear sets",
  "Sets mais montados nele.": "Most equipped sets on them.",
  "Regra de guerra": "Battle frenzy rule",
  "Cada partida de RTA sorteia uma regra; esta é a diferença que ela faz para ele.": "Each RTA match rolls a rule; this is the difference it makes for them.",
  "Aliados por posição de draft": "Allies by draft position",
  "O que o time escolhe em cada posição quando ele entra no draft.": "What the team picks in each slot when they enter the draft.",
  "O que o inimigo escolheu nas derrotas": "What the enemy drafted in losses",
  "Taxas de vitória e escolha ao longo da temporada": "Win rate and pick rate over the season",
  "A linha cheia é a média móvel de 7 dias — o número cru de um dia balança demais para mostrar tendência.": "The solid line is the 7-day moving average — single-day raw numbers fluctuate too much to show a trend.",
  "Winrate": "Win rate",
  "Jogadores": "Players",
  "Drafts": "Drafts",
  "Fechar": "Close",
  "Mostrar menos": "Show less",
  "Hoje": "Today",
  "Ontem": "Yesterday",
  "sem partidas": "no matches",
  "no período escolhido": "in selected period",
  "Duração média": "Average duration",
  "Sequência": "Streak",
  "valores no aprimoramento máximo": "values at max enhancement",
  "valores sem aprimoramento": "values without enhancement",
  "Habilidade": "Skill",
  "Ganha": "Acquires",
  "alma": "soul",
  "almas": "souls",
  "turno": "turn",
  "turnos": "turns",
  "Signo": "Zodiac",
  "Elemento": "Element",
  "fonte indisponível": "source unavailable",
  "sem dados de build": "no build data",
  "curadoria manual": "manual curation",
  "Prontidão de combate inicial": "Initial Combat Readiness",
  "Todas as temporadas": "All seasons",
  "Buscar personagem": "Search hero",
  "Data inicial": "Start date",
  "Data final": "End date",
  "Idioma / Language": "Language / Idioma",

  // Tier Maker
  "Tier Maker": "Tier Maker",
  "Criador de Tier List": "Tier List Maker",
  "Crie, personalize e exporte tier lists": "Create, customize and export tier lists",
  "Modo Tiers em Linha": "Row Tier Chart Mode",
  "Modo Gráfico XY (Alinhamento)": "Alignment Chart (XY) Mode",
  "Linhas": "Rows",
  "Gráfico XY": "XY Chart",
  "Modelos": "Templates",
  "Modelos ▾": "Templates ▾",
  "Padrão (S, A, B, C, D)": "Standard (S, A, B, C, D)",
  "PvP / RTA Meta": "PvP / RTA Meta",
  "PvE / Caçadas": "PvE / Hunts",
  "Simples (Top / Bom / Ruim)": "Simple (Top / Good / Bad)",
  "Salvar": "Save",
  "Minhas Listas": "My Lists",
  "Exportar PNG": "Export PNG",
  "JSON ▾": "JSON ▾",
  "Exportar arquivo JSON": "Export JSON file",
  "Importar arquivo JSON": "Import JSON file",
  "Configurações da Tier List": "Tier List Settings",
  "Limpar": "Clear",
  "Adicionar Novo Tier": "Add New Tier",
  "Eixo X (Horizontal):": "X Axis (Horizontal):",
  "Eixo Y (Vertical):": "Y Axis (Vertical):",
  "Lento": "Slow",
  "Rápido": "Fast",
  "Rapido": "Fast",
  "Bom": "Good",
  "Ruim": "Bad",
  "Editar Linha de Tier": "Edit Tier Row",
  "Rótulo do Tier:": "Tier Label:",
  "Cor de Fundo do Rótulo:": "Label Background Color:",
  "▲ Subir Linha": "▲ Move Up",
  "▼ Descer Linha": "▼ Move Down",
  "+ Novo Acima": "+ New Above",
  "+ Novo Abaixo": "+ New Below",
  "Limpar Heróis": "Clear Heroes",
  "Excluir Tier": "Delete Tier",
  "Salvar Alterações": "Save Changes",
  "Opções do Herói": "Hero Options",
  "Anotação / Comentário (aparece como distintivo no card):": "Note / Comment (shows as badge on card):",
  "Mover para outro Tier:": "Move to another Tier:",
  "Remover da Lista": "Remove from List",
  "Configurações Visuais": "Visual Settings",
  "Tamanho dos Ícones:": "Icon Size:",
  "Pequeno (48px)": "Small (48px)",
  "Médio (60px)": "Medium (60px)",
  "Grande (76px)": "Large (76px)",
  "Largura do Rótulo das Linhas:": "Tier Label Width:",
  "Compacta (85px)": "Compact (85px)",
  "Normal (110px)": "Normal (110px)",
  "Larga (140px)": "Wide (140px)",
  "Exibir nome do herói abaixo do avatar nos cards": "Show hero name below avatar on cards",
  "Exibir indicador de elemento e raridade nos cards": "Show element & rarity badge on cards",
  "Minhas Tier Lists Salvas": "My Saved Tier Lists",
  "Salvar Nova": "Save New",
  "Adicionar ao Tier:": "Add to Tier:",
  "Cavaleiro": "Knight",
  "Guerreiro": "Warrior",
  "Mago": "Mage",
  "Atirador": "Ranger",
  "Ladrão": "Thief",
  "Tecelão": "Soul Weaver",

  // Central de Ferramentas / Tools Hub
  "Ferramentas": "Tools",
  "Central de Ferramentas": "Tools Hub",
  "Otimizador de Builds": "Build Optimizer",
  "Filtros de atributos e conjuntos": "Stat filters & sets",
  "GvG — Estratégias e Confrontos": "GvG Meta & Counters",
  "Trios de ataque e ordem das skills": "Offense trios & skill priority",
  "Loja do Garo": "Garo's Secret Shop",
  "Temporariamente indisponível": "Temporarily unavailable",

  // Otimizador de Builds
  "Otimizador de Equipamentos": "Gear Optimizer",
  "Personagem Alvo (Digite para Buscar ou Escolha da Lista)": "Target Hero (Type to Search or Pick from List)",
  "Clique para escolher um personagem da lista": "Click to choose a hero from the list",
  "Limpar personagem selecionado": "Clear selected hero",
  "Selecione um personagem": "Select a hero",
  "Meus Equipamentos (JSON / TXT)": "My Gear (JSON / TXT)",
  "Clique aqui para abrir seu arquivo ou arraste para cá": "Click here to open your file or drag it here",
  "Arraste seu .json ou .txt aqui": "Drag your .json or .txt here",
  "ou clique em qualquer parte desta caixa para abrir": "or click anywhere in this box to open",
  "Nenhum equipamento importado ainda": "No gear imported yet",
  "100% privado no seu navegador": "100% private in your browser",
  "Seus equipamentos ficam salvos exclusivamente no seu navegador": "Your gear is saved exclusively in your browser",
  "🗑️ Limpar": "🗑️ Clear",
  "Remover seus itens deste navegador": "Remove your items from this browser",
  "Filtros de Atributo": "Stat Filters",
  "A build passa ou não passa — deixe em branco o que não importa.": "Build passes or fails — leave blank what doesn't matter.",
  "Filtros de Métrica Combinada": "Combined Metric Filters",
  "Pedir “no mínimo 3.000 de Dano por Velocidade” direto, sem traduzir isso à mão para Ataque e Crítico.": "Request “at least 3,000 Damage / Speed” directly, without converting by hand to Attack and Crit.",
  "Ordenar Resultados Por": "Sort Results By",
  "Comparar builds por “Ataque” engana quando uma tem mais crítico e a outra mais velocidade. As métricas combinadas resolvem isso.": "Comparing builds by “Attack” is misleading when one has more crit and the other more speed. Combined metrics solve this.",
  "Conjuntos Exigidos": "Required Sets",
  "Primeiro conjunto exigido": "First required set",
  "Segundo conjunto exigido": "Second required set",
  "Terceiro conjunto exigido": "Third required set",
  "Atributo Principal dos Acessórios": "Accessories Main Stat",
  "Colar": "Necklace",
  "Anel": "Ring",
  "Botas": "Boots",
  "É o filtro que mais corta candidatos.": "This filter eliminates the most candidates.",
  "Só peças no nível máximo (nv. 85+ e +15)": "Max level gear only (lv. 85+ and +15)",
  "Incluir peças travadas no jogo": "Include locked gear",
  "Importe seus equipamentos para ver o tamanho da busca.": "Import your gear to see the search size.",
  "⚡ Calcular Melhores Builds": "⚡ Calculate Best Builds",
  "Combinações Encontradas": "Combinations Found",
  "Importe seus equipamentos para começar": "Import your gear to get started",

  // GvG Meta & Counters
  "Guerra de Guildas — Estratégias e Confrontos": "Guild War — GvG Meta & Counters",
  "Defesa Inimiga que Você Vai Enfrentar:": "Enemy Defense You Will Face:",
  "Clique para escolher o Herói 1": "Click to choose Hero 1",
  "Clique para escolher o Herói 2": "Click to choose Hero 2",
  "Clique para escolher o Herói 3": "Click to choose Hero 3",
  "Defesas Meta Populares:": "Popular Meta Defenses:",
  "⚔️ Melhores Trios de Ataque e Ordem das Habilidades:": "⚔️ Best Offense Trios & Skill Order:",
  "Selecione uma Defesa": "Select a Defense",
  "Escolha os 3 heróis da torre acima para carregar as estatísticas e as estratégias de contra-ataque.": "Choose the 3 heroes in the tower above to load statistics and counter-attack strategies.",
  "Escolha o Herói da Torre": "Choose Tower Hero",

  // Garo Analytics
  "Loja do Garo — Secret Shop Analytics": "Garo's Shop — Secret Shop Analytics",
  "Estatísticas e análise de rolagens da Loja Secreta. Acompanhe seus gastos de Skystones, tiros obtidos e a economia real contra a compra direta no jogo.": "Secret Shop refresh stats and analysis. Track your Skystone spend, summons obtained and actual savings compared to direct in-game purchase.",
  "Filtro de período": "Period filter",
  "Últimos 7 Dias": "Last 7 Days",
  "Último 1 Mês": "Last 30 Days",
  "Histórico Total": "All Time",
  "Registrar Rolagem Manual": "Log Manual Refresh",
  "Skystones Gastas": "Skystones Spent",
  "Marcadores (Tiros)": "Bookmarks (Summons)",
  "Medalhas Místicas": "Mystic Medals",
  "Ouro Investido": "Gold Invested",
  "Média p/ Tiro Normal:": "Average per Normal Summon:",
  "Média p/ Tiro Místico:": "Average per Mystic Summon:",
  "Consumo Diário de Skystones": "Daily Skystone Spend",
  "Histórico Detalhado de Sessões": "Detailed Session History",
  "Data": "Date",
  "Skystones": "Skystones",
  "Marcadores": "Bookmarks",
  "Místicos": "Mystics",
  "Ouro": "Gold",
  "Observações": "Notes",
  "Carregando sessões...": "Loading sessions...",
  "Registrar Sessão na Loja do Garo": "Log Garo Shop Session",
  "💎 Skystones Gastas:": "💎 Skystones Spent:",
  "📜 Pacotes de Marcadores da Aliança (5x cada):": "📜 Covenant Bookmark Packs (5x each):",
  "🔮 Pacotes de Medalhas Místicas (50x cada):": "🔮 Mystic Medal Packs (50x each):",
  "💾 Salvar Estatísticas": "💾 Save Stats",

  // Textos adicionais da interface e tela inicial
  "Explore builds, estatísticas e estratégias criadas pelos jogadores da comunidade.": "Explore builds, statistics and strategies created by community players.",
  "Inscreva-se nas qualificatórias e garanta sua vaga no campeonato principal.": "Register for the qualifiers and secure your spot in the main tournament.",
  "Inscrições abertas": "Registrations open",
  "Chaves ao vivo": "Live brackets",
  "Hall da fama": "Hall of Fame",
  "Ver e se inscrever": "View and register",
  "Discord da comunidade": "Community Discord",
  "Onde o campeonato é organizado": "Where the tournament is organized",
  "YouTube do Samuh": "Samuh's YouTube",
  "Melhores momentos das edições passadas": "Highlights from past tournament editions",
  "Os dados de build vêm da API oficial do jogo e são recalculados a cada atualização do cache.": "Build data comes from the official game API and is recalculated on every cache update.",
  "quem ele reencontra": "frequent opponents",
  "clique numa partida para ver equipamento, dano e CR": "click on a match to view gear, damage and CR",
  "Ocultar / Mostrar catálogo lateral (Tela cheia)": "Toggle side catalog (Fullscreen)",
  "Salvar lista no navegador": "Save list in browser",
  "Limpar todos os heróis colocados": "Clear all placed heroes",
  "Mover este tier para cima": "Move this tier up",
  "Mover este tier para baixo": "Move this tier down",
  "0 heróis": "0 heroes",
  "Isto é uma média, não uma build pronta.": "This is an average, not a finished build.",
  "Cada número acima é o valor médio das builds de jogadores reais deste personagem — serve como referência do que a maioria monta, não como cópia exata.": "Each number above is the average stat of real player builds for this hero — it serves as a reference for what most people run, not an exact copy.",
  "Clique num conjunto ou artefato à direita pra ver a média só de quem usa aquele item — dá pra combinar os dois.": "Click on a set or artifact on the right to see the average stats of only those using that item — you can combine both.",
  "herói puro, sem equipamento — os interruptores refazem a conta": "base hero without gear — toggles recalculate stats",
  "o efeito é sorteado: cada cópia sai com um dos três": "effect is randomized: each copy rolls one of the three",
  "O que está contando": "What's counted",
  // o <title> da página e rótulos de acessibilidade/dica que só existem como
  // atributo no HTML (o atributo() de aplicarIdiomaNoHtml consulta esta tabela)
  "EpicSevenBuilds — builds, estatísticas e RTA": "EpicSevenBuilds — builds, stats and RTA",
  "Explore o painel": "Explore the site",
  "Seções do personagem": "Hero sections",
  "Configuração da busca": "Search settings",
  "Período mostrado": "Period shown",
  "Tipos mostrados": "Types shown",
  "Modelos de Tier List": "Tier List templates",
  "Exportar como Imagem (PNG)": "Export as image (PNG)",
  "Gerenciar listas salvas": "Manage saved lists",
};

const PLACEHOLDER_EN = {
  "Buscar personagem...": "Search hero...",
  "Digite o nome do personagem...": "Type the hero's name...",
  "Nome do artefato ou do herói...": "Artifact or hero name...",
  "Procurar herói ou adversário…": "Search hero or opponent…",
  "Procurar herói…": "Search hero…",
  "Título ou trecho…": "Title or excerpt…",
  "Nome da Tier List...": "Tier List Name...",
  "Nome para salvar a lista atual...": "Name to save the current list...",
  "Ex: Build Speed 300+, Counter de Lua, etc.": "E.g. Speed 300+ build, Lua counter, etc.",
  "Buscar um personagem…": "Search for a hero…",
};

/* Original em português de cada pedaço traduzível, guardado na primeira
   passada. Sem isto a tradução seria de mão única: trocar para inglês
   sobrescreveria o texto e voltar para português exigiria recarregar a página,
   que é justamente o que se quer evitar. */
const _ptOriginal = new Map();
const _ptAtributos = new WeakMap();
// Nós de texto ficam à parte, com referência fraca: no Map, cada lista
// redesenhada deixava os nós velhos (e a subárvore descartada inteira) presos
// para sempre — ~900 nós a mais por troca de idioma depois de abrir heróis.
const _ptOriginalNos = new WeakMap();

function _pt(chave, atual) {
  const mapa = typeof chave === "string" ? _ptOriginal : _ptOriginalNos;
  if (!mapa.has(chave)) mapa.set(chave, atual);
  return mapa.get(chave);
}

function aplicarIdiomaNoHtml() {
  const en = idioma === "en";
  document.documentElement.lang = en ? "en" : "pt-BR";

  const titulo = _pt("<title>", document.title);
  if (titulo) document.title = en ? (ESTATICO_EN[titulo] || titulo) : titulo;

  // `data-en` traz o inglês pronto no próprio HTML; o português é o que estava
  // escrito na marcação, guardado na primeira passada. Vem antes das outras
  // passadas: quem entra já com inglês salvo teria o texto do elemento traduzido
  // pelas tabelas antes de este laço lê-lo, e o "original em português" guardado
  // sairia em inglês (trocar para PT depois deixava ~300 textos em inglês)
  for (const el of document.querySelectorAll("[data-en]")) {
    // O corpo de uma nota é HTML que veio da Stove, não marcação nossa: um
    // `data-en` ali dentro, com `data-en-alvo="html"`, era escrito como HTML
    // vivo na troca de idioma. A nota tem a própria troca (public-notas.js).
    if (el.closest(".nota-conteudo")) continue;
    const onde = el.dataset.enAlvo || "texto";
    // "aria-label" precisa de ramo próprio: caindo no textContent, a troca de
    // idioma apagava o conteúdo do <dialog> de peça do Samuh
    const ler = () => onde === "placeholder" ? el.placeholder
                    : onde === "titulo" ? el.title
                    : onde === "aria-label" ? el.getAttribute("aria-label")
                    : onde === "html" ? el.innerHTML : el.textContent;
    const chave = "data-en:" + (el.id || el.dataset.en);
    const original = _pt(chave, ler());
    const v = en ? el.dataset.en : original;
    if (onde === "placeholder") el.placeholder = v;
    else if (onde === "titulo") el.title = v;
    else if (onde === "aria-label") el.setAttribute("aria-label", v || "");
    else if (onde === "html") el.innerHTML = v;
    else el.textContent = v;
  }

  // nós de texto: compara o conteúdo normalizando espaços contíguos
  const passeio = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nos = [];
  for (let no = passeio.nextNode(); no; no = passeio.nextNode()) nos.push(no);
  for (const no of nos) {
    if (no.parentElement && no.parentElement.closest("[data-en]")) continue;
    const bruto = _ptOriginalNos.has(no) ? _ptOriginalNos.get(no) : no.nodeValue;
    const limpo = bruto.trim();
    if (!limpo) continue;
    const norm = limpo.replace(/\s+/g, " ");
    const alvo = ESTATICO_EN[norm] || ESTATICO_EN[limpo] || UI_EN[norm] || UI_EN[limpo];
    if (!alvo) continue;
    _pt(no, bruto);
    no.nodeValue = bruto.replace(limpo, en ? alvo : limpo);
  }

  // um registro por elemento *e* por atributo (o #busca tem placeholder e
  // aria-label), com o que foi escrito por último: se o valor atual já não é o
  // que esta função escreveu, outro código o atualizou (o title do #status,
  // por exemplo) e ele passa a ser o novo original, em vez de ser sobrescrito
  // pelo texto estático guardado na primeira passada
  const atributo = (seletor, ler, escrever, tabelas) => {
    for (const el of document.querySelectorAll(seletor)) {
      let porSeletor = _ptAtributos.get(el);
      if (!porSeletor) _ptAtributos.set(el, porSeletor = {});
      const reg = porSeletor[seletor];
      const atual = ler(el);
      const bruto = reg && atual === reg.escrito ? reg.valor : atual;
      const t = String(bruto || "").trim();
      let alvo = null;
      for (const tab of tabelas) if (tab[t]) { alvo = tab[t]; break; }
      if (!alvo) { delete porSeletor[seletor]; continue; }
      const escrito = en ? alvo : bruto;
      porSeletor[seletor] = { valor: bruto, escrito };
      escrever(el, escrito);
    }
  };
  atributo("[placeholder]", el => el.placeholder, (el, v) => el.placeholder = v,
           [PLACEHOLDER_EN, UI_EN, ESTATICO_EN]);
  atributo("[aria-label]", el => el.getAttribute("aria-label"),
           (el, v) => el.setAttribute("aria-label", v), [ESTATICO_EN, UI_EN]);
  atributo("[title]", el => el.title, (el, v) => el.title = v, [ESTATICO_EN, UI_EN]);

}

async function trocarIdioma(cod) {
  if (idioma === cod) return;
  idioma = cod;
  window.idioma = cod;
  try { localStorage.setItem("idioma", cod); } catch { }
  aplicarIdiomaNoHtml();
  montarBotaoIdioma();
  await redesenharAbaAtual();
  window.dispatchEvent(new CustomEvent("idiomaTrocado", { detail: { idioma: cod } }));
}

async function redesenharAbaAtual() {
  if (guia.startsWith("pve-")) { window.Pve?.mostrar(guia); return; }
  idiomaDesenhadoPorAba[guia] = idioma;
  // a parte da aba ainda está chegando: ela já desenha no idioma novo
  if (PARTE_DA_GUIA[guia] && !parteCarregada(PARTE_DA_GUIA[guia])) return;
  if (guia === "samuh") {
    await window.Samuh.mostrar();
  } else if (guia === "samuh-equipamentos") {
    await window.SamuhEquipamentos.mostrar();
  } else if (guia === "personagens") {
    // com a ficha na tela o catálogo está escondido: `mostrarCatalogo` desenha
    // no idioma certo quando a pessoa voltar
    if (!atual && !fichaEmAbertura) desenharLista();
    if (atual) await abrirHeroi(atual, true, true);
  } else if (guia === "artefatos") {
    if (artAtual) {
      // com um artefato aberto a grade está escondida: `artMostrarGrade`
      // desenha (ou busca) no idioma certo quando a pessoa voltar
      await artAbrir(artAtual, true);
    } else if (typeof artIndiceCache !== "undefined" && artIndiceCache[idioma]) {
      artIndice = artIndiceCache[idioma];
      artDesenharLista();
    } else {
      await artCarregarIndice();
    }
  } else if (guia === "explorador") {
    if (expIndice) {
      // temporadas do seletor e linha da fonte são texto montado
      if (typeof expDesenharRotulos === "function") expDesenharRotulos();
      expDesenharLista($("exp-busca").value);
      if (expHeroi) await expAbrir(expHeroi, true);
    }
  } else if (guia === "jogador") {
    if (typeof jogErroMsg !== "undefined" && jogErroMsg) {
      // o recorte pedido deu erro: segue no erro, só que traduzido
      jogErro(jogErroMsg, jogErroTentar);
    } else if (typeof jog !== "undefined" && jog && jog.player_name) {
      desenharJogador();
    } else if (typeof carregarJogador === "function") {
      carregarJogador(false);
    }
  } else if (guia === "notas") {
    if (typeof desenharNotas === "function") desenharNotas();
    if (typeof notaAberta !== "undefined" && notaAberta !== null) await abrirNota(notaAberta, true);
  } else if (guia === "tiermaker") {
    // tmRenderizar já refaz a bandeja
    if (typeof tmRenderizar === "function") tmRenderizar();
  } else if (guia === "otimizador") {
    if (typeof otimRedesenharIdioma === "function") otimRedesenharIdioma();
  } else if (guia === "gvg") {
    if (typeof gvgRedesenharIdioma === "function") gvgRedesenharIdioma();
  } else if (guia === "garo") {
    if (typeof garoRedesenharIdioma === "function") garoRedesenharIdioma();
  } else if (guia === "timeline") {
    if (typeof tlRedesenharIdioma === "function") tlRedesenharIdioma();
  }
}

function montarBotaoIdioma() {
  const cx = $("troca-idioma");
  if (!cx) return;
  cx.textContent = "";
  for (const [cod, rot] of Object.entries(IDIOMAS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = rot;
    b.setAttribute("aria-pressed", String(idioma === cod));
    b.onclick = () => trocarIdioma(cod);
    cx.appendChild(b);
  }
}

/* Normaliza texto para busca: converte para minúsculas, remove acentos
   (diacríticos), converte hífens e pontuações em espaços e colapsa espaços múltiplos. */
function chaveDeBusca(...partes) {
  return partes
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[-_']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Verifica se todos os termos digitados na busca estão presentes nos campos do alvo.
   Aceita nomes em inglês e em português, ordens invertidas das palavras,
   e não depende do idioma configurado no site. */
function correspondeBusca(termoBusca, ...partesAlvo) {
  const buscaNorm = chaveDeBusca(termoBusca || "");
  if (!buscaNorm) return true;
  const palavras = buscaNorm.split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return true;
  const chave = chaveDeBusca(...partesAlvo);
  return palavras.every(p => chave.includes(p));
}

/* Ordem dos achados de uma busca de herói: nome exato (2), nome que começa
   pelo termo (1), o resto (0), valendo o inglês e o português. Sem isto o Enter
   da tela inicial, que abre o primeiro da lista, levava "Ras" para a Nemunas. */
function pesoNaBuscaDeHeroi(termo, h) {
  const q = chaveDeBusca(termo);
  if (!q) return 0;
  const nomes = [chaveDeBusca(h.nome), chaveDeBusca(h.nome_pt)];
  return nomes.includes(q) ? 2 : nomes.some(n => n.startsWith(q)) ? 1 : 0;
}


let herois = [];
let heroisPorNome = new Map();
let atual = null, filtro = "todos";
// classe ("warrior"…) e estrelas (5, 4, 3) somam com o elemento; vazio/0 = todas
let filtroClasse = "", filtroEstrelas = 0;
let guia = "inicio";
/* Abas abertas desde o último pulso de presença (nome -> vezes). Viajam no
   próprio pulso, sem pedido extra, e alimentam o "abas mais acessadas" do
   painel; o que sobrar quando a página some da tela sai num pulso de saída. */
let abasAbertasPendentes = {};
let aberturaContada = false;
function contarAberturaDeAba(g) {
  aberturaContada = true;
  abasAbertasPendentes[g] = (abasAbertasPendentes[g] || 0) + 1;
}
/* Fichas de herói abertas desde o último pulso (aba -> nome em inglês ->
   vezes), para o "personagens mais procurados" do painel. Vale para
   Personagens e para a aba do Samuh (o samuh.js chama a mesma função). */
let heroisAbertosPendentes = {};
function contarAberturaDeHeroi(aba, nome) {
  if (!nome) return;
  const porNome = heroisAbertosPendentes[aba] || (heroisAbertosPendentes[aba] = {});
  porNome[nome] = (porNome[nome] || 0) + 1;
}
let catalogoErro = false;
let catalogoPedido = null;
let heroiPedido = 0;
let fichaEmAbertura = false;   // abrirHeroi está trocando de aba: o catálogo fica sem desenhar

// Compartilha GETs simultâneos e sempre termina em sucesso ou erro visível.
const pedidosJSON = new Map();
function buscarJSON(url) {
  if (pedidosJSON.has(url)) return pedidosJSON.get(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  const pedido = fetch(url, { signal: controller.signal }).then(async r => {
    const dados = await r.json();
    if (!r.ok) throw new Error(dados?.erro || `HTTP ${r.status}`);
    return dados;
  }).finally(() => { clearTimeout(timer); pedidosJSON.delete(url); });
  pedidosJSON.set(url, pedido);
  return pedido;
}

/* Rotas que dependem de serviço de fora (jogador → registro oficial do jogo,
   nota → fórum da Stove) podem responder 202 {"processando": true,
   "tentar_em": N} em vez de segurar o pedido aberto enquanto o trabalho roda
   no servidor: num pico (patch novo) um GET de minutos prende uma thread do
   servidor e o túnel. Aqui o navegador faz a parte dele — espera N segundos e
   repete a MESMA URL até vir o resultado (200), o erro de sempre ou estourar o
   teto, que vira o mesmo erro amigável de quando o servidor não responde.

   Devolve a resposta final com o corpo ainda por ler (cada chamador já sabe
   tratar o seu 404/erro), ou null quando `vivo()` diz que o visitante já foi
   para outro jogador/nota/aba — aí ninguém mais quer o resultado e a tela não
   pode ser sobrescrita. `signal` cancela também a espera, não só o fetch. */
const PROCESSANDO_TETO_MS = 5 * 60 * 1000;
const PROCESSANDO_MIN_S = 1;    // servidor pedindo 0 não vira laço apertado
const PROCESSANDO_MAX_S = 15;   // nem um número absurdo deixa a tela parada
const PROCESSANDO_PADRAO_S = 3; // 202 sem JSON legível (proxy, versão antiga)

function esperarSegundos(segundos, signal) {
  return new Promise((ok, falha) => {
    const abortado = () => new DOMException("Aborted", "AbortError");
    if (signal?.aborted) { falha(abortado()); return; }
    const parar = () => { clearTimeout(timer); falha(abortado()); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", parar); ok(); }, segundos * 1000);
    signal?.addEventListener("abort", parar, { once: true });
  });
}

async function buscarProcessando(url, { signal, vivo = () => true, aoEsperar } = {}) {
  const inicio = Date.now();
  for (let tentativa = 1; ; tentativa++) {
    const r = await fetch(url, signal ? { signal } : undefined);
    if (r.status !== 202) return r;
    if (!vivo()) return null;
    let d = null;
    try { d = await r.json(); } catch { }
    const pedido = Number(d && d.tentar_em);
    const segundos = Math.min(PROCESSANDO_MAX_S,
      Math.max(PROCESSANDO_MIN_S, Number.isFinite(pedido) ? pedido : PROCESSANDO_PADRAO_S));
    const resta = PROCESSANDO_TETO_MS - (Date.now() - inicio);
    if (resta <= 0) {
      const erro = new Error("o servidor seguiu processando além do teto");
      erro.esgotado = true;
      throw erro;
    }
    aoEsperar?.(tentativa);
    // a última espera encolhe para caber no teto: ainda sai um pedido final
    // em vez de desistir com tempo sobrando
    await esperarSegundos(Math.min(segundos, resta / 1000), signal);
    if (!vivo()) return null;
  }
}

function avisoComRetry(box, texto, tentar) {
  box.replaceChildren();
  const aviso = document.createElement("span");
  aviso.textContent = texto + " ";
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "nota-retry";
  botao.textContent = T("Tentar de novo");
  botao.onclick = tentar;
  box.append(aviso, botao);
}

/**
 * Nome do herói para MOSTRAR, no idioma atual. Recebe o nome canônico em
 * inglês (`h.nome`), que continua sendo a chave de tudo — URL, favoritos,
 * rotas da API, `heroisPorNome` — e só a exibição muda.
 *
 * Em pt usa o `nome_pt` do catálogo; herói sem tradução (anunciado, ou que o
 * espelho ainda não trouxe) cai no nome em inglês em vez de sumir. Lê
 * `idioma` na hora da chamada, então basta redesenhar depois de trocar o
 * idioma. Exposto em `window` para os módulos das outras abas.
 */
function nomeHeroi(nome) {
  if (!nome) return "";
  if (idioma === "en") return nome;
  const h = heroisPorNome && heroisPorNome.get(nome);
  return (h && h.nome_pt) || nome;
}

let heroisPorCodigoCache = null;
/** Entrada do catálogo de Personagens pelo código (`c1066`), ou null. */
function heroiPorCodigo(codigo) {
  if (!heroisPorCodigoCache || heroisPorCodigoCache.fonte !== herois) {
    heroisPorCodigoCache = { fonte: herois, mapa: new Map((herois || []).map(h => [h.codigo, h])) };
  }
  return heroisPorCodigoCache.mapa.get(codigo) || null;
}
/** O mesmo, partindo do código (`c1066`) — o Explorador e o RTA falam em código. */
function nomeHeroiPorCodigo(codigo, reserva = "") {
  const h = heroiPorCodigo(codigo);
  return h ? nomeHeroi(h.nome) : (reserva || codigo || "");
}
window.nomeHeroi = nomeHeroi;
window.nomeHeroiPorCodigo = nomeHeroiPorCodigo;

async function carregarCatalogoHerois() {
  if (catalogoPedido) return catalogoPedido;
  catalogoPedido = (async () => {
    try {
      const cat = await buscarJSON("/api/herois");
      if (!Array.isArray(cat) || !cat.length) throw new Error("catálogo indisponível");
      herois = cat;
      heroisPorNome = new Map(cat.map(h => [h.nome, h]));
      window.herois = cat;
      window.heroisPorNome = heroisPorNome;
      catalogoErro = false;
      window.dispatchEvent(new CustomEvent("heroisCarregados", { detail: cat }));
      if (guia === "personagens" && !atual) desenharLista();
      return cat;
    } catch {
      catalogoErro = true;
      if (guia === "personagens" && !atual) desenharLista();
      return [];
    } finally { catalogoPedido = null; }
  })();
  return catalogoPedido;
}

/* --- Notificações Toast --- */
function mostrarToast(mensagem, duracao = 3500) {
  const t = document.getElementById("app-toast");
  if (!t) return;
  t.textContent = mensagem;
  t.classList.add("visivel");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("visivel"), duracao);
}

/* --- Cache em Memória no Cliente (0ms de latência) --- */
const cacheHeroiDetalhe = new Map();
const cacheExploradorHeroi = new Map();
const cacheArtefatoItem = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos

/* --- Gerenciamento de Favoritos ⭐ --- */
let favoritos = new Set();
try {
  const salvos = JSON.parse(localStorage.getItem("e7_favoritos") || "[]");
  favoritos = new Set(salvos);
} catch {}

// `nome` é o inglês: é ele que fica salvo, para o favorito sobreviver à troca de idioma
function alternarFavorito(nome, evento) {
  if (evento) {
    evento.stopPropagation();
    evento.preventDefault();
  }
  if (favoritos.has(nome)) {
    favoritos.delete(nome);
    mostrarToast(`⭐ ${nomeHeroi(nome)} ${idioma === "en" ? "removed from favorites" : "removido dos favoritos"}.`);
  } else {
    favoritos.add(nome);
    mostrarToast(`⭐ ${nomeHeroi(nome)} ${idioma === "en" ? "added to favorites" : "adicionado aos favoritos"}!`);
  }
  try {
    localStorage.setItem("e7_favoritos", JSON.stringify(Array.from(favoritos)));
  } catch {}
  desenharLista();
}

/* --- Atalho acima da lista: "Em alta esta semana" ---
   Vem do servidor (os mais procurados dos últimos 7 dias, só os nomes). Some
   com busca ou filtro ativo: aí a pessoa já sabe o que procura. Houve também
   uma linha "Vistos por último", tirada a pedido do Taka em 05/12/2026. */
let emAlta = null, emAltaPedido = null, atalhosDesenhados = "";

function carregarEmAlta() {
  if (emAlta || emAltaPedido) return;
  emAltaPedido = fetch("/api/herois/em-alta")
    .then(r => (r.ok ? r.json() : null))
    .then(d => { emAlta = d && Array.isArray(d.herois) ? d.herois : []; })
    .catch(() => { emAlta = []; })   // sem a faixa, a lista segue igual
    .finally(() => { emAltaPedido = null; desenharAtalhos(); });
}

function atalhoDeHeroi(h) {
  const a = document.createElement("a");
  a.className = "atalho-heroi";
  a.href = urlDaRota("#personagem/" + encodeURIComponent(h.nome));
  if (ELEMENTO_COR[h.elemento]) a.style.setProperty("--cor-el", ELEMENTO_COR[h.elemento]);
  if (h.icone) {
    const rosto = document.createElement("img");
    rosto.src = h.icone; rosto.alt = ""; rosto.width = 26; rosto.height = 26;
    rosto.loading = "lazy"; rosto.decoding = "async";
    rosto.onerror = () => rosto.remove();
    a.append(rosto);
  }
  a.append(nomeHeroi(h.nome));
  a.addEventListener("click", e => {
    if (!cliqueSimples(e)) return;
    e.preventDefault();
    abrirHeroi(h.nome);
  });
  return a;
}

function desenharAtalhos() {
  const caixa = $("atalhos-herois");
  if (!caixa || !herois.length) return;
  if (emAlta === null && guia === "personagens") carregarEmAlta();
  const porNome = heroisPorNome.size ? heroisPorNome : new Map(herois.map(h => [h.nome, h]));
  const alta = (emAlta || []).map(n => porNome.get(n)).filter(Boolean);
  // Filtro de elemento, classe ou estrela não esconde a faixa (pedido do
  // Taka): ela é atalho para a ficha, não parte da lista. Só a busca de texto
  // tira, para o resultado subir.
  caixa.hidden = !!$("busca").value.trim() || !alta.length;
  // só refaz quando muda o que aparece: desenharLista roda a cada tecla
  const chave = idioma + "#" + alta.map(h => h.nome).join("|");
  if (chave === atalhosDesenhados) return;
  atalhosDesenhados = chave;
  $("atalhos-alta-lista").replaceChildren(...alta.map(atalhoDeHeroi));
}

function mostrarSkeletonHeroi() {
  const cardLinhas = $("card-linhas");
  if (!cardLinhas) return;
  cardLinhas.innerHTML = `
    <div class="skeleton skeleton-line" style="width: 85%; height: 26px; margin-bottom: 12px;"></div>
    <div class="skeleton skeleton-line" style="width: 65%; height: 18px; margin-bottom: 10px;"></div>
    <div class="skeleton skeleton-line" style="width: 75%; height: 18px; margin-bottom: 10px;"></div>
    <div class="skeleton skeleton-line" style="width: 55%; height: 18px; margin-bottom: 10px;"></div>
    <div class="skeleton skeleton-line" style="width: 70%; height: 18px;"></div>
  `;
}


/* ---------------- utilidades (compartilhadas com a guia Jogador) ---------------- */
function imagem(src, alt, lado, classe) {
  const img = document.createElement("img");
  if (classe) img.className = classe;
  img.src = src;
  img.alt = alt || "";
  img.loading = "lazy";
  img.decoding = "async";
  if (lado) { img.width = lado; img.height = lado; }
  return img;
}

/* As grades grandes (catálogo de Personagens, Explorador, Artefatos) criam
   centenas de imagens de uma vez. O lazy nativo baixa tudo até 1.250–2.500 px
   fora da tela: o catálogo disparava ~160 pedidos no primeiro segundo e,
   rolando, baixava quase as 1.173 imagens. Aqui o src só entra quando a
   imagem chega a 600 px da área visível de quem rola: o <main>, por padrão,
   ou a área passada em `rolagem` (a bandeja do Tier Maker rola sozinha). */
const observadoresGrade = new Map();   // área que rola -> IntersectionObserver
let sincronizacaoImagensPendente = false;
function sincronizarImagensDeGrade() {
  if (sincronizacaoImagensPendente) return;
  sincronizacaoImagensPendente = true;
  // Roda depois que o catálogo foi inserido e que a navegação mudou os painéis.
  // Observar ~1.100 imagens numa lista escondida fazia o navegador recalcular
  // interseções a CADA quadro do personagem. Retoma só os alvos da tela ativa.
  queueMicrotask(() => {
    sincronizacaoImagensPendente = false;
    for (const obs of observadoresGrade.values()) obs.disconnect();
    for (const img of document.querySelectorAll("img[data-src]")) {
      if (!img.closest(".oculto, [hidden]")) img.observadorGrade?.observe(img);
    }
  });
}
function observadorDeGrade(rolagem) {
  let obs = observadoresGrade.get(rolagem);
  if (!obs) {
    obs = new IntersectionObserver(entradas => {
      for (const e of entradas) {
        if (!e.isIntersecting || e.target.closest(".oculto, [hidden]")) continue;
        obs.unobserve(e.target);
        const s = e.target.dataset.src;
        if (s) { delete e.target.dataset.src; e.target.src = s; }
      }
    }, { root: rolagem, rootMargin: "600px 0px" });
    observadoresGrade.set(rolagem, obs);
  }
  return obs;
}

function imagemDeGrade(src, alt, lado, classe, rolagem) {
  if (!src || !("IntersectionObserver" in window)) return imagem(src, alt, lado, classe);
  const img = document.createElement("img");
  if (classe) img.className = classe;
  img.alt = alt || "";
  img.decoding = "async";
  if (lado) { img.width = lado; img.height = lado; }
  img.dataset.src = src;
  img.observadorGrade = observadorDeGrade(rolagem || areaPrincipal());
  sincronizarImagensDeGrade();
  return img;
}

/* Cartão descartado com imagem ainda esperando a vez: sem isto o observador
   seguraria o nó (e a subárvore) para sempre. */
function largarImagensDeGrade(raiz) {
  if (!raiz) return;
  for (const img of raiz.querySelectorAll("img[data-src]")) img.observadorGrade?.unobserve(img);
}

/* O registro oficial manda a hora em UTC ("2026-08-22 19:52:25.0"). Converter
   pelo fuso America/Sao_Paulo em vez de subtrair 3 na mão porque assim partida
   antiga, de quando ainda havia horário de verão, também sai certa. */
function horaLocal(datetime) {
  if (!datetime) return "";
  const d = new Date(datetime.trim().replace(" ", "T").replace(/\.\d+$/, "") + "Z");
  if (isNaN(d)) return "";
  return d.toLocaleTimeString(idioma === "en" ? "en-US" : "pt-BR", {
    timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit",
  });
}

/* Dia (AAAA-MM-DD) da partida em São Paulo, o mesmo fuso da hora mostrada no
   detalhe. O `date` do registro é o dia em UTC: às 21h de lá já era "amanhã"
   aqui. Sem horário legível, vale o `date` que veio. */
const _formatoDiaSP = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});
function diaDaPartida(p) {
  if (!p) return "";
  if (p.datetime) {
    const d = new Date(String(p.datetime).trim().replace(" ", "T").replace(/\.\d+$/, "") + "Z");
    if (!isNaN(d)) return _formatoDiaSP.format(d);
  }
  return p.date || "";
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function tile(rot, num, obs, classe = "") {
  const t = document.createElement("div");
  t.className = "tile";
  const r = document.createElement("div"); r.className = "rot"; r.textContent = T(rot);
  const n = document.createElement("div"); n.className = "num " + classe; n.textContent = num;
  const o = document.createElement("div"); o.className = "obs"; o.textContent = T(obs);
  t.append(r, n, o);
  return t;
}

function vazio(box, texto) {
  box.textContent = "";
  const v = document.createElement("div");
  v.className = "vazio-uso";
  v.textContent = T(texto);
  box.appendChild(v);
}

/* ---------------- gaveta da barra do topo (celular) ---------------- */
function fecharMenu() {
  document.body.classList.remove("menu-aberto");
  $("menu").setAttribute("aria-expanded", "false");
}
function alternarMenu() {
  const aberto = document.body.classList.toggle("menu-aberto");
  $("menu").setAttribute("aria-expanded", String(aberto));
}
$("menu").onclick = alternarMenu;
$("backdrop").onclick = fecharMenu;

/* Até 1240px as abas e a busca se escondem atrás do botão ☰; a partir
   daí a gaveta é o único caminho para elas. */
const naGaveta = () => window.matchMedia("(max-width: 1240px)").matches;

$("ir-inicio").onclick = () => trocarGuia("inicio");

/* Levar o cursor até a busca do topo: como a busca filtra o catálogo, ela
   também traz a aba Personagens para a frente. */
function focarBusca() {
  if (guia !== "personagens") trocarGuia("personagens");
  // com a ficha de um herói aberta a busca está escondida junto com o catálogo,
  // e o foco num campo invisível não pega
  else if (atual) mostrarCatalogo();
  if (naGaveta()) {
    document.body.classList.add("menu-aberto");
    $("menu").setAttribute("aria-expanded", "true");
  }
  const campo = $("busca");
  campo.focus();
  campo.select();
}

/* ---------------- catálogo de personagens ---------------- */
/* Etiqueta por elemento no lugar do emoji: o nome escrito é legível por
   leitor de tela e não depende da fonte de emoji do sistema. */
const ELEMENTO_ROTULO = { fire: "Fogo", ice: "Gelo", wind: "Terra", light: "Luz", dark: "Trevas", aether: "Éter" };
const ELEMENTO_COR = {
  fire:  "var(--el-fire)",  ice:   "var(--el-ice)", wind: "var(--el-wind)",
  light: "var(--el-light)", dark:  "var(--el-dark)", aether: "var(--el-aether)",
};
/* Ícones de elemento, copiados para static/ em vez de puxados de fora a cada
   visita. Os cinco antigos são os cm_icon_pro*.png do E7Assets-Temp, que não
   tem o do Éter. */
const ELEMENTO_ICONE = {
  fire:  "/static/element-fire.png",  ice:  "/static/element-ice.png",
  wind:  "/static/element-wind.png",  light: "/static/element-light.png",
  dark:  "/static/element-dark.png",
  // Éter (elemento novo da Psyche, 12/2026)
  aether: "/static/element-aether.png",
};

function listaFiltrada() {
  const termo = $("busca").value.trim();
  return herois.filter(h => {
    if (filtro === "favoritos") {
      if (!favoritos.has(h.nome)) return false;
    } else if (filtro !== "todos" && h.elemento !== filtro) {
      return false;
    }
    if (filtroClasse && h.classe !== filtroClasse) return false;
    if (filtroEstrelas && h.raridade !== filtroEstrelas) return false;
    let extra = (h.elemento === "light" || h.elemento === "dark") ? "ml moonlight" : "";
    return !termo || correspondeBusca(termo, h.nome, h.nome_pt, h.apelidos, extra);
  });
}

const cartoesCatalogo = new Map();
let cartoesCatalogoBase = null;
let cartoesCatalogoIdioma = null;

function desenharLista() {
  sincronizarImagensDeGrade();
  const itens = listaFiltrada();
  // Favoritos e heróis novos no topo mantendo a ordem alfabética entre eles.
  // A ordem é a do nome mostrado: em pt, pelo inglês a lista parecia embaralhada.
  // Anunciados vêm antes dos novos, em bloco: com o mesmo peso, a ordem
  // alfabética punha um novo (Mei Lin) no meio de dois anunciados.
  const peso = h => ehHeroiAnunciado(h) ? 6 : ehNovoHeroi(h) ? 5 : ehHeroiNaoAnunciado(h) ? 4 : 0;
  itens.sort((a, b) => {
    const favA = favoritos.has(a.nome) ? 1 : 0;
    const favB = favoritos.has(b.nome) ? 1 : 0;
    const scoreA = (favA * 10) + peso(a);
    const scoreB = (favB * 10) + peso(b);
    if (scoreA !== scoreB) return scoreB - scoreA;
    return nomeHeroi(a.nome).localeCompare(nomeHeroi(b.nome), "pt-BR");
  });

  const container = $("lista");
  if (!container) return;

  // Cartões reaproveitados: recriar os 391 (3.520 elementos, 1.173 imagens)
  // a cada tecla, filtro ou favorito dava INP de ~340 ms no celular. O cache
  // vale para um idioma e um catálogo; a cada desenho só mudam favorito,
  // destaque e ordem.
  if (cartoesCatalogoBase !== herois || cartoesCatalogoIdioma !== idioma) {
    for (const c of cartoesCatalogo.values()) largarImagensDeGrade(c);
    cartoesCatalogo.clear();
    cartoesCatalogoBase = herois;
    cartoesCatalogoIdioma = idioma;
  }
  const cartoes = [];
  for (const h of itens) {
    let div = cartoesCatalogo.get(h.nome);
    if (!div) { div = cartaoDoCatalogo(h); cartoesCatalogo.set(h.nome, div); }
    const isFav = favoritos.has(h.nome);
    div.classList.toggle("favoritado", isFav);
    div.btnFav.title = isFav
      ? (idioma === "en" ? "Remove from favorites" : "Remover dos favoritos")
      : (idioma === "en" ? "Add to favorites" : "Favoritar herói");
    div.btnFav.textContent = isFav ? "★" : "☆";
    if (h.nome === atual) div.setAttribute("aria-current", "true"); else div.removeAttribute("aria-current");
    cartoes.push(div);
  }

  const lista = $("lista");
  if (!itens.length) {
    lista.textContent = "";
    const v = document.createElement("div");
    v.className = "sem-resultado";
    const filtrando = filtrosLigados() || !!$("busca").value.trim();
    v.textContent = T(filtrosLigados() ? "Nenhum personagem com esses filtros." : "Nenhum personagem encontrado.");
    if (filtrando && !catalogoErro) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sem-resultado-limpar";
      b.textContent = T("Limpar filtros");
      b.onclick = () => { limparFiltros(); $("busca").focus(); };
      v.append(document.createElement("br"), b);
    }
    lista.appendChild(v);
    if (catalogoErro) avisoComRetry(v,
      idioma === "en" ? "Could not load heroes." : "Não foi possível carregar os personagens.",
      () => carregarCatalogoHerois());
  } else {
    lista.replaceChildren(...cartoes);
  }

  desenharAtalhos();
  $("limpar-filtros").hidden = !filtrosLigados() && !$("busca").value.trim();
  $("contador").textContent = idioma === "en"
    ? (itens.length === herois.length ? `${herois.length} heroes` : `${itens.length} of ${herois.length} heroes`)
    : (itens.length === herois.length ? `${herois.length} personagens` : `${itens.length} de ${herois.length} personagens`);

  // com texto na busca o ✕ toma o lugar da dica "Ctrl K"
  const temTexto = !!$("busca").value;
  $("limpar-busca").style.display = temTexto ? "block" : "none";
  document.querySelector(".busca-wrap").classList.toggle("tem-texto", temTexto);
}

function cartaoDoCatalogo(h) {
  const div = document.createElement("div");
  div.className = "item";
  div.setAttribute("role", "button");
  div.setAttribute("tabindex", "0");

  // Botão de favoritar ⭐ (estado e texto saem em desenharLista)
  const btnFav = document.createElement("button");
  btnFav.type = "button";
  btnFav.className = "btn-fav";
  btnFav.onclick = (e) => alternarFavorito(h.nome, e);
  div.append(btnFav);
  div.btnFav = btnFav;

  if (ehNovoHeroi(h) || ehHeroiAnunciado(h) || ehHeroiNaoAnunciado(h)) {
    const selo = document.createElement("span");
    const anunciado = ehHeroiAnunciado(h), naoAnunciado = ehHeroiNaoAnunciado(h);
    selo.className = "selo-novo-heroi" + (anunciado || naoAnunciado ? " anunciado" : "")
      + (naoAnunciado ? " nao-anunciado" : "");
    selo.textContent = naoAnunciado ? T("Não anunciado") : anunciado ? T("Anunciado") : T("Novo");
    if (naoAnunciado) {
      selo.title = idioma === "en"
        ? "Not announced yet — placeholder name"
        : "Ainda sem anúncio — nome provisório";
    } else if (anunciado) {
      selo.title = idioma === "en"
        ? "Announced — not released in the game yet"
        : "Anunciado — ainda não lançado no jogo";
    }
    div.append(selo);
  }

  // estrelas de raridade em cima, nome embaixo
  const txt = document.createElement("span");
  txt.className = "txt";
  if (h.raridade) {
    const estrelas = document.createElement("span");
    estrelas.className = "estrelas";
    estrelas.textContent = "\u2605".repeat(h.raridade);
    estrelas.title = idioma === "en" ? `${h.raridade} star${h.raridade === 1 ? "" : "s"}` : `${h.raridade} estrela${h.raridade === 1 ? "" : "s"}`;
    txt.append(estrelas);
  }
  const nome = document.createElement("span");
  nome.className = "nome";
  nome.textContent = nomeHeroi(h.nome);
  txt.append(nome);

  // a cor do elemento tinge a borda do cartão
  if (ELEMENTO_COR[h.elemento]) div.style.setProperty("--cor-el", ELEMENTO_COR[h.elemento]);

  // a ilustração larga do herói ao fundo, encostada na direita
  if (h.arte) {
    const arte = imagemDeGrade(h.arte, "", null, "arte");
    arte.onerror = () => arte.remove();
    // arte mais larga que a caixa (190x89; a da Psyche tem 222x89): com
    // `contain` ela encolheria e deixaria faixa vazia em cima e embaixo
    // arte_ajuste: arte com o rosto fora do meio da caixa (Ravi e Sigret
    // novas) anda um pouco, mas só se ainda for o arquivo que foi medido
    const ajuste = h.arte_ajuste;
    arte.addEventListener("load", () => {
      if (arte.naturalWidth * 89 > arte.naturalHeight * 190) arte.classList.add("larga");
      if (ajuste && arte.naturalWidth === ajuste.largura && Number.isFinite(ajuste.deslocamento)) {
        arte.style.translate = `${ajuste.deslocamento * 100}% 0`;
      }
    }, { once: true });
    div.append(arte);
  }

  // retrato e ícone de elemento andam juntos: o ícone fica no canto do rosto
  const face = document.createElement("span");
  face.className = "face";
  if (h.icone) {
    const rosto = imagemDeGrade(h.icone, "", 40, "rosto");
    rosto.onerror = () => rosto.remove();
    face.append(rosto);
  }
  if (ELEMENTO_ICONE[h.elemento]) {
    const el = imagemDeGrade(ELEMENTO_ICONE[h.elemento], T(ELEMENTO_ROTULO[h.elemento]), 19, "el");
    el.title = T(ELEMENTO_ROTULO[h.elemento]);
    face.append(el);
  }

  div.append(face, txt);
  // a marca de curadoria fecha o cartão, depois do nome
  if (h.editado) {
    const pin = document.createElement("span");
    pin.className = "pin";
    pin.title = T("tem curadoria do administrador");
    div.append(pin);
  }
  div.onclick = () => abrirHeroi(h.nome);
  // Enter/Espaço no ⭐ (ou outro controle interno) sobe até aqui: o
  // preventDefault cancelaria o clique do botão e abriria o herói no lugar
  div.onkeydown = e => {
    if (e.target !== div) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirHeroi(h.nome); }
  };
  return div;
}

// digitar na busca do topo é o mesmo que pedir o catálogo
$("busca").oninput = debounce(() => {
  if ($("busca").value.trim() && guia !== "personagens") trocarGuia("personagens");
  else desenharLista();
}, 120);
$("limpar-busca").onclick = () => { $("busca").value = ""; desenharLista(); $("busca").focus(); };
$("filtros").addEventListener("click", e => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  filtro = chip.dataset.f;
  marcarChipsDeFiltro();
  desenharLista();
  gravarEndereco();
});
// Classe e estrelas: um de cada por vez; clicar no ligado desliga
$("filtros-extra").addEventListener("click", e => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  if (chip.id === "limpar-filtros") { limparFiltros(); return; }
  if (chip.dataset.classe) filtroClasse = filtroClasse === chip.dataset.classe ? "" : chip.dataset.classe;
  else filtroEstrelas = filtroEstrelas === +chip.dataset.estrelas ? 0 : +chip.dataset.estrelas;
  marcarChipsDeFiltro();
  desenharLista();
  gravarEndereco();
});

/* Filtros no endereço: /personagens?elemento=fire&classe=mage&estrelas=5.
   F5, o voltar da ficha e o link da aba devolvem o mesmo recorte. Os valores
   são as chaves em inglês do catálogo; a busca de texto fica fora (muda a
   cada tecla e é compartilhada com a busca do topo). */
// Funções, não constantes: gravarEndereco pode rodar antes desta linha na carga.
function elementosDeFiltro() { return ["fire", "ice", "wind", "light", "dark", "aether"]; }
function classesDeFiltro() { return ["warrior", "knight", "assassin", "ranger", "mage", "manauser"]; }
function filtrosLigados() {
  return filtro !== "todos" || !!filtroClasse || !!filtroEstrelas;
}
function consultaDosFiltros() {
  const q = new URLSearchParams();
  if (elementosDeFiltro().includes(filtro)) q.set("elemento", filtro);
  if (filtroClasse) q.set("classe", filtroClasse);
  if (filtroEstrelas) q.set("estrelas", String(filtroEstrelas));
  const s = q.toString();
  return s ? "?" + s : "";
}
// O endereço manda: sem consulta, os filtros desligam. Valor estranho é ignorado.
function aplicarFiltrosDoEndereco() {
  const q = new URLSearchParams(location.search);
  const el = q.get("elemento"), cl = q.get("classe"), es = Number(q.get("estrelas"));
  filtro = elementosDeFiltro().includes(el) ? el : "todos";
  filtroClasse = classesDeFiltro().includes(cl) ? cl : "";
  filtroEstrelas = [3, 4, 5].includes(es) ? es : 0;
  marcarChipsDeFiltro();
}
function marcarChipsDeFiltro() {
  for (const c of $("filtros").children) c.setAttribute("aria-pressed", String(c.dataset.f === filtro));
  for (const c of $("filtros-extra").querySelectorAll(".chip[data-classe], .chip[data-estrelas]")) {
    const ligado = c.dataset.classe ? c.dataset.classe === filtroClasse : +c.dataset.estrelas === filtroEstrelas;
    c.setAttribute("aria-pressed", String(ligado));
  }
}
function limparFiltros() {
  filtro = "todos"; filtroClasse = ""; filtroEstrelas = 0;
  $("busca").value = "";
  marcarChipsDeFiltro();
  desenharLista();
  gravarEndereco();
}
// os chips são <span role="button">: Enter e espaço precisam valer como clique
for (const grupo of [$("filtros"), $("filtros-extra")]) grupo.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && e.target.closest(".chip")) {
    e.preventDefault();
    e.target.closest(".chip").click();
  }
});
// "/" só é atalho fora de campo de texto: antes, digitar uma barra na busca da
// tela inicial, numa nota do Tier Maker ou na busca do GvG levava para
// Personagens no meio da frase.
function digitandoEmCampo(alvo) {
  return !!alvo && (alvo.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName));
}
document.addEventListener("keydown", e => {
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !digitandoEmCampo(e.target)) {
    e.preventDefault();
    focarBusca();
  }
  if (e.key === "Escape") fecharMenu();
});

/* ---------------- filtro clicável de sets/artefatos ---------------- */
let filtroSet = null, filtroArtefato = null;
let chipsSetEls = [], chipsArtEls = [], statCells = [];
let efetivoAtual = null, amostraOriginal = "";
/* O que aparece na frente da arte quando não há filtro nenhum: a curadoria do
   admin, ou o item mais usado. Guardado porque o destaque passa a acompanhar
   o que está selecionado e precisa saber pra onde voltar. */
let destaqueArtPadrao = null, destaqueSetPadrao = null;
const buildsCache = {};

function fingerprintPares(pares) {
  return (pares || []).map(p => `${p.name}:${p.pieces}`).sort().join("|");
}

/* Só o sucesso fica guardado: um 503 passageiro gravado como `null` deixava o
   filtro em "sem builds suficientes" até recarregar a página. O pedido em voo
   é compartilhado, para dois cliques seguidos não baixarem a lista duas vezes. */
const buildsEmVoo = {};
async function carregarBuildsSeNecessario(nome) {
  if (nome in buildsCache) return buildsCache[nome];
  if (buildsEmVoo[nome]) return buildsEmVoo[nome];
  const p = (async () => {
    try {
      const r = await fetch(`/api/heroi/${encodeURIComponent(nome)}/builds`);
      if (!r.ok) return null;
      const d = await r.json();
      if (!Array.isArray(d.rows)) return null;
      buildsCache[nome] = d.rows;
      return d.rows;
    } catch {
      return null;
    } finally {
      delete buildsEmVoo[nome];
    }
  })();
  buildsEmVoo[nome] = p;
  return p;
}

function calcularMedia(rows) {
  const n = rows.length;
  const somas = { atk: 0, def: 0, hp: 0, spd: 0, chc: 0, chd: 0, eff: 0, efr: 0 };
  for (const r of rows) for (const k in somas) somas[k] += r[k] || 0;
  const m = k => (n ? somas[k] / n : 0);
  return {
    sample_size: n,
    avg_atk: Math.round(m("atk")), avg_def: Math.round(m("def")), avg_hp: Math.round(m("hp")),
    avg_spd: Math.round(m("spd")),
    avg_crit_rate: Math.round(Math.min(m("chc"), 100)),
    avg_crit_dmg: Math.round(Math.min(m("chd"), 350)),
    avg_eff: Math.round(m("eff")), avg_res: Math.round(m("efr")),
  };
}

/* ---------------- card do herói (linhas stats | sets | artefatos) ---------------- */
/* campo | ícone | rótulo | sufixo — o sufixo é o mesmo "%" que e7_image.py
   cola no valor, senão crítico/dano/efetividade/resistência saem como número
   solto e a linha não bate com a prévia que o bot manda. */
const CAMPOS_ROW = [
  ["avg_atk", "atk", "Ataque", ""], ["avg_def", "def", "Defesa", ""],
  ["avg_hp", "hp", "Vida", ""], ["avg_spd", "spd", "Velocidade", ""],
  ["avg_crit_rate", "crit_rate", "Crítico %", "%"], ["avg_crit_dmg", "crit_dmg", "Dano crít. %", "%"],
  ["avg_eff", "eff", "Efetividade %", "%"], ["avg_res", "res", "Resistência %", "%"],
];

function celulaVazia(classe) {
  const div = document.createElement("div");
  div.className = classe + " vazia";
  return div;
}

function celulaStat(campo, chaveIcone, rotulo, sufixo, stats, statIcons) {
  const div = document.createElement("div");
  div.className = "cl-stat";
  div.title = T(rotulo);
  const label = document.createElement("span");
  label.className = "cl-stat-label"; label.textContent = T(rotulo).replace(/\s*%$/, "");
  div.appendChild(label);
  const icone = statIcons[chaveIcone];
  if (icone) {
    const img = imagem(icone, T(rotulo), 22);
    img.onerror = () => img.remove();
    div.appendChild(img);
  }
  const b = document.createElement("b");
  b.textContent = (stats && stats[campo] != null) ? stats[campo] + sufixo : "—";
  div.appendChild(b);
  statCells.push({ campo, sufixo, el: b });
  return div;
}

/* Substitui os números da coluna de stats direto — sem painel separado.
   Passa efetivoAtual pra voltar ao padrão, ou null/undefined pra mostrar "—"
   (usado quando o filtro não bate com nenhuma build real). */
function atualizarStatsCard(stats) {
  for (const { campo, sufixo, el } of statCells) {
    el.textContent = (stats && stats[campo] != null) ? stats[campo] + sufixo : "—";
  }
}

const SET_NOMES_PT = {
  "Speed Set": "Conjunto de Velocidade",
  "Critical Set": "Conjunto de Crítico",
  "Hit Set": "Conjunto de Eficácia",
  "Destruction Set": "Conjunto de Destruição",
  "Health Set": "Conjunto de Vida",
  "Defense Set": "Conjunto de Defesa",
  "Attack Set": "Conjunto de Ataque",
  "Lifesteal Set": "Conjunto de Roubo de Vida",
  "Counter Set": "Conjunto de Contra-Ataque",
  "Resist Set": "Conjunto de Resistência",
  "Unity Set": "Conjunto de União",
  "Rage Set": "Conjunto de Fúria",
  "Immunity Set": "Conjunto de Imunidade",
  "Penetration Set": "Conjunto de Penetração",
  "Revenge Set": "Conjunto de Vingança",
  "Injury Set": "Conjunto de Ferimento",
  "Protection Set": "Conjunto de Proteção",
  "Torrent Set": "Conjunto de Torrente",
  "Reversal Set": "Conjunto de Reversão",
  "Revenant Set": "Conjunto de Reversão",
  "Riposte Set": "Conjunto de Riposte",
  "Weak Set": "Conjunto de Enfraquecer",
  "Weakening Set": "Conjunto de Enfraquecer",
  "Warfare Set": "Conjunto de Guerra",
  "Pursuit Set": "Conjunto de Perseguição",
  "Chase Set": "Conjunto de Perseguição",
  "Opener Set": "Conjunto de Abertura",
  "Fervor Set": "Conjunto de Fervor",
};

// Nomes oficiais da Stove em português, por código estável; o inglês mantém
// seu catálogo.
const conjuntosOficiaisPT = JSON.parse(document.body.dataset.conjuntosPt || "{}");
window.nomeConjuntoPT = (chave, reserva) => conjuntosOficiaisPT[chave] || reserva || chave;
const codigosConjuntosEN = {
  "Speed": "speed", "Critical": "cri", "Hit": "acc", "Destruction": "cri_dmg",
  "Health": "max_hp", "Defense": "def", "Attack": "att", "Lifesteal": "vampire",
  "Counter": "counter", "Resist": "res", "Unity": "coop", "Rage": "rage",
  "Immunity": "immune", "Penetration": "penetrate", "Revenge": "revenge",
  "Injury": "scar", "Protection": "shield", "Torrent": "torrent",
  "Reversal": "revenant", "Revenant": "revenant", "Riposte": "riposte",
  "Weak": "weak", "Weakening": "weak", "Warfare": "opener", "Opener": "opener",
  "Pursuit": "chase", "Chase": "chase", "Fervor": "might",
};
for (const [english, code] of Object.entries(codigosConjuntosEN)) {
  const key = `${english} Set`;
  SET_NOMES_PT[key] = window.nomeConjuntoPT(`set_${code}`, SET_NOMES_PT[key]);
}

function traduzirTextoCombo(texto) {
  if (!texto || idioma === "en") return texto;
  return texto.split(" + ").map(parte => {
    const m = parte.trim().match(/^(.*?)\s*\((\d+)\)$/);
    if (!m) return parte;
    const nome = m[1].trim();
    const qtd = m[2];
    const trad = SET_NOMES_PT[nome] || nome;
    return `${trad} (${qtd})`;
  }).join(" + ");
}

function celulaSet(combo) {
  const div = document.createElement("div");
  div.className = "cl-clicavel cl-sets";
  div.setAttribute("role", "button"); div.tabIndex = 0;
  const textoCombo = (idioma !== "en" && (combo.text_pt || combo.texto_pt))
    ? (combo.text_pt || combo.texto_pt)
    : traduzirTextoCombo(combo.text);
  div.title = textoCombo;
  div.setAttribute("aria-pressed", "false");
  div.style.setProperty("--uso", `${Math.max(0, Math.min(100, Number(combo.pct) || 0))}%`);

  const p = document.createElement("span"); p.className = "pct"; p.textContent = combo.pct + "%";
  const grupo = document.createElement("span"); grupo.className = "ic-grupo";
  for (const s of combo.icons || []) {
    const nomeSet = (idioma !== "en" && (s.name_pt || s.nome_pt))
      ? (s.name_pt || s.nome_pt)
      : (idioma !== "en" && SET_NOMES_PT[s.name] ? SET_NOMES_PT[s.name] : s.name);
    const img = imagem(s.icon, nomeSet, 22);
    img.title = nomeSet;
    img.onerror = () => { if (s.icon_alt && img.src !== s.icon_alt) img.src = s.icon_alt; else img.remove(); };
    grupo.appendChild(img);
  }
  const txt = document.createElement("span"); txt.className = "txt"; txt.textContent = textoCombo;
  div.append(grupo, txt, p);

  const ativar = () => alternarFiltroSet(combo);
  div.onclick = ativar;
  div.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ativar(); } };
  chipsSetEls.push({ item: combo, el: div });
  return div;
}

function celulaArtefato(art) {
  const div = document.createElement("div");
  div.className = "cl-clicavel cl-art";
  div.setAttribute("role", "button"); div.tabIndex = 0;
  const nomeExibido = (idioma !== "en" && (art.nome_pt || art.name_pt))
    ? (art.nome_pt || art.name_pt)
    : art.name;
  div.title = nomeExibido;
  div.setAttribute("aria-pressed", "false");
  div.style.setProperty("--uso", `${Math.max(0, Math.min(100, Number(art.pct) || 0))}%`);

  const p = document.createElement("span"); p.className = "pct"; p.textContent = art.pct + "%";
  const txt = document.createElement("span"); txt.className = "txt"; txt.textContent = nomeExibido;
  if (art.icon) {
    const im = imagem(art.icon, "", 32);
    im.onerror = () => { if (art.icon_alt && im.src !== art.icon_alt) im.src = art.icon_alt; else im.remove(); };
    div.appendChild(im);
  }
  div.append(txt, p);

  const ativar = () => alternarFiltroArtefato(art);
  div.onclick = ativar;
  div.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ativar(); } };
  if (art.code) {
    // Só mouse: no toque não existe "passar por cima", e o toque já é o filtro.
    div.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") agendarPreviaArt(div, art); });
    div.addEventListener("pointerleave", esconderPreviaArt);
    div.addEventListener("focus", () => { if (div.matches(":focus-visible")) mostrarPreviaArt(div, art); });
    div.addEventListener("blur", esconderPreviaArt);
  }
  chipsArtEls.push({ item: art, el: div });
  return div;
}

/* Prévia do artefato ao passar o mouse (ou focar pelo teclado) numa linha de
   "Artefatos mais usados": carta, raridade, classe, de que herói ele é e o
   efeito no rank máximo. Lê a mesma ficha e o mesmo cache da aba Artefatos, então
   abrir a ficha depois não baixa de novo. Uma janela só, presa ao <body>. */
const previaArt = { el: null, alvo: null, pendente: null, timer: 0, pedido: 0, voando: new Map(), adiantados: new Set(),
                    fila: [], ativos: 0 };
// Pausa só para o mouse que atravessa a lista não piscar uma janela por linha.
const PREVIA_ART_PAUSA = 60;

// A carta de 190 px é a que a prévia usa (cabe com folga em 64 px).
const cartaDaPrevia = d => d && d.arte ? d.arte.replace(/\.webp$/, "_1x.webp") : "";

/* Adianta a ficha e a carta de um artefato. Roda quando o mouse entra no bloco
   "Artefatos mais usados", antes de chegar numa linha: são ~2 KB de JSON e uma
   carta de ~20 KB por artefato, e só para quem está com o mouse ali. */
function adiantarPreviaArt(art) {
  if (!art || !art.code) return null;
  const chave = `${art.code}_${idioma}`;
  if (previaArt.adiantados.has(chave)) return null;
  previaArt.adiantados.add(chave);
  return fichaArtefato(art.code).then(d => {
    const carta = cartaDaPrevia(d);
    if (carta) { const im = new Image(); im.decoding = "async"; im.src = carta; }
  }, () => previaArt.adiantados.delete(chave));
}

/* A lista inteira vai em fila, duas fichas por vez e de cima para baixo: o
   painel atende com poucas threads, e nove pedidos de cada visitante juntos
   pesariam num pico. A linha em que o mouse para não espera a fila
   (agendarPreviaArt chama adiantarPreviaArt direto). */
function adiantarListaArt(arts) {
  for (const a of arts) if (!previaArt.fila.includes(a)) previaArt.fila.push(a);
  while (previaArt.ativos < 2 && previaArt.fila.length) {
    const pedido = adiantarPreviaArt(previaArt.fila.shift());
    if (!pedido) continue;
    previaArt.ativos++;
    pedido.finally(() => { previaArt.ativos--; adiantarListaArt([]); });
  }
}

function fichaArtefato(codigo) {
  const chave = `${codigo}_${idioma}`;
  if (cacheArtefatoItem.has(chave)) return Promise.resolve(cacheArtefatoItem.get(chave));
  if (!previaArt.voando.has(chave)) {
    previaArt.voando.set(chave, fetch(`/api/codex/artefato/${encodeURIComponent(codigo)}${paramIdioma(false)}`)
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.erro || "falhou");
        cacheArtefatoItem.set(chave, d);
        return d;
      })
      .finally(() => previaArt.voando.delete(chave)));
  }
  return previaArt.voando.get(chave);
}

function desenharPreviaArt(art, d, falhou) {
  const el = previaArt.el;
  el.textContent = "";
  const topo = document.createElement("div");
  topo.className = "art-previa-topo";
  // A carta de 190 px cabe com folga; sem ela, a de 378 px, o ícone e o espelho.
  const fontes = [cartaDaPrevia(d), d && d.arte,
                  d && d.icone, art.icon, art.icon_alt].filter(Boolean);
  const nomeTela = d ? artNome(d) : ((idioma !== "en" && (art.nome_pt || art.name_pt)) || art.name);
  if (fontes.length) {
    const im = imagem(fontes[0], nomeTela, null, "art-previa-arte");
    // Adiantada, a carta já está no cache: decodificar junto evita um quadro vazio.
    im.loading = "eager"; im.decoding = "sync";
    let n = 0;
    im.onerror = () => { if (++n < fontes.length) im.src = fontes[n]; else im.remove(); };
    topo.appendChild(im);
  }
  const titulos = document.createElement("div");
  titulos.className = "art-previa-titulos";
  const nome = document.createElement("b");
  nome.textContent = nomeTela;
  titulos.appendChild(nome);
  if (d) {
    const sub = document.createElement("span");
    const classe = semClasse(d.classe)
      ? (idioma === "en" ? "any hero" : "qualquer herói")
      : (idioma === "en" ? `exclusive to ${CLASSE_EN[d.classe] || d.classe}` : `exclusivo de ${CLASSE_PT[d.classe] || d.classe}`);
    sub.textContent = [d.raridade ? `${d.raridade}★` : "", classe].filter(Boolean).join(" · ");
    titulos.appendChild(sub);
  }
  topo.appendChild(titulos);
  el.appendChild(topo);

  const corpo = document.createElement("div");
  corpo.className = "art-previa-corpo";
  if (!d) {
    corpo.textContent = falhou ? T("Não deu para carregar este artefato.") : T("Carregando…");
  } else {
    if (d.heroi && d.heroi.nome) {
      // De quem é o artefato: o herói em cujo banner ele sai. Artefato genérico não tem.
      const nomeTela = nomeHeroiPorCodigo(d.heroi.codigo, nomeHeroi(d.heroi.nome));
      const dono = document.createElement("div");
      dono.className = "art-previa-dono";
      if (d.heroi.icone) {
        const im = imagem(d.heroi.icone, "", 26);
        im.loading = "eager";
        im.onerror = () => im.remove();
        dono.appendChild(im);
      }
      const t = document.createElement("span");
      const b = document.createElement("b");
      b.textContent = nomeTela;
      if (idioma === "en") t.append(b, nomeTela.endsWith("s") ? "' artifact" : "'s artifact");
      else t.append(`Artefato ${HEROIS_MASCULINOS.has(d.heroi.nome) ? "do" : "da"} `, b);
      dono.appendChild(t);
      corpo.appendChild(dono);
    }
    const txt = document.createElement("div");
    txt.className = "art-previa-efeito";
    if (d.efeito) txt.append(textoDoJogo(d.efeito, d.valores, true));
    else txt.textContent = T("O efeito deste artefato ainda não está no compêndio — é lançamento recente.");
    corpo.appendChild(txt);
  }
  el.appendChild(corpo);
}

function posicionarPreviaArt() {
  const el = previaArt.el, alvo = previaArt.alvo;
  if (!el || el.hidden || !alvo || !alvo.isConnected) return;
  const r = alvo.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, m = 10;
  // A lista fica na metade direita do cartão: a prévia abre à esquerda da
  // linha, sem cobrir o nome. Sem espaço, à direita; sem nenhum, embaixo.
  let x = r.left - w - m, y = r.top + r.height / 2 - h / 2;
  if (x < m) x = r.right + m;
  if (x + w > innerWidth - m) {
    x = Math.min(Math.max(m, r.left), innerWidth - w - m);
    y = r.bottom + m + h > innerHeight - m ? r.top - h - m : r.bottom + m;
  }
  el.style.left = Math.round(Math.max(m, x)) + "px";
  el.style.top = Math.round(Math.max(m, Math.min(y, innerHeight - h - m))) + "px";
}

function mostrarPreviaArt(alvo, art) {
  clearTimeout(previaArt.timer);
  if (!previaArt.el) {
    const el = document.createElement("div");
    el.id = "art-previa"; el.className = "art-previa";
    el.setAttribute("role", "tooltip"); el.hidden = true;
    document.body.appendChild(el);
    previaArt.el = el;
    // Fixa na tela: rolar a página descolaria a janela da linha.
    addEventListener("scroll", esconderPreviaArt, { passive: true, capture: true });
    addEventListener("keydown", e => { if (e.key === "Escape") esconderPreviaArt(); });
  }
  if (previaArt.alvo && previaArt.alvo !== alvo) previaArt.alvo.removeAttribute("aria-describedby");
  const meu = ++previaArt.pedido;
  previaArt.alvo = alvo;
  alvo.setAttribute("aria-describedby", "art-previa");
  const pronta = cacheArtefatoItem.get(`${art.code}_${idioma}`);
  desenharPreviaArt(art, pronta);
  previaArt.el.hidden = false;
  posicionarPreviaArt();
  if (pronta) return;
  fichaArtefato(art.code).then(
    d => { if (meu === previaArt.pedido) { desenharPreviaArt(art, d); posicionarPreviaArt(); } },
    () => { if (meu === previaArt.pedido) { desenharPreviaArt(art, null, true); posicionarPreviaArt(); } });
}

function agendarPreviaArt(alvo, art) {
  clearTimeout(previaArt.timer);
  previaArt.pendente = alvo;
  adiantarPreviaArt(art);
  previaArt.timer = setTimeout(() => {
    if (previaArt.pendente !== alvo) return;
    if (cacheArtefatoItem.has(`${art.code}_${idioma}`)) { mostrarPreviaArt(alvo, art); return; }
    // Ficha ainda descendo: abre pronta quando chegar, e o "Carregando…" só
    // aparece se ela demorar de verdade.
    const lenta = setTimeout(() => { if (previaArt.pendente === alvo) mostrarPreviaArt(alvo, art); }, 250);
    fichaArtefato(art.code).then(() => {
      clearTimeout(lenta);
      if (previaArt.pendente === alvo && previaArt.alvo !== alvo) mostrarPreviaArt(alvo, art);
    }, () => {});
  }, PREVIA_ART_PAUSA);
}

function esconderPreviaArt() {
  clearTimeout(previaArt.timer);
  previaArt.pendente = null;
  if (!previaArt.alvo) return;
  previaArt.pedido++;
  previaArt.alvo.removeAttribute("aria-describedby");
  previaArt.alvo = null;
  previaArt.el.hidden = true;
}

function montarCardLinhas(card, efetivo, falhouAoBuscar = false) {
  esconderPreviaArt();   // as linhas vão ser recriadas: a prévia aberta ficaria órfã
  chipsSetEls = []; chipsArtEls = []; statCells = [];
  const box = $("card-linhas");
  box.textContent = "";

  const sets = (card && card.set_combos) || [];
  const arts = (card && card.artifacts) || [];
  const statIcons = (card && card.stat_icons) || {};
  const grupo = (titulo, classe) => {
    const bloco = document.createElement("div"); bloco.className = classe;
    const h = document.createElement("h3"); h.textContent = titulo; bloco.appendChild(h);
    box.appendChild(bloco); return bloco;
  };
  const stats = grupo(idioma === "en" ? "Average attributes" : "Atributos médios", "builds-stats");
  const grade = document.createElement("div"); grade.className = "builds-stats-grade";
  for (const s of CAMPOS_ROW) grade.appendChild(celulaStat(s[0], s[1], s[2], s[3], efetivo, statIcons));
  stats.appendChild(grade);
  const conjuntos = grupo(idioma === "en" ? "Popular sets" : "Conjuntos mais usados", "builds-ranking");
  const artefatos = grupo(idioma === "en" ? "Popular artifacts" : "Artefatos mais usados", "builds-ranking");
  const montarRanking = (bloco, itens, desenhar) => {
    for (const item of itens.slice(0, 4)) bloco.appendChild(desenhar(item));
    if (itens.length > 4) {
      const mais = document.createElement("details"); mais.className = "builds-ranking-mais";
      const resumo = document.createElement("summary");
      resumo.textContent = idioma === "en" ? `More options (${itens.length - 4})` : `Mais opções (${itens.length - 4})`;
      mais.appendChild(resumo);
      for (const item of itens.slice(4)) mais.appendChild(desenhar(item));
      bloco.appendChild(mais);
    }
  };
  montarRanking(conjuntos, sets, celulaSet);
  montarRanking(artefatos, arts, celulaArtefato);
  // Chegando perto da lista (mouse ou Tab), as fichas e cartas já começam a descer.
  const adiantar = () => adiantarListaArt(arts);
  artefatos.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") adiantar(); });
  artefatos.addEventListener("focusin", adiantar);
  for (const [bloco, itens] of [[conjuntos, sets], [artefatos, arts]]) {
    if (!itens.length) {
      const p = document.createElement("p"); p.className = "builds-sem-dados";
      p.textContent = idioma === "en" ? "No build data available." : "Sem dados de builds disponíveis.";
      bloco.appendChild(p);
    }
  }

  // sem dados tem duas causas bem diferentes, e dizer a errada manda o usuário
  // esperar por builds que já existem (ou desistir de um problema passageiro)
  $("card-legenda").textContent = (sets.length || arts.length)
    ? T("Clique num conjunto ou artefato pra ver a média só daquele filtro — dá pra combinar os dois.")
    : (falhouAoBuscar
        ? T("Não consegui buscar as builds agora (a fonte não respondeu). Tente de novo em instantes.")
        : T("Ainda não há builds de jogadores suficientes pra calcular sets e artefatos deste personagem."));
}

function atualizarSelecaoChips(els, selecionado) {
  for (const { item, el } of els) {
    el.classList.toggle("selecionado", item === selecionado);
    el.setAttribute("aria-pressed", String(item === selecionado));
  }
}

/* O artefato em destaque na arte. Serve tanto pro padrão quanto pro que o
   usuário clicou — os dois têm o mesmo formato ({ name, icon, icon_alt? }). */
function desenharDestaqueArtefato(art) {
  const img = $("card-dest-artefato");
  if (!art || !art.icon) { img.style.display = "none"; return; }
  const nomeExibido = (idioma !== "en" && (art.nome_pt || art.name_pt))
    ? (art.nome_pt || art.name_pt)
    : (art.name || "");
  img.alt = img.title = nomeExibido;
  img.onerror = () => {
    if (art.icon_alt && img.src !== art.icon_alt) img.src = art.icon_alt;
    else img.style.display = "none";
  };
  img.src = art.icon;
  img.style.display = "block";
}

/* Mesma ideia pros ícones do conjunto: um combo da lista e o featured_set do
   backend trazem os dois a mesma lista de { name, icon, icon_alt }. */
function desenharDestaqueSet(icones) {
  const box = $("card-dest-sets");
  box.textContent = "";
  for (const s of icones || []) {
    const nomeSet = (idioma !== "en" && (s.name_pt || s.nome_pt))
      ? (s.name_pt || s.nome_pt)
      : (idioma !== "en" && SET_NOMES_PT[s.name] ? SET_NOMES_PT[s.name] : s.name);
    const img = imagem(s.icon, nomeSet, 30);
    img.title = nomeSet;
    img.onerror = () => { if (s.icon_alt && img.src !== s.icon_alt) img.src = s.icon_alt; else img.remove(); };
    box.appendChild(img);
  }
}

/* Sem filtro os dois voltam pro padrão do herói. */
function atualizarDestaque() {
  desenharDestaqueSet((filtroSet || destaqueSetPadrao || {}).icons);
  desenharDestaqueArtefato(filtroArtefato || destaqueArtPadrao);
}

function alternarFiltroSet(combo) {
  filtroSet = (filtroSet === combo) ? null : combo;
  atualizarSelecaoChips(chipsSetEls, filtroSet);
  atualizarDestaque();
  aplicarFiltro();
}

function alternarFiltroArtefato(art) {
  filtroArtefato = (filtroArtefato === art) ? null : art;
  atualizarSelecaoChips(chipsArtEls, filtroArtefato);
  atualizarDestaque();
  aplicarFiltro();
}

/* Cada chamada ganha um número: a resposta das builds que chega depois de um
   novo clique (inclusive o que desliga o filtro) é de um estado que já não
   existe e não pode sobrescrever o card nem o #amostra. */
let filtroGeracao = 0;
async function aplicarFiltro() {
  const geracao = ++filtroGeracao;
  if (!filtroSet && !filtroArtefato) {
    $("limpar-filtro-topo").classList.add("oculto");
    $("amostra").textContent = amostraOriginal;
    atualizarStatsCard(efetivoAtual);
    return;
  }

  $("limpar-filtro-topo").classList.remove("oculto");
  $("amostra").textContent = T("calculando…");

  const nomeNoMomento = atual;
  const rows = await carregarBuildsSeNecessario(nomeNoMomento);
  if (nomeNoMomento !== atual) return;   // trocou de herói enquanto buscava
  if (geracao !== filtroGeracao) return; // outro clique mudou o filtro no meio

  if (!rows) {
    $("amostra").textContent = T("sem builds suficientes pra filtrar");
    atualizarStatsCard(null);
    return;
  }

  const filtradas = rows.filter(r =>
    (!filtroSet || fingerprintPares(r.sets) === fingerprintPares(filtroSet.pieces_by_set)) &&
    (!filtroArtefato || (r.artifact && r.artifact.code === filtroArtefato.code))
  );

  if (!filtradas.length) {
    $("amostra").textContent = T("nenhuma build real bate com esse filtro");
    atualizarStatsCard(null);
    return;
  }

  const agregada = calcularMedia(filtradas);
  atualizarStatsCard(agregada);
  $("amostra").textContent =
    idioma === "en"
      ? `${numero(agregada.sample_size)} build${agregada.sample_size === 1 ? "" : "s"} with this filter`
      : `${agregada.sample_size.toLocaleString("pt-BR")} build${agregada.sample_size === 1 ? "" : "s"} com esse filtro`;
}

$("limpar-filtro-topo").onclick = () => {
  filtroSet = null; filtroArtefato = null;
  atualizarSelecaoChips(chipsSetEls, null);
  atualizarSelecaoChips(chipsArtEls, null);
  atualizarDestaque();
  aplicarFiltro();
};

/* ---------------- abrir personagem ---------------- */
/* ---------------- ficha do personagem ----------------
   Tudo vem do catálogo do fribbels (herodata, gerado dos arquivos do jogo) que
   o painel já mantém em cache — nenhuma chamada de rede a mais por herói. */
const PAPEL_PT = {
  warrior: "Guerreiro", knight: "Cavaleiro", mage: "Mago",
  ranger: "Arqueiro", manauser: "Manauser", assassin: "Assassino",
};
const PAPEL_EN = {
  warrior: "Warrior", knight: "Knight", mage: "Mage",
  ranger: "Ranger", manauser: "Soul Weaver", assassin: "Thief",
};
const ZODIACO_PT = {
  ram: "Áries", bull: "Touro", twins: "Gêmeos", crab: "Câncer",
  lion: "Leão", maiden: "Virgem", scales: "Libra", scorpion: "Escorpião",
  archer: "Sagitário", goat: "Capricórnio", waterbearer: "Aquário", fish: "Peixes",
};
const ZODIACO_EN = {
  ram: "Aries", bull: "Taurus", twins: "Gemini", crab: "Cancer",
  lion: "Leo", maiden: "Virgo", scales: "Libra", scorpion: "Scorpio",
  archer: "Sagittarius", goat: "Capricorn", waterbearer: "Aquarius", fish: "Pisces",
};
const ELEMENTO_NOME = { fire: "Fogo", ice: "Gelo", wind: "Terra", light: "Luz", dark: "Trevas", aether: "Éter" };
const ELEMENTO_EN = { fire: "Fire", ice: "Ice", wind: "Earth", light: "Light", dark: "Dark", aether: "Aether" };
const ATRIBUTO_PT = {
  att: "Ataque", att_rate: "Ataque", def: "Defesa", def_rate: "Defesa",
  max_hp: "Vida", max_hp_rate: "Vida", cri: "Chance crítica",
  acc: "Eficácia", res: "Resistência", speed: "Velocidade", coop: "Ataque duplo",
  cri_dmg: "Dano Crítico",
};
// os que a API manda como fração (0.21 = 21%) em vez de valor cheio
const ATRIBUTO_PCT = new Set(["att_rate", "def_rate", "max_hp_rate", "cri", "cri_dmg",
                              "acc", "res", "coop"]);

/* Só o valor, sem o nome do atributo: as grades de imprint e de despertar já
   dizem de qual atributo estão falando no rótulo da coluna. */
function valorDeAtributo(tipo, valor) {
  if (valor == null) return "";
  return ATRIBUTO_PCT.has(tipo)
    ? `+${(valor * 100).toFixed(0)}%`
    : `+${numero(valor)}`;
}

function textoDeAtributo(tipo, valor) {
  if (!tipo || valor == null) return "";
  const nome = T(ATRIBUTO_PT[tipo] || tipo);
  if (idioma === "en") {
    return ATRIBUTO_PCT.has(tipo)
      ? `+${(valor * 100).toFixed(0)}% ${nome}`
      : `+${numero(valor)} ${nome}`;
  }
  return ATRIBUTO_PCT.has(tipo)
    ? `+${(valor * 100).toFixed(0)}% de ${nome}`
    : `+${numero(valor)} de ${nome}`;
}

/* Texto de habilidade e de artefato vem do jogo com marcação própria:
   `**assim**` é efeito comum, `++assim++` é buff, `--assim--` é debuff. Sai
   como nós de texto, nunca como HTML — o conteúdo é de terceiro e não há
   motivo para deixá-lo injetar marcação na página. */
const MARCA_CLASSE = { "**": "cx-comum", "++": "cx-buff", "--": "cx-debuff" };

const SEP = "\u0001";   // sentinela interna para marcar onde entrou um valor

function textoDoJogo(txt, valores, usarMax, efeitos) {
  const frag = document.createDocumentFragment();
  // Cada {{variable}} consome uma entrada de `valores`, na ordem do texto.
  //
  // Duas convenções do jogo estão embutidas aqui. A escala: fração vem
  // dividida por dez, então 0,035 é 35% e 0,12 é 120% (conferido contra o
  // compêndio em Golden Rose, Beguiling Wings e Achates); número acima de 1 já
  // é valor cheio e passa direto. E qual ponta ler: artefato mostra o rank
  // máximo, que é a última entrada; habilidade mostra o valor base, que é a
  // primeira — o que cada aprimoramento soma aparece nas fichas logo abaixo.
  let n = 0;
  const bruto = String(txt || "").replace(/\{\{variable\}\}/g, () => {
    const par = (valores || [])[n++];
    if (par == null) return "?";
    const lista = Array.isArray(par) ? par : [par];
    const v = usarMax ? lista[lista.length - 1] : lista[0];
    if (v == null) return "?";
    return SEP + (v <= 1 ? (v * 1000).toFixed(0) + "%" : numero(v)) + SEP;
  });

  // o valor pode cair dentro de um trecho marcado ("**recupera {{variable}}**"),
  // por isso os dois casos são tratados no mesmo lugar
  const emitir = (alvo, texto) => {
    texto.split(SEP).forEach((parte, i) => {
      if (!parte) return;
      if (i % 2) {
        const v = document.createElement("span");
        v.className = "val"; v.textContent = parte;
        alvo.append(v);
      } else alvo.append(parte);
    });
  };

  // As marcas se aninham ("**Imune a --atordoamento--, --sono--**" em Champion
  // Zerato): o miolo de cada trecho passa pela mesma conta de novo, senão os
  // "--" de dentro saíam literais. Regex nova a cada nível — a /g guarda estado.
  const efeitosMarcados = [];   // **comum**, ++buff++ e --debuff--, na ordem do texto
  const marcar = (alvo, texto, nivel) => {
    if (nivel > 3) { emitir(alvo, texto); return; }
    const re = /(\*\*|\+\+|--)([\s\S]+?)\1/g;
    let fim = 0, m;
    while ((m = re.exec(texto))) {
      if (m.index > fim) emitir(alvo, texto.slice(fim, m.index));
      const span = document.createElement("span");
      span.className = MARCA_CLASSE[m[1]];
      efeitosMarcados.push(span);
      marcar(span, m[2], nivel + 1);
      alvo.append(span);
      fim = m.index + m[0].length;
    }
    if (fim < texto.length) emitir(alvo, texto.slice(fim));
  };
  marcar(frag, bruto, 0);
  iconesDeEfeito(efeitosMarcados, efeitos);

  // Dois artefatos terminam com dois pontos finais no texto original, e a
  // tradução herdou fielmente. Não vale trocar a chave por causa disso — a
  // chave é o casamento com o dicionário —, então some só na escrita.
  const ultimo = frag.lastChild;
  if (ultimo && ultimo.nodeType === 3) {
    ultimo.nodeValue = ultimo.nodeValue.replace(/([^.])\.\.\s*$/, "$1.");
  }
  return frag;
}

/* Ícone do efeito do jogo ao lado do termo destacado no texto: ++buff++,
   --debuff-- e o **comum** que tem arte (Penetração, Prontidão de Combate…).
   O servidor casa cada marca com o efeito que ela nomeia (`marcas_de_efeito`
   no e7_codex, a mesma leitura do `marcar` acima) e manda uma entrada por
   marca, na ordem — null onde o termo não é efeito conhecido. Se a contagem
   ou o tipo não baterem, as duas leituras divergiram: melhor nenhum ícone do
   que o ícone de um efeito no termo de outro. */
function iconesDeEfeito(spans, efeitos) {
  if (!Array.isArray(efeitos) || efeitos.length !== spans.length) return;
  const classe = { buff: "cx-buff", debuff: "cx-debuff", comum: "cx-comum" };
  if (efeitos.some((e, i) => e && spans[i].className !== classe[e.tipo])) return;
  efeitos.forEach((e, i) => {
    // buff/debuff sem arte (aleatório, de classe, estado próprio do herói)
    // também abre o cartão, só que sem o ícone
    if (!e || !(e.icone || (e.texto && e.tipo !== "comum"))) return;
    const span = spans[i];
    const semIcone = () => span.classList.replace("cx-com-icone", "cx-com-previa");
    span.classList.add("cx-com-icone");
    if (e.icone) {
      const im = imagem(e.icone, "", 0, "cx-efeito-ic");
      im.onerror = () => { im.remove(); if (e.texto) semIcone(); else span.classList.remove("cx-com-icone"); };
      span.prepend(im);
    } else semIcone();
    // Cartão no lugar do `title`, no mesmo molde da prévia de artefato. Mouse
    // abre no hover; teclado e toque abrem pelo foco (o toque foca o termo).
    span.tabIndex = 0;
    span.addEventListener("pointerenter", ev => { if (ev.pointerType === "mouse") mostrarPreviaEfeito(span, e); });
    span.addEventListener("pointerleave", ev => { if (ev.pointerType === "mouse" && document.activeElement !== span) esconderPreviaEfeito(); });
    span.addEventListener("focus", () => mostrarPreviaEfeito(span, e));
    span.addEventListener("blur", esconderPreviaEfeito);
  });
}

const previaEfeito = { el: null, alvo: null };

function mostrarPreviaEfeito(alvo, e) {
  if (!previaEfeito.el) {
    const el = document.createElement("div");
    el.id = "efeito-previa"; el.className = "efeito-previa";
    el.setAttribute("role", "tooltip"); el.hidden = true;
    document.body.appendChild(el);
    previaEfeito.el = el;
    // fixo na tela: rolar descolaria o cartão do termo
    addEventListener("scroll", esconderPreviaEfeito, { passive: true, capture: true });
    addEventListener("keydown", ev => { if (ev.key === "Escape") esconderPreviaEfeito(); });
  }
  const el = previaEfeito.el;
  if (previaEfeito.alvo && previaEfeito.alvo !== alvo) previaEfeito.alvo.removeAttribute("aria-describedby");
  previaEfeito.alvo = alvo;
  alvo.setAttribute("aria-describedby", "efeito-previa");

  el.textContent = "";
  el.classList.toggle("debuff", e.tipo === "debuff");
  el.classList.toggle("comum", e.tipo === "comum");
  const topo = document.createElement("div"); topo.className = "efeito-previa-topo";
  if (e.icone) {
    const im = imagem(e.icone, "", 40, "efeito-previa-ic");
    im.loading = "eager";
    im.onerror = () => im.remove();
    topo.appendChild(im);
  }
  const tit = document.createElement("div"); tit.className = "efeito-previa-titulos";
  const nome = document.createElement("b"); nome.textContent = e.nome;
  const tipo = document.createElement("span");
  tipo.textContent = e.tipo === "comum" ? (idioma === "en" ? "Effect" : "Efeito") : e.tipo === "debuff" ? "Debuff" : "Buff";
  tit.append(nome, tipo);
  topo.appendChild(tit);
  el.appendChild(topo);
  if (e.texto) {
    const corpo = document.createElement("div"); corpo.className = "efeito-previa-corpo";
    corpo.textContent = e.texto;
    el.appendChild(corpo);
  }
  el.hidden = false;

  // Acima do termo, centrado nele; sem espaço em cima, embaixo.
  const r = alvo.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, m = 10;
  const x = Math.min(Math.max(m, r.left + r.width / 2 - w / 2), innerWidth - w - m);
  const y = r.top - h - 8 >= m ? r.top - h - 8 : Math.min(r.bottom + 8, innerHeight - h - m);
  el.style.left = Math.round(x) + "px";
  el.style.top = Math.round(Math.max(m, y)) + "px";
}

function esconderPreviaEfeito() {
  if (!previaEfeito.alvo) return;
  previaEfeito.alvo.removeAttribute("aria-describedby");
  previaEfeito.alvo = null;
  previaEfeito.el.hidden = true;
}

/* ---------------- status: a mesma conta que o jogo faz ----------------
   Os quatro status saem dos atributos de acampamento (bra/int/fai/des), não de
   uma tabela pronta: é assim que dá para ligar e desligar despertar, imprint,
   exclusivo e conjunto e ver o número mudar. Conferido contra o catálogo —
   Abigail fechada aqui dá 984/6266/637/117, os mesmos valores do herodata. */
const CHAVES_PADRAO = { nivel: 60, desperto: true, imprint: false,
                        exclusivo: false, setVel: false, setEnfra: false };
let fichaAtual = null;
let chavesStatus = { ...CHAVES_PADRAO };

/* O último degrau da escada de imprint — a escada vem como lista de pares
   [grau, valor] para não depender da ordem das chaves de um objeto JSON. */
function grauSSS(imp) {
  const escada = (imp && imp.graus) || [];
  const ultimo = escada[escada.length - 1];
  return ultimo ? ultimo[1] : 0;
}

function calcularStatus(f, ch) {
  const ac = f.acampamento || {};
  if (!ac.bra) return null;
  const nivel = ch.nivel || 60;
  const raridade = f.raridade || 5;
  const grau = Math.max(Math.ceil(nivel / 10), raridade);
  const bonus = 1 + 0.075 * (grau - 1);

  const m = {
    hp:  Math.floor((50 + 1.4 * ac.int) * (nivel / 3 + 1) * bonus),
    atk: Math.floor(0.6 * ac.bra * (nivel / 6 + 1) * bonus),
    def: Math.floor((30 + 0.3 * ac.fai) * (nivel / 8 + 1) * bonus),
    spd: Math.floor(60 + ac.des / 1.6),
    chc: 0.15, chd: 1.5, eff: 0, efr: 0, dac: 0.03,
  };

  let soma = {};
  const juntar = (t, v) => { if (t) soma[t] = (soma[t] || 0) + (v || 0); };
  const aplicar = () => {
    m.hp  = m.hp  * (1 + (soma.max_hp_rate || 0)) + (soma.max_hp || 0);
    m.atk = m.atk * (1 + (soma.att_rate    || 0)) + (soma.att    || 0);
    m.def = m.def * (1 + (soma.def_rate    || 0)) + (soma.def    || 0);
    m.spd += soma.speed || 0;
    m.eff += soma.acc || 0;   m.efr += soma.res     || 0;
    m.chc += soma.cri || 0;   m.chd += soma.cri_dmg || 0;
    m.dac += soma.coop || 0;
    soma = {};
  };

  // o despertar só conta até o nó liberado pelo nível (um nó a cada 10)
  if (ch.desperto) {
    for (const no of (f.despertar || []).slice(0, Math.floor(nivel / 10))) {
      for (const g of no.ganhos) juntar(g.tipo, g.valor);
    }
  }
  aplicar();

  // os dois conjuntos de velocidade são percentuais sobre a velocidade já
  // despertada, por isso entram depois da primeira rodada
  if (ch.setVel) juntar("speed", 0.25 * m.spd);
  else if (ch.setEnfra) juntar("speed", 0.15 * m.spd);

  const conc = (f.imprints || {}).concentracao;
  if (ch.imprint && conc) juntar(conc.tipo, grauSSS(conc));

  const ee = f.exclusivo;
  if (ch.exclusivo && ee && ee.stat && nivel >= 50 && grau > 4 && ch.desperto) {
    juntar(ee.stat.type, (ee.stat.value || 0) * 2);
  }
  aplicar();

  for (const k of ["hp", "atk", "def", "spd"]) m[k] = Math.floor(m[k]);
  return m;
}

/* Um ícone opcional: some sozinho se o arquivo não existir, em vez de deixar
   o retângulo quebrado do navegador no meio da linha. */
function iconeOpcional(src, alt, lado) {
  if (!src) return null;
  const img = imagem(src, alt || "", lado);
  img.onerror = () => img.remove();
  return img;
}

function desenharStatus(f) {
  const st = calcularStatus(f, chavesStatus) || f.status || {};
  const ic = f.icones || {};
  // separador decimal do idioma: em inglês "23.0%", ao lado de "1,119"
  const pct = v => {
    const s = (Math.round((v || 0) * 1000) / 10).toFixed(1);
    return (idioma === "en" ? s : s.replace(".", ",")) + "%";
  };
  // o quinto item vira a régua percentual; `vira` põe o traço ali
  const linhas = [
    ["att", T("Ataque"), numero(st.atk), false],
    ["def", T("Defesa"), numero(st.def), false],
    ["max_hp", T("Vida"), numero(st.hp), false],
    ["speed", T("Velocidade"), numero(st.spd), true],
    ["cri", T("Chance de Acerto Crítico"), pct(st.chc), false, true],
    ["cri_dmg", T("Dano Crítico"), pct(st.chd), false],
    ["acc", T("Eficácia"), pct(st.eff), false],
    ["res", T("Resistência a Efeitos"), pct(st.efr), false],
    ["coop", T("Chance de Ataque Duplo"), pct(st.dac), false],
  ];
  const box = $("ficha-status");
  box.textContent = "";
  for (const [tipo, rot, val, destaque, vira] of linhas) {
    const d = document.createElement("div");
    d.className = "li" + (destaque ? " destaque" : "") + (vira ? " vira" : "");
    const im = iconeOpcional((ic.stats || {})[tipo], rot, 17);
    if (im) d.append(im);
    const n = document.createElement("span"); n.className = "nm"; n.textContent = rot;
    const v = document.createElement("span"); v.className = "vl"; v.textContent = val;
    d.append(n, v);
    box.appendChild(d);
  }
}

/* As seis estrelas seguem a regra do jogo: acesas até a raridade, douradas
   até o nó de despertar que o nível liberou, apagadas no resto. */
function desenharEstrelas(f) {
  const box = $("ficha-estrelas");
  box.textContent = "";
  const ic = f.icones || {};
  const acesas = Math.max(Math.ceil(chavesStatus.nivel / 10), f.raridade || 1);
  const douradas = chavesStatus.desperto ? Math.floor(chavesStatus.nivel / 10) : 0;
  for (let i = 0; i < 6; i++) {
    const src = i < acesas ? (i < douradas ? ic.estrela_desperta : ic.estrela) : ic.estrela_vazia;
    const im = iconeOpcional(src, "", 21);
    if (im) box.appendChild(im);
  }
}

function desenharChaves(f) {
  const box = $("ficha-chaves");
  box.textContent = "";
  desenharEstrelas(f);

  const cxNivel = $("ficha-nivel");
  const temConta = !!(f.acampamento || {}).bra;
  cxNivel.hidden = !temConta;
  if (temConta) {
    cxNivel.textContent = "";
    const cab = document.createElement("div"); cab.className = "cab";
    const rot = document.createElement("span"); rot.textContent = T("Nível");
    const val = document.createElement("b"); val.textContent = chavesStatus.nivel;
    cab.append(rot, val);

    // o input fica invisível por cima só para arrastar e receber teclado; o
    // que se vê é o trilho, o preenchimento e o botão desenhados embaixo
    const caixa = document.createElement("div"); caixa.className = "cx-slider";
    const range = document.createElement("input");
    range.type = "range"; range.min = "1"; range.max = "60"; range.step = "1";
    range.value = chavesStatus.nivel;
    range.setAttribute("aria-label", T("Nível"));
    const trilho = document.createElement("div"); trilho.className = "trilho";
    const cheio = document.createElement("div"); cheio.className = "cheio";
    trilho.appendChild(cheio);
    const botao = document.createElement("div"); botao.className = "botao";
    botao.appendChild(Object.assign(document.createElement("i"), { className: "ponto" }));

    const posicionar = () => {
      const pct = (chavesStatus.nivel - 1) / 59 * 100;
      cheio.style.width = pct + "%";
      botao.style.left = pct + "%";
    };
    posicionar();

    range.oninput = () => {
      chavesStatus.nivel = Number(range.value);
      val.textContent = chavesStatus.nivel;
      posicionar();
      desenharEstrelas(f);
      desenharStatus(f);
    };
    caixa.append(range, trilho, botao);
    cxNivel.append(cab, caixa);
  }
  if (!temConta) return;   // sem os atributos de acampamento não há o que ligar

  const conc = (f.imprints || {}).concentracao;
  const ee = f.exclusivo;
  const opcoes = [
    ["desperto", T("Desperto"), "", (f.despertar || []).length > 0],
    ["imprint", T("Imprint próprio (SSS)"),
     conc ? valorDeAtributo(conc.tipo, grauSSS(conc)) : "", !!conc],
    ["exclusivo", T("Exclusivo equipado"),
     ee && ee.stat ? valorDeAtributo(ee.stat.type, (ee.stat.value || 0) * 2) : "", !!ee],
    ["setEnfra", T("Conjunto Enfraquecer"), "+15%", true],
    ["setVel", T("Conjunto Velocidade"), "+25%", true],
  ];

  for (const [chave, rotulo, extra, mostrar] of opcoes) {
    if (!mostrar) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cx-chave";
    b.setAttribute("aria-pressed", String(!!chavesStatus[chave]));
    const marca = document.createElement("i");
    const txt = document.createElement("span");
    txt.textContent = rotulo;
    b.append(marca, txt);
    if (extra) {
      const e = document.createElement("span");
      e.className = "extra"; e.textContent = extra;
      b.appendChild(e);
    }
    b.onclick = () => {
      // os dois conjuntos de velocidade não somam no jogo: ligar um desliga o outro
      if (chave === "setVel" && !chavesStatus.setVel) chavesStatus.setEnfra = false;
      if (chave === "setEnfra" && !chavesStatus.setEnfra) chavesStatus.setVel = false;
      chavesStatus[chave] = !chavesStatus[chave];
      desenharChaves(f);
      desenharStatus(f);
    };
    box.appendChild(b);
  }
}

function desenharImprints(f) {
  const box = $("ficha-imprints");
  box.textContent = "";
  const imp = f.imprints || {};
  const ic = f.icones || {};
  const blocos = [
    [T("Liberação"), T("vale para o time"), ic.formacao, imp.liberacao],
    [T("Concentração"), T("vale só para ele"), ic.concentracao, imp.concentracao],
  ];
  let algum = false;
  for (const [rot, obs, icone, dado] of blocos) {
    if (!dado) continue;
    algum = true;
    const d = document.createElement("div"); d.className = "cx-imprint";

    // cabeçalho: o losango da formação, o atributo que o imprint dá e para
    // quem ele vale — sem isso "Liberação" e "Concentração" viram sinônimos
    const marca = document.createElement("div"); marca.className = "marca";
    const im = iconeOpcional(icone, rot, 38);
    if (im) marca.appendChild(im);
    const texto = document.createElement("div"); texto.className = "texto";
    const alvo = document.createElement("div"); alvo.className = "alvo";
    alvo.textContent = T(ATRIBUTO_PT[dado.tipo] || dado.tipo);
    const ob = document.createElement("div"); ob.className = "obs";
    ob.textContent = `${rot} · ${obs}`;
    texto.append(alvo, ob);
    marca.appendChild(texto);
    d.appendChild(marca);

    const graus = document.createElement("div"); graus.className = "cx-graus";
    const escada = dado.graus || [];
    // A quantidade de graus varia com a raridade: 5★ tem cinco (B a SSS), 3★
    // tem sete (D a SSS). Tudo numa linha só: quebrar em duas deixava a segunda
    // com três células e um buraco ao lado, e o bloco parecia torto. A largura
    // disponível comporta as sete desde que a ficha use a largura do cartão.
    graus.style.gridTemplateColumns = `repeat(${escada.length}, minmax(0, 1fr))`;
    escada.forEach(([g, valor], i) => {
      const l = document.createElement("div");
      const alto = i >= escada.length - 3;
      l.className = "cx-grau " + (alto ? "alto" : "baixo") +
                    (i === escada.length - 1 ? " maximo" : "");
      // a letra colorida do jogo é uma imagem; o texto entra só se ela faltar,
      // senão o grau apareceria duas vezes na mesma linha
      const gg = document.createElement("span"); gg.className = "g"; gg.textContent = g;
      const letra = iconeOpcional((ic.graus || {})[g], g, 0);
      if (letra) {
        letra.removeAttribute("width"); letra.removeAttribute("height");
        letra.onerror = () => { letra.remove(); l.prepend(gg); };
        l.appendChild(letra);
      } else {
        l.appendChild(gg);
      }
      const vv = document.createElement("span"); vv.className = "v";
      vv.textContent = valorDeAtributo(dado.tipo, valor);
      l.append(vv);
      graus.appendChild(l);
    });
    d.appendChild(graus);
    box.appendChild(d);
  }
  $("ficha-caixa-imprints").hidden = !algum;
}

/* `manter` vem do redesenho por troca de idioma: o mesmo herói, só que com o
   texto no outro idioma — o nível do slider e os interruptores que o usuário
   mexeu continuam valendo. Abrir um herói (outro ou o mesmo) recomeça do padrão. */
let chavesDoHeroi = null;
function desenharFicha(ficha, manter = false) {
  const bloco = $("ficha");
  if (!ficha) {
    bloco.classList.add("oculto");
    for (const id of ["habilidades", "exclusivo", "despertar"]) $(id).classList.add("oculto");
    return;
  }
  if (!manter || chavesDoHeroi !== atual) chavesStatus = { ...CHAVES_PADRAO };
  chavesDoHeroi = atual;
  fichaAtual = ficha;
  // sem status nem atributos de acampamento (Mei Lin, hoje) não há o que pôr
  // no quadro de status, mas habilidades, exclusivo e despertar podem existir
  if (!Object.keys(ficha.status || {}).length && !(ficha.acampamento || {}).bra) {
    bloco.classList.add("oculto");
    desenharHabilidades(ficha);
    desenharExclusivo(ficha);
    desenharDespertar(ficha);
    return;
  }
  bloco.classList.remove("oculto");

  const selos = $("ficha-selos");
  selos.textContent = "";
  const selo = (rot, valor, cor, iconeUrl, classe) => {
    const s = document.createElement("span"); s.className = "selo-ficha" + (classe ? " " + classe : "");
    if (iconeUrl) {
      const img = document.createElement("img");
      img.className = "chip-icone-el";
      img.src = iconeUrl;
      img.alt = "";
      img.style.marginRight = "5px";
      s.appendChild(img);
    } else if (cor) {
      const p = document.createElement("i"); p.className = "ponto";
      p.style.background = cor; s.appendChild(p);
    }
    s.append(`${T(rot)} `);
    const b = document.createElement("b"); b.textContent = valor;
    s.appendChild(b);
    selos.appendChild(s);
  };
  if (ficha.elemento) selo("Elemento", (idioma === "en" ? ELEMENTO_EN[ficha.elemento] : ELEMENTO_NOME[ficha.elemento]) || ficha.elemento,
                           ELEMENTO_COR[ficha.elemento], ELEMENTO_ICONE ? ELEMENTO_ICONE[ficha.elemento] : null);
  if (ficha.papel) selo("Classe", (idioma === "en" ? PAPEL_EN[ficha.papel] : PAPEL_PT[ficha.papel]) || ficha.papel);
  if (ficha.raridade) selo("Raridade", "★".repeat(ficha.raridade));
  if (ficha.zodiaco) selo("Signo", (idioma === "en" ? ZODIACO_EN[ficha.zodiaco] : ZODIACO_PT[ficha.zodiaco]) || ficha.zodiaco);
  // Em pt o título é o nome oficial em português e o selo traz o inglês, que é
  // por onde se acham guias, vídeos e tier lists de fora. Em en não há selo: o
  // título já é esse nome, e o português não ajuda quem lê em inglês. Herói com
  // o mesmo nome nos dois idiomas (a maioria) fica sem selo — repetir o título
  // não informa. A classe segue `selo-nome-pt` porque é ela que o builds.css
  // esconde dentro de "Status e imprint": o selo só aparece no dossiê do topo,
  // para onde o builds.js o copia.
  if (idioma !== "en" && atual) {
    // o catálogo em memória pode ser de antes de a tradução chegar; a ficha,
    // pedida agora, não
    const tituloPt = nomeHeroi(atual) !== atual ? nomeHeroi(atual) : (ficha.nome_pt || atual);
    $("titulo").textContent = tituloPt;
    if (tituloPt !== atual) selo("Nome em inglês", atual, null, null, "selo-nome-pt");
  }

  desenharChaves(ficha);
  desenharStatus(ficha);
  desenharImprints(ficha);
  desenharHabilidades(ficha);
  desenharExclusivo(ficha);
  desenharDespertar(ficha);
}

/* ---------------- habilidades ----------------
   O texto muda com o aprimoramento. Cada {{variable}} tem uma lista de
   incrementos: o valor mostrado é a soma dos degraus já aplicados — só o
   primeiro item sem aprimoramento, a lista inteira no máximo. É a mesma conta
   do jogo, e por isso o botão começa em "com aprimoramento": é o número que
   interessa a quem já subiu a habilidade. */
let aprimorado = true;

function valoresDaSkill(valores, cheio) {
  return (valores || []).map(lista => {
    if (!Array.isArray(lista)) return lista;
    if (!cheio) return lista[0];
    return lista.reduce((a, b) => a + (b || 0), 0);
  });
}

function recargaDaSkill(h, cheio) {
  let recarga = h.recarga || 0;
  if (cheio && recarga) {
    for (const m of h.aprimoramentos || []) {
      if (m.campo === "enh_sk_cooldown") recarga += m.valor || 0;
    }
  }
  return recarga;
}

function desenharHabilidades(f) {
  esconderPreviaEfeito();   // os termos vão ser recriados: o cartão aberto ficaria órfão
  const bloco = $("habilidades");
  const lista = f.habilidades || [];
  if (!lista.length) { bloco.classList.add("oculto"); return; }
  bloco.classList.remove("oculto");
  $("hab-sub").textContent = aprimorado
    ? T("valores no aprimoramento máximo")
    : T("valores sem aprimoramento");

  const ic = f.icones || {};
  const box = $("hab-lista");
  box.textContent = "";

  lista.forEach((h, i) => {
    const cartao = document.createElement("div"); cartao.className = "cx-skill";
    const recarga = recargaDaSkill(h, aprimorado);

    const cab = document.createElement("div"); cab.className = "cab";
    const moldura = document.createElement("div"); moldura.className = "cx-moldura";
    const img = iconeOpcional(h.icone, h.nome, 0);
    if (img) { img.removeAttribute("width"); img.removeAttribute("height"); moldura.appendChild(img); }
    cab.appendChild(moldura);

    const tit = document.createElement("div"); tit.className = "tit";
    const h4 = document.createElement("h4");
    h4.textContent = h.nome || `${T("Habilidade")} ${i + 1}`;
    tit.appendChild(h4);
    if (h.alma_ganha) {
      const sb = document.createElement("div"); sb.className = "sob";
      const im = iconeOpcional(ic.alma, "", 13);
      if (im) sb.appendChild(im);
      sb.append(`${T("Ganha")} ${h.alma_ganha} ${h.alma_ganha > 1 ? T("almas") : T("alma")}`);
      tit.appendChild(sb);
    }
    cab.appendChild(tit);

    const dir = document.createElement("div"); dir.className = "dir";
    if (h.passiva) {
      const s = document.createElement("span");
      s.className = "cx-selo passiva"; s.textContent = T("Passiva");
      dir.appendChild(s);
    }
    if (recarga) {
      const s = document.createElement("span"); s.className = "cx-selo";
      const im = iconeOpcional(ic.recarga, "", 12);
      if (im) s.appendChild(im);
      s.append(`${recarga} ${recarga > 1 ? T("turnos") : T("turno")}`);
      dir.appendChild(s);
    }
    if (dir.children.length) cab.appendChild(dir);
    cartao.appendChild(cab);

    const selos = [...(h.efeitos || []), ...(h.buff || []), ...(h.debuff || [])];
    if (selos.length) {
      const cx = document.createElement("div"); cx.className = "cx-icones";
      for (const s of selos) {
        if (s.icone) {
          const im = imagem(s.icone, s.nome, 24);
          im.title = s.texto ? `${s.nome} — ${s.texto}` : s.nome;
          im.onerror = () => im.remove();
          cx.appendChild(im);
        } else {
          const t = document.createElement("span"); t.className = "txt";
          t.textContent = s.nome; t.title = s.texto || "";
          cx.appendChild(t);
        }
      }
      cartao.appendChild(cx);
    }

    if ((h.aprimoramentos || []).length) {
      const grupo = document.createElement("div"); grupo.className = "cx-apri";
      grupo.setAttribute("role", "group");
      grupo.setAttribute("aria-label", T("Aprimoramento"));
      for (const [ligado, rotulo] of [[true, T("Com aprimoramento")], [false, T("Sem")]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = rotulo;
        b.setAttribute("aria-pressed", String(aprimorado === ligado));
        b.onclick = () => {
          if (aprimorado === ligado) return;
          aprimorado = ligado;
          desenharHabilidades(f);   // o botão vale para todas as habilidades
        };
        grupo.appendChild(b);
      }
      cartao.appendChild(grupo);
    }

    const txt = document.createElement("div"); txt.className = "texto";
    txt.append(textoDoJogo(h.texto, valoresDaSkill(h.valores, aprimorado), false, h.efeitos_texto));
    cartao.appendChild(txt);

    if (h.alma_queima && h.alma_texto) {
      const al = document.createElement("div"); al.className = "alma";
      const r = document.createElement("div"); r.className = "rot";
      const im = iconeOpcional(ic.alma, "", 13);
      if (im) r.appendChild(im);
      r.append(`${T("Queima de alma")} (${h.alma_custo})`);
      const t = document.createElement("div");
      t.append(textoDoJogo(h.alma_texto, valoresDaSkill(h.valores, aprimorado), false, h.efeitos_alma));
      al.append(r, t);
      cartao.appendChild(al);
    }

    const degraus = h.aprimoramentos || [];
    if (degraus.length) {
      const g = document.createElement("details"); g.className = "cx-gaveta";
      const su = document.createElement("summary");
      su.textContent = `${T("Aprimoramentos")} (${degraus.length})`;
      const dentro = document.createElement("div"); dentro.className = "dentro";
      const lista2 = document.createElement("div"); lista2.className = "cx-degraus";
      for (const d of degraus) {
        const l = document.createElement("div"); l.className = "cx-degrau";
        const n = document.createElement("span"); n.className = "n"; n.textContent = "+" + d.grau;
        const t = document.createElement("span"); t.className = "g";
        t.textContent = rotuloDeMelhoria(d);
        l.append(n, t);
        if ((d.custos || []).length) {
          const c = document.createElement("span"); c.className = "custos";
          for (const x of d.custos) {
            const un = document.createElement("span"); un.className = "cx-custo";
            const im = iconeOpcional(x.icone, x.nome, 20);
            if (im) { im.title = x.nome; un.appendChild(im); }
            un.append(numero(x.quantidade));
            c.appendChild(un);
          }
          l.appendChild(c);
        }
        lista2.appendChild(l);
      }
      dentro.appendChild(lista2);
      g.append(su, dentro);
      cartao.appendChild(g);
    }

    if (h.multiplicadores) {
      const g = document.createElement("details"); g.className = "cx-gaveta";
      const su = document.createElement("summary"); su.textContent = T("Multiplicadores");
      const dentro = document.createElement("div"); dentro.className = "dentro";
      const pre = document.createElement("pre"); pre.textContent = h.multiplicadores;
      dentro.appendChild(pre);
      g.append(su, dentro);
      cartao.appendChild(g);
    }

    box.appendChild(cartao);
  });
  window.buildsPremium?.habilidades();
}

const MELHORIAS_PT = {
  "damage dealt": "de dano causado",
  "effect chance": "de chance do efeito",
  "turn cooldown": "de recarga",
  "barrier strength": "de força da barreira",
  "barrier strength at the start of battle": "de barreira no início da batalha",
  "healing": "de cura",
  "healing / Combat Readiness": "de cura / Prontidão de Combate",
  "healing reduction": "de redução de cura",
  "max Health": "de Vida máxima",
  "reflected damage": "de dano refletido",
  "stat increase": "de aumento de atributo",
  "stun chance": "de chance de Atordoamento",
  "trigger chance": "de chance de ativação",
  "activation chance": "de chance de ativação",
  "additional damage reduction": "de redução de dano adicional",
  "all stats": "de todos os atributos",
  "buff dispel chance": "de chance de dissipar buff",
  "burn effect chance": "de chance de Queimadura",
  "chance of inflicting bleeding": "de chance de Sangramento",
  "counterattack chance": "de chance de contra-ataque",
  "damage dealt by Automatic Fire": "de dano de Fogo Automático",
  "damage dealt by Brawl and Rock Smash": "de dano de Briga e Quebra-Rocha",
  "damage dealt by Dragon Flame": "de dano de Chama do Dragão",
  "damage dealt by Falling Strike and Get Lost!": "de dano de Golpe Descendente e Suma!",
  "damage dealt by Rush": "de dano de Investida",
  "damage dealt by additional skill": "de dano da habilidade adicional",
  "damage received": "de dano recebido",
  "damage received in ally's place": "de dano recebido no lugar do aliado",
  "damage received limit": "de limite de dano recebido",
  "damage reduction for all allies except for the caster": "de redução de dano para os aliados",
  "damage sharing": "de divisão de dano",
  "decrease Defense chance": "de chance de reduzir Defesa",
  "dispel chance": "de chance de dissipar",
  "dispel debuff effect chance": "de chance de remover debuff",
  "effect chance of Flame Friction": "de chance do efeito de Atrito das Chamas",
  "Attack": "de Ataque",
  "Attack increase": "de aumento de Ataque",
  "Combat Readiness": "de Prontidão de Combate",
  "Combat Readiness decrease": "de perda de Prontidão de Combate",
  "Combat Readiness increase": "de ganho de Prontidão de Combate",
  "Critical Hit Chance": "de Chance de Acerto Crítico",
  "Critical Hit Resistance": "de Resistência a Crítico",
  "Critical Hit Resistance, Penetration Resistance": "de Resistência a Crítico e a Penetração",
  "Defense": "de Defesa",
  "Defense increase when attacked": "de Defesa ao ser atacado",
  "Defense penetration": "de penetração de Defesa",
  "Dual Attack chance": "de chance de Ataque Duplo",
  "Effect Resistance": "de Resistência a Efeitos",
  "Effectiveness": "de Eficácia",
  "Evasion": "de Evasão",
  "Evasion Chance": "de Chance de Evasão",
  "Fighting Spirit Consumed": "de Espírito de Luta consumido",
  "Fighting Spirit acquired": "de Espírito de Luta ganho",
  "Fighting Spirit at the start of the first battle": "de Espírito de Luta no início da batalha",
  "Focus at the start of the first battle": "de Foco no início da batalha",
  "Gambit effect chance": "de chance do efeito Gambito",
  "Healing relative to damage dealt": "de cura proporcional ao dano causado",
  "Health recovered when revived": "de Vida ao reviver",
  "Hit Chance": "de Chance de Acerto",
  "Penetration Resistance": "de Resistência a Penetração",
  "Soul acquired": "de alma ganha",
  "Speed": "de Velocidade",
  "Speed and Attack": "de Velocidade e Ataque",
  "Target's Combat Readiness": "de Prontidão de Combate do alvo",
};

/* "+5% de dano" e "-1 turno de recarga" chegam como {valor, nome}; a diferença
   entre os dois é o sinal e a grandeza do valor, não um campo à parte. */
function rotuloDeMelhoria(m) {
  const v = m.valor || 0;
  const nomeRaw = (m.nome || "").trim();
  const nome = (idioma !== "en" && MELHORIAS_PT[nomeRaw]) ? MELHORIAS_PT[nomeRaw] : nomeRaw;

  if (nomeRaw.toLowerCase() === "turn cooldown") {
    return idioma === "en"
      ? `${v > 0 ? "+" : ""}${v} turn cooldown`
      : `${v > 0 ? "+" : ""}${v} ${Math.abs(v) === 1 ? "turno" : "turnos"} de recarga`;
  }

  const txt = Math.abs(v) < 1 ? `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`
                              : `${v > 0 ? "+" : ""}${v}`;
  return `${txt} ${nome}`.trim();
}

/* ---------------- equipamento exclusivo ---------------- */
function desenharExclusivo(f) {
  const bloco = $("exclusivo");
  const ee = f.exclusivo;
  if (!ee) { bloco.classList.add("oculto"); return; }
  bloco.classList.remove("oculto");
  const ic = f.icones || {};

  const box = $("exc-corpo");
  box.textContent = "";
  const moldura = document.createElement("div"); moldura.className = "cx-moldura";
  const img = iconeOpcional(ee.icone, ee.nome, 0);
  if (img) { img.removeAttribute("width"); img.removeAttribute("height"); moldura.appendChild(img); }
  box.appendChild(moldura);

  const dir = document.createElement("div");
  // Exclusivo sem nome na fonte e fora da lista do servidor: fica o título
  // genérico em vez de um vazio.
  const nm = document.createElement("div"); nm.className = "nome"; nm.textContent = ee.nome || T("Equipamento exclusivo");
  dir.appendChild(nm);

  if (ee.stat && ee.stat.type) {
    const st = document.createElement("div"); st.className = "stat";
    const im = iconeOpcional((ic.stats || {})[ee.stat.type], "", 16);
    if (im) st.appendChild(im);
    const base = ee.stat.value || 0;
    st.append(T(ATRIBUTO_PT[ee.stat.type] || ee.stat.type) + " ");
    const faixa = document.createElement("span"); faixa.className = "faixa";
    faixa.textContent = valorDeAtributo(ee.stat.type, base) + " → ";
    const alvo = document.createElement("b");
    alvo.textContent = valorDeAtributo(ee.stat.type, base * 2);
    st.append(faixa, alvo);
    dir.appendChild(st);
  }
  if (ee.texto) {
    const hi = document.createElement("div"); hi.className = "historia"; hi.textContent = ee.texto;
    dir.appendChild(hi);
  }
  if ((ee.efeitos || []).length) {
    // Um cartão por efeito, lado a lado, cada um encabeçado pela habilidade
    // que ele altera — com o ícone e o nome dela, não só "Habilidade 3". O
    // efeito só faz sentido junto da habilidade a que se refere, e ficar
    // procurando qual é a 3 na seção de cima é trabalho à toa.
    const lista = document.createElement("div"); lista.className = "cx-ee-efeitos";
    for (const e of ee.efeitos) {
      const alvo = (f.habilidades || [])[(e.skill || 0) - 1];
      const cartao = document.createElement("div"); cartao.className = "cx-ee-efeito";

      const cab = document.createElement("div"); cab.className = "cab";
      const im = iconeOpcional(alvo && alvo.icone, alvo && alvo.nome, 38);
      if (im) {
        const moldura = document.createElement("div");
        moldura.className = "cx-moldura peq";
        im.removeAttribute("width"); im.removeAttribute("height");
        moldura.appendChild(im);
        cab.appendChild(moldura);
      }
      const tit = document.createElement("div"); tit.className = "tit";
      const nm = document.createElement("div"); nm.className = "nm";
      nm.textContent = (alvo && alvo.nome) || T("Efeito");
      const q = document.createElement("div"); q.className = "qual";
      q.textContent = e.skill ? `${T("Habilidade")} ${e.skill}` : "";
      tit.append(nm, q);
      cab.appendChild(tit);
      cartao.appendChild(cab);

      const t = document.createElement("div"); t.className = "txt";
      t.append(textoDoJogo(e.texto, e.valores));
      cartao.appendChild(t);
      lista.appendChild(cartao);
    }
    dir.appendChild(lista);
  }
  box.appendChild(dir);
}

/* ---------------- despertar ---------------- */
function desenharDespertar(f) {
  const bloco = $("despertar");
  const nos = f.despertar || [];
  if (!nos.length) { bloco.classList.add("oculto"); return; }
  bloco.classList.remove("oculto");
  $("desp-sub").textContent = idioma === "en"
    ? `${nos.length} nodes — class and zodiac determine each one`
    : `${nos.length} nós — classe e signo definem o que cai em cada um`;

  const box = $("desp-lista");
  box.textContent = "";
  const total = new Map();

  for (const no of nos) {
    const d = document.createElement("div");
    d.className = "cx-no" + (no.sobe_habilidade ? " skill" : "");
    const r = document.createElement("div"); r.className = "rot";
    r.textContent = idioma === "en"
      ? `Node ${no.no}${no.sobe_habilidade ? " · skill upgrade" : ""}`
      : `Nó ${no.no}${no.sobe_habilidade ? " · sobe habilidade" : ""}`;
    d.appendChild(r);

    const g = document.createElement("div"); g.className = "cx-ganhos";
    for (const x of no.ganhos) {
      const l = document.createElement("div");
      const b = document.createElement("b");
      b.textContent = valorDeAtributo(x.tipo, x.valor);
      l.append(b, " ", T(ATRIBUTO_PT[x.tipo] || x.tipo));
      g.appendChild(l);
    }
    d.appendChild(g);

    const c = document.createElement("div"); c.className = "cx-custos";
    for (const x of no.custos) {
      const un = document.createElement("div"); un.className = "cx-custo";
      const im = imagem(x.icone, x.nome, 26);
      im.title = x.nome;
      im.onerror = () => im.remove();
      un.append(im, `x${x.quantidade}`);
      c.appendChild(un);

      const t = total.get(x.nome) || { icone: x.icone, n: 0 };
      t.n += x.quantidade;
      total.set(x.nome, t);
    }
    d.appendChild(c);
    box.appendChild(d);
  }

  const rod = $("desp-total");
  rod.textContent = "";
  if (total.size) {
    const rot = document.createElement("div");
    rot.style.cssText = "font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--ink-3);margin-bottom:8px";
    rot.textContent = T("Total dos seis nós");
    const linha = document.createElement("div"); linha.className = "cx-custos";
    linha.style.cssText = "margin-top:0;padding-top:0;border-top:none";
    for (const [nome, t] of total) {
      const un = document.createElement("div"); un.className = "cx-custo";
      const im = imagem(t.icone, nome, 26);
      im.title = nome;
      im.onerror = () => im.remove();
      un.append(im, `x${t.n}`);
      linha.appendChild(un);
    }
    rod.append(rot, linha);
  }
}

/* `manter` (só o redesenho por troca de idioma usa): o mesmo herói volta com
   o filtro de set/artefato e os interruptores da ficha como estavam. */
async function abrirHeroi(nome, suave = false, manter = false) {
  const pedido = ++heroiPedido;
  manter = manter && atual === nome;
  // `manter` é a mesma ficha sendo redesenhada (troca de idioma), não uma
  // nova visita a ela
  if (!manter) contarAberturaDeHeroi("personagens", nome);
  // saindo do catálogo à vista: guarda onde a pessoa estava nele
  if (!manter && guia === "personagens" && !atual && !$("painel-personagens").classList.contains("oculto")) {
    guardarPosicaoDaLista("personagens");
  }
  // a ponte do herói anterior não fica à vista enquanto o novo carrega
  if (!manter) $("ir-samuh").hidden = true;
  const filtroAntes = manter ? { set: filtroSet, art: filtroArtefato } : null;
  // quem chega de outra aba (link direto, F5, tela inicial) vai ver a ficha, não
  // o catálogo: os ~390 cartões só são montados quando a pessoa voltar a ele
  fichaEmAbertura = true;
  try { trocarGuia("personagens", true); } finally { fichaEmAbertura = false; }
  atual = nome;
  guia = "personagens";
  for (const b of document.querySelectorAll(".guia")) b.setAttribute("aria-pressed", String(b.dataset.g === "personagens"));
  filtroSet = null; filtroArtefato = null;
  filtroGeracao++;   // uma resposta de builds pedida antes não vale mais
  fecharMenu();
  $("boas-vindas").classList.add("oculto");
  $("painel-personagens").classList.add("oculto");
  sincronizarImagensDeGrade();
  $("lateral-jogador").classList.add("oculto");
  $("painel-jogador").classList.add("oculto");
  $("lateral-notas").classList.add("oculto");
  $("painel-notas").classList.add("oculto");
  $("detalhe").classList.remove("oculto");
  $("limpar-filtro-topo").classList.add("oculto");
  // só o título muda de idioma; `nome` (inglês) segue como a chave de tudo daqui
  // para baixo — cache, rota da API, endereço e o módulo de builds
  $("titulo").textContent = nomeHeroi(nome);
  window.buildsPremium?.iniciar(nome, idioma);
  if (!suave) {
    $("amostra").textContent = T("carregando…");
    $("card-portrait").style.display = "none";
    destaqueArtPadrao = null; destaqueSetPadrao = null;
    atualizarDestaque();
    $("card-linhas").textContent = "";
    for (const id of ["ficha", "habilidades", "exclusivo", "despertar"]) {
      $(id).classList.add("oculto");
    }
  }
  gravarEndereco();

    // Cache em Memória: se já visitado recentemente, renderiza imediatamente
  const chaveCache = `${nome}_${idioma}`;
  const agora = Date.now();
  let dados;

  if (cacheHeroiDetalhe.has(chaveCache) && (agora - cacheHeroiDetalhe.get(chaveCache).timestamp < CACHE_TTL_MS)) {
    dados = cacheHeroiDetalhe.get(chaveCache).dados;
  } else {
    mostrarSkeletonHeroi();
    try {
      dados = await buscarJSON(`/api/heroi/${encodeURIComponent(nome)}${paramIdioma(false)}`);
      cacheHeroiDetalhe.set(chaveCache, { dados, timestamp: Date.now() });
    } catch {
      if (pedido !== heroiPedido || atual !== nome) return;
      $("amostra").textContent = T("fonte indisponível");
      avisoComRetry($("card-linhas"),
        idioma === "en" ? "Could not load this hero." : "Não foi possível carregar este personagem.",
        () => abrirHeroi(nome));
      return;
    }
  }
  if (nome !== atual || pedido !== heroiPedido) return;

  const efetivo = dados.efetivo;
  const card = dados.card || {};

  $("selo-curadoria").classList.toggle("oculto", !(dados.edicao && Object.keys(dados.edicao).length));

  if (!window.buildsPremium && dados.portrait_url) {
    const img = $("card-portrait");
    img.src = dados.portrait_url;
    img.alt = nomeHeroi(nome);
    img.onerror = () => { img.style.display = "none"; };
    img.style.display = "block";
  }

  destaqueArtPadrao = card.featured_artifact || null;
  destaqueSetPadrao = card.featured_set || null;
  atualizarDestaque();
  desenharFicha(dados.ficha, manter);

  // ponte para a ficha do Samuh, quando ele tem o herói equipado
  const irSamuh = $("ir-samuh");
  irSamuh.href = urlDaRota("#samuh/" + encodeURIComponent(nome));
  irSamuh.hidden = !dados.samuh;

  efetivoAtual = efetivo;
  amostraOriginal = !efetivo
    ? (dados.falha_ao_buscar ? T("fonte indisponível") : T("sem dados de build"))
    : (efetivo.sample_size
        ? (idioma === "en"
            ? `${efetivo.sample_size.toLocaleString("en-US")} builds analyzed`
            : `${efetivo.sample_size.toLocaleString("pt-BR")} builds analisadas`)
        : T("curadoria manual"));
  $("amostra").textContent = amostraOriginal;

  // as linhas de sets/artefatos vêm sempre do automático (dados.card já foi
  // montado assim no backend): é o único dado que dá pra filtrar de verdade.
  montarCardLinhas(card, efetivo, !!dados.falha_ao_buscar);
  // os chips foram recriados: o filtro de antes é reencontrado pelo conteúdo
  // (os objetos da resposta nova são outros)
  if (filtroAntes && (filtroAntes.set || filtroAntes.art)) {
    const fpSet = filtroAntes.set ? fingerprintPares(filtroAntes.set.pieces_by_set) : null;
    filtroSet = fpSet === null ? null
      : (chipsSetEls.find(c => fingerprintPares(c.item.pieces_by_set) === fpSet) || {}).item || null;
    filtroArtefato = filtroAntes.art
      ? (chipsArtEls.find(c => c.item.code === filtroAntes.art.code) || {}).item || null
      : null;
    atualizarSelecaoChips(chipsSetEls, filtroSet);
    atualizarSelecaoChips(chipsArtEls, filtroArtefato);
    atualizarDestaque();
    aplicarFiltro();
  }
  window.buildsPremium?.renderizar(dados, nome, idioma);
}

/* Volta do detalhe do herói para o catálogo. Vira função porque a restauração
   de histórico precisa do mesmo passo: `trocarGuia("personagens")` sai cedo
   quando a aba já é essa, então voltar de #personagem/X para #personagens
   deixava o detalhe na tela. */
function mostrarCatalogo() {
  window.buildsPremium?.sair();
  atual = null;
  $("detalhe").classList.add("oculto");
  $("painel-personagens").classList.remove("oculto");
  sincronizarImagensDeGrade();
  desenharLista();
  voltarPosicaoDaLista("personagens");
  gravarEndereco();
}

$("voltar").onclick = mostrarCatalogo;
$("ir-samuh").addEventListener("click", e => {
  if (!cliqueSimples(e) || !atual) return;
  e.preventDefault();
  irParaRota("#samuh/" + encodeURIComponent(atual));
});

/* ---------------- estado do bot ---------------- */
/* Quem chama normalmente é o pulso de presença (carga inicial lá embaixo), que
   já traz este mesmo JSON na resposta. O GET próprio ficou só como reserva:
   servidor antigo devolve 204 sem corpo ao pulso, e o JS novo pode chegar ao
   visitante antes do servidor novo durante a publicação. */
async function atualizarStatus() {
  if (document.hidden) return;
  let s;
  try { s = await fetch("/api/status").then(r => r.json()); } catch { return; }
  pintarStatus(s);
}

/* O JSON de /api/status sempre traz `online`; é isso que separa a resposta do
   pulso novo de um 204, de um erro em JSON ou de qualquer outra coisa. */
function ehStatusDoBot(s) {
  return !!s && typeof s === "object" && "online" in s;
}

function pintarStatus(s) {
  if (!ehStatusDoBot(s)) return;
  const box = $("status");
  box.className = "status " + (s.online ? "on" : "off");
  const servidores = s.servidores != null
    ? (idioma === "en"
        ? `<b>${s.servidores.toLocaleString("en-US")}</b> server${s.servidores === 1 ? "" : "s"}`
        : `<b>${s.servidores.toLocaleString("pt-BR")}</b> servidor${s.servidores === 1 ? "" : "es"}`)
    : (idioma === "en" ? "servers: —" : "servidores: —");
  $("status-txt").innerHTML = s.online ? `Bot online · ${servidores}` : `Bot offline · ${servidores}`;
  box.title = s.online
    ? (idioma === "en" ? "The bot is running." : "O bot está rodando.")
    : (idioma === "en" ? "The bot is currently not running." : "O bot não está rodando no momento.");
}

/* ---------------- compartilhado com as partes sob demanda ----------------
   Estado e utilidades das abas Jogador, Notas, Explorador e Artefatos que o
   núcleo lê antes de a parte da aba chegar (endereço na URL, troca de
   idioma) ou que mais de uma parte usa. O resto de cada aba mora em
   public-<aba>.js. */
let jog = null;
let jogNome = "";
let jogServidor = "";

const RANKS_PT = {
  legend: "Legend", emperor: "Emperor", warlord: "Warlord",
  champion: "Champion", challenger: "Challenger",
  master: "Master", gold: "Gold", silver: "Silver", bronze: "Bronze",
};

function pct(v) { return (v == null ? 0 : v).toFixed(1) + "%"; }
function taxa(vitorias, total) { return total ? (vitorias / total) * 100 : 0; }
function numero(v) { return (v || 0).toLocaleString(idioma === "en" ? "en-US" : "pt-BR"); }

/* A mensagem fica guardada como função: a troca de idioma refaz o texto no
   idioma novo e mantém a tela no erro, em vez de ressuscitar o conteúdo do
   recorte anterior (que continua em `jog`) com o aviso velho por cima. */
let jogErroMsg = null;
let jogErroTentar = null;   // "Tentar de novo" do erro atual; null = sem botão

const CLASSE_ICONE = "https://fribbels.github.io/e7/assets/class{job}.png";

// Distância mínima entre dois avatares no trilho, em % da largura. Sem isso os
// heróis empatados em CR (73, 73, 73 acontece direto) ficam um em cima do outro.
// 5% ≈ a largura de um avatar num trilho de tamanho normal.
const CR_ESPACO = 5;

let jogRetomar = null;

let notas = [];

let notaAberta = null;      // id da nota aberta, ou null na lista

function areaPrincipal() { return document.querySelector("main"); }

/* Onde a pessoa estava na lista de cada aba (Personagens, Artefatos,
   Explorador) quando abriu um item dela. Voltar, pelo botão da página ou pelo
   do navegador, devolve a lista nesse ponto em vez do topo. Vale uma vez: quem
   chega à lista por outro caminho depois começa do topo. */
const posicaoDasListas = {};
function guardarPosicaoDaLista(chave) {
  posicaoDasListas[chave] = areaPrincipal().scrollTop;
}
function voltarPosicaoDaLista(chave) {
  const area = areaPrincipal();
  const y = posicaoDasListas[chave];
  delete posicaoDasListas[chave];
  area.scrollTop = y || 0;
  // a grade pode ganhar altura no quadro seguinte (cartões recém-montados)
  if (y) requestAnimationFrame(() => { area.scrollTop = y; });
}

let expIndice = null;      // índice do recorte atual (lista de heróis)
let expHeroi = null;       // código do herói aberto

/* Quem rola nesta página é o <main>, não a janela: com overflow-y próprio,
   `window.scrollTo` não mexe em nada. */
function expAoTopo() {
  const area = document.querySelector("main") || document.scrollingElement;
  // salto direto, não `behavior: smooth`: trocar de tela não é rolagem, e
  // animar 5 mil pixels só faz o usuário assistir a página passar
  area.scrollTop = 0;
}

let artIndice = null;      // {itens, moldura}
const artIndiceCache = {};
let artAtual = "";         // código aberto, "" no catálogo

const CLASSE_PT = { warrior: "Guerreiro", knight: "Cavaleiro", mage: "Mago",
                    ranger: "Atirador", manauser: "Tecelão de Almas", assassin: "Ladrão" };
const CLASSE_EN = { warrior: "Warrior", knight: "Knight", mage: "Mage",
                    ranger: "Ranger", manauser: "Soul Weaver", assassin: "Thief" };

const HEROIS_MASCULINOS = new Set([
  "Ainz Ooal Gown", "Aki", "Aram", "Baal & Sezan", "Basar", "Beehoo", "Benimaru",
  "Brieg", "Charles", "Corvus", "Cidd", "Crozet", "Dingo", "Edward Elric", "Eligos",
  "Elson", "Enott", "Ervalen", "Fenris", "Glenn", "Guard Captain Krau", "Gunther",
  "Haste", "Hataan", "Hurado", "Ian", "Immortal Wukong", "Jecht", "Jenua", "Kane",
  "Kawerik", "Kayron", "Ken", "Khawazu", "Kikirat v2", "Krau", "Lots", "Ludwig",
  "Aubade Ludwig", "Mort", "Mucacha", "Muwi", "Notos", "Pavel", "Purrgis", "Ragnvald",
  "Ran", "Ras", "Genesis Ras", "Ray", "Rikoris", "Rimuru", "Roozid", "Romann",
  "Roy Mustang", "Schniel", "Schuri", "Sez", "Sol", "Stark", "Straze", "Suthan",
  "Sven", "Taeyou", "Talaz", "Tywin", "Vildred", "Violet", "Zahhak", "Zeno", "Zerato", "Zio"
]);

/* O nome que aparece na tela segue o idioma; o de busca leva sempre os dois.
   Nem todo artefato tem nome oficial em português (13 dos 285 ainda não foram
   traduzidos pela Smilegate) — esses continuam em inglês em vez de sumir. */
const artNome = a => (idioma === "pt" && a.nome_pt) ? a.nome_pt : a.nome;

// artefato sem exclusividade vem como "common" (86 deles) ou, em quatro casos
// antigos, sem campo nenhum — os dois casos são a mesma coisa para quem filtra
const semClasse = c => !c || c === "common";



/* ---------------- partes carregadas sob demanda ----------------
   Jogador, Notas, Explorador, Artefatos e Tier Maker somavam mais da metade
   deste arquivo, e quem abre o site vê uma aba só. Cada uma mora em
   public-<aba>.js e só é pedida quando a aba abre (ou quando o ponteiro passa
   pelo botão dela). Os endereços, com o ?v=, ficam no <template
   id="partes-scripts"> da página.

   Regra para o núcleo: só chamar função de uma parte depois de
   `garantirParte` resolver, ou atrás de `parteCarregada`. O estado que o
   núcleo lê a qualquer hora (jogNome, expHeroi, artAtual…) é declarado aqui. */
const PARTE_DA_GUIA = {jogador: "jogador", notas: "notas", explorador: "explorador",
                       artefatos: "artefatos", tiermaker: "tiermaker"};
const partesProntas = new Set();
const partesPedidas = {};

function parteCarregada(nome) { return partesProntas.has(nome); }

function garantirParte(nome) {
  if (partesProntas.has(nome)) return Promise.resolve();
  if (partesPedidas[nome]) return partesPedidas[nome];
  // página antiga em cache não tem o <template>: pede o arquivo sem versão
  const marcado = $("partes-scripts")?.content.querySelector(`script[data-parte="${nome}"]`);
  const src = marcado?.getAttribute("src") || `/static/public-${nome}.js`;
  partesPedidas[nome] = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => { partesProntas.add(nome); resolve(); };
    script.onerror = () => {
      script.remove();
      delete partesPedidas[nome];   // a próxima abertura tenta de novo
      reject(new Error("parte indisponível: " + nome));
    };
    document.head.appendChild(script);
  });
  return partesPedidas[nome];
}

function avisarParteIndisponivel() {
  mostrarToast(idioma === "en"
    ? "Could not load this tab. Check your connection and try again."
    : "Não foi possível carregar esta aba. Confira a conexão e tente de novo.", 6000);
}

/* Roda `fn` com a parte da aba `g` no lugar. Já carregada: na hora, como era
   quando tudo vinha num arquivo só. Senão espera o arquivo e só roda se a
   pessoa ainda estiver na aba. */
function comParte(nome, g, fn) {
  if (partesProntas.has(nome)) { fn(); return; }
  garantirParte(nome).then(
    () => { if (guia === g) fn(); },
    () => { if (guia === g) avisarParteIndisponivel(); });
}

// o ponteiro chegou no botão da aba: adianta o arquivo dela antes do clique
document.addEventListener("pointerover", e => {
  const alvo = e.target instanceof Element ? e.target.closest("[data-g]") : null;
  const parte = alvo && PARTE_DA_GUIA[alvo.dataset.g];
  if (parte) garantirParte(parte).catch(() => { });
}, {passive: true});

let ferramentasPedido = null;
const ferramentasScriptsProntos = new Set();

function garantirFerramentas() {
  if (typeof window.inicializarModuloFerramentas === "function") return Promise.resolve();
  if (ferramentasPedido) return ferramentasPedido;
  const template = $("ferramentas-scripts");
  if (!template) {
    // A cached older document still has the two ordinary deferred scripts.
    return new Promise((resolve, reject) => {
      const pronto = () => typeof window.inicializarModuloFerramentas === "function"
        ? resolve() : reject(new Error("ferramenta indisponível"));
      if (document.readyState === "complete") pronto();
      else document.addEventListener("DOMContentLoaded", pronto, {once:true});
    });
  }
  const arquivos = template.content.querySelectorAll("script[src]");
  ferramentasPedido = (async () => {
    for (const arquivo of arquivos) {
      if (ferramentasScriptsProntos.has(arquivo.src)) continue;
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = arquivo.src;
        script.onload = () => { ferramentasScriptsProntos.add(arquivo.src); resolve(); };
        script.onerror = () => { script.remove(); reject(new Error("ferramenta indisponível")); };
        document.head.appendChild(script);
      });
    }
  })().catch(erro => { ferramentasPedido = null; throw erro; });
  return ferramentasPedido;
}

async function abrirFerramenta(g) {
    const painel = $("painel-" + g);
    let estado = $("ferramentas-carregando");
    if (!estado) {
      estado = document.createElement("p");
      estado.id = "ferramentas-carregando";
      estado.setAttribute("role", "status");
      document.querySelector("main").prepend(estado);
    }
    estado.textContent = T("Carregando ferramenta…");
    estado.dataset.guia = g;
    estado.hidden = false;
    painel.inert = true;
    painel.setAttribute("aria-busy", "true");
    const pedido = Symbol();
    painel._aberturaFerramenta = pedido;
    try {
      await garantirFerramentas();
      if (guia !== g || painel._aberturaFerramenta !== pedido) return;
      painel.querySelector(".ferramenta-carregamento-erro")?.remove();
      if (g === "otimizador") await carregarOtimizador();
      if (g === "gvg") await carregarGvG();
      if (g === "timeline") await tlCarregar();
    } catch {
      if (guia !== g || painel._aberturaFerramenta !== pedido) return;
      let aviso = painel.querySelector(".ferramenta-carregamento-erro");
      if (!aviso) {
        aviso = document.createElement("div");
        aviso.className = "ferramenta-carregamento-erro";
        painel.prepend(aviso);
      }
      aviso.replaceChildren();
      const mensagem = document.createElement("p");
      mensagem.textContent = T("Não foi possível abrir esta ferramenta.");
      const tentar = document.createElement("button");
      tentar.type = "button";
      tentar.textContent = T("Tentar novamente");
      tentar.onclick = () => { aviso.remove(); abrirFerramenta(g); };
      aviso.append(mensagem, tentar);
    } finally {
      if (painel._aberturaFerramenta === pedido) {
        painel.inert = false;
        painel.setAttribute("aria-busy", "false");
        if (estado.dataset.guia === g) estado.remove();
      }
    }
}

function trocarGuia(g, semGravar) {
  // O <head> esconde a tela inicial em link direto para outra aba; daqui em
  // diante quem decide é a classe "oculto" de cada painel, na mesma tarefa.
  document.documentElement.classList.remove("rota-direta");
  // Bloqueio temporário também para links diretos e restauração do histórico.
  if (g === "garo") {
    history.replaceState(null, "", "/");
    g = "inicio";
  }
  if (g === "ferramentas") g = "otimizador";
  if (g === guia) {
    if (["otimizador", "gvg", "timeline"].includes(g) && typeof window.inicializarModuloFerramentas !== "function") abrirFerramenta(g);
    fecharDropdownsNavegacao(); fecharMenu();
    if (g === "inicio") areaPrincipal().scrollTo(0, 0);
    return;
  }
  window.buildsPremium?.sair();
  esconderPreviaArt();
  if (guia === "otimizador" && typeof window.otimCancelarBusca === "function") window.otimCancelarBusca(false);
  // saiu da aba Jogador com a busca parada num 202: para de repetir o GET
  // para uma tela que ninguém está vendo (retoma na volta, logo abaixo)
  if (guia === "jogador" && parteCarregada("jogador")) jogPausarEspera();
  guia = g;
  contarAberturaDeAba(g);
  const carregandoFerramenta = $("ferramentas-carregando");
  if (carregandoFerramenta) carregandoFerramenta.hidden = carregandoFerramenta.dataset.guia !== g;

  const ehInicio      = g === "inicio";
  const ehPersonagens = g === "personagens";
  const ehSamuh      = g === "samuh";
  const ehJogador     = g === "jogador";
  const ehNotas       = g === "notas";
  const ehExplorador  = g === "explorador";
  const ehArtefatos   = g === "artefatos";
  const ehTierMaker   = g === "tiermaker";
  const ehOtimizador  = g === "otimizador";
  const ehGvg         = g === "gvg";
  const ehGaro        = g === "garo";
  const ehTimeline    = g === "timeline";
  const ehSobre       = g === "sobre";
  const ehFerramentas = ehTierMaker || ehOtimizador || ehGvg || ehGaro || ehTimeline;

  for (const b of document.querySelectorAll(".guia")) {
    const bg = b.dataset.g;
    const ativo = bg === g || (bg === "pve-menu" && g.startsWith("pve-")) || (bg === "pvp-menu" && (ehJogador || ehExplorador)) || (bg === "ferramentas" && ehFerramentas) || (bg === "samuh-menu" && (ehSamuh || g === "samuh-equipamentos"));
    b.setAttribute("aria-pressed", String(ativo));
    b.classList.toggle("ativo", ativo);
  }

  fecharDropdownsNavegacao();

  if (!ehNotas && parteCarregada("notas")) fecharNota(true);
  fecharMenu();
  // Quem rola é o <main>, um só para todas as abas: sem zerar, a aba nova abria
  // no ponto em que a anterior estava. Vem depois do fecharNota, que põe ali a
  // rolagem da lista de notas; quem volta de um item à lista recupera o lugar
  // dele logo depois (voltarPosicaoDaLista).
  areaPrincipal().scrollTop = 0;

  $("boas-vindas").classList.toggle("oculto", !ehInicio);
  $("painel-pve")?.classList.toggle("oculto", !g.startsWith("pve-"));
  if (g.startsWith("pve-")) window.Pve?.mostrar(g);
  if (ehInicio) areaPrincipal().scrollTo(0, 0);
  // quem chegou por link direto a outra aba ainda não pediu a live
  if (ehInicio && !carregarLive.feita) carregarLive();
  $("painel-samuh").classList.toggle("oculto", !ehSamuh);
  $("painel-samuh-equipamentos")?.classList.toggle("oculto", g !== "samuh-equipamentos");
  $("lateral-jogador").classList.toggle("oculto", !ehJogador);
  $("painel-jogador").classList.toggle("oculto", !ehJogador);
  $("lateral-notas").classList.toggle("oculto", !ehNotas);
  $("painel-notas").classList.toggle("oculto", !ehNotas);
  $("painel-explorador").classList.toggle("oculto", !ehExplorador);
  $("painel-artefatos").classList.toggle("oculto", !ehArtefatos);
  $("painel-tiermaker").classList.toggle("oculto", !ehTierMaker);
  if ($("painel-otimizador")) $("painel-otimizador").classList.toggle("oculto", !ehOtimizador);
  if ($("painel-gvg")) $("painel-gvg").classList.toggle("oculto", !ehGvg);
  if ($("painel-garo")) $("painel-garo").classList.toggle("oculto", !ehGaro);
  if ($("painel-timeline")) $("painel-timeline").classList.toggle("oculto", !ehTimeline);
  if ($("painel-sobre")) $("painel-sobre").classList.toggle("oculto", !ehSobre);
  if (ehSobre) areaPrincipal().scrollTo(0, 0);

  if (ehPersonagens) {
    // a aba mostra o catálogo, ou o detalhe do herói que já estava aberto
    $("painel-personagens").classList.toggle("oculto", !!atual);
    $("detalhe").classList.toggle("oculto", !atual);
    if (!fichaEmAbertura) desenharLista();
  } else {
    heroiPedido++;
    atual = null;
    $("painel-personagens").classList.add("oculto");
    $("detalhe").classList.add("oculto");
  }

  if (!semGravar) gravarEndereco();
  if (ehJogador) comParte("jogador", g, () => {
    if (jogNome && jogRetomar) carregarJogador(jogRetomar.forcar);
    else if (!jog && jogNome) carregarJogador();
    rtaEstado();
  });
  if (ehSamuh) window.Samuh.mostrar();
  if (g === "samuh-equipamentos") window.SamuhEquipamentos.mostrar();
  if (ehNotas) comParte("notas", g, () => { if (!notas.length) carregarNotas(1); });
  if (ehExplorador) comParte("explorador", g, () => { if (!expIndice) expCarregarIndice(); });
  if (ehArtefatos) comParte("artefatos", g, () => { artCarregarIndice(); });
  if (ehTierMaker) comParte("tiermaker", g, () => { tmInicializar(); });
  if (ehOtimizador || ehGvg || ehTimeline) abrirFerramenta(g);
  if (ehGaro && typeof carregarGaro === "function") carregarGaro();

  // A troca de idioma só redesenhou a aba que estava à vista; esta, se ficou
  // escondida enquanto isso, ainda mostra os títulos e rótulos do idioma velho.
  const idiomaAntes = idiomaDesenhadoPorAba[g] || idiomaDaCarga;
  idiomaDesenhadoPorAba[g] = idioma;
  if (idiomaAntes !== idioma) redesenharAbaAtual();
  sincronizarImagensDeGrade();
}
/* Clique, no menu, na aba em que a pessoa já está: com uma ficha, um artefato,
   um herói do Explorador ou uma nota aberta, volta à lista da aba, como o botão
   Voltar de cada tela. Fica fora do trocarGuia porque ele também é chamado, com
   a mesma aba, por quem está abrindo a ficha. */
function voltarAListaDaAba() {
  if (guia === "personagens" && atual) mostrarCatalogo();
  else if (guia === "artefatos" && artAtual && parteCarregada("artefatos")) artMostrarGrade();
  else if (guia === "explorador" && expHeroi && parteCarregada("explorador")) expMostrarGrade();
  else if (guia === "notas" && notaAberta !== null && parteCarregada("notas")) fecharNota();
}
function fecharDropdownsNavegacao(excecao = null) {
  for (const drop of document.querySelectorAll("#nav-links .nav-dropdown")) {
    if (drop === excecao) continue;
    drop.classList.remove("aberto");
    drop.querySelector(".nav-dropdown-btn")?.setAttribute("aria-expanded", "false");
  }
}
for (const b of document.querySelectorAll(".guia")) b.onclick = (e) => {
  if (b.disabled) return;
  if (b.classList.contains("nav-dropdown-btn")) {
    // Clique no gatilho do dropdown alterna a abertura no mobile/desktop
    const drop = b.closest(".nav-dropdown");
    if (drop) {
      fecharDropdownsNavegacao(drop);
      drop.classList.toggle("aberto");
      b.setAttribute("aria-expanded", String(drop.classList.contains("aberto")));
      return;
    }
  }
  if (b.dataset.g === guia) voltarAListaDaAba();
  trocarGuia(b.dataset.g);
};

// Os menus compartilham abertura, fechamento e navegação por teclado.
document.addEventListener("click", e => {
  fecharDropdownsNavegacao(e.target.closest("#nav-links .nav-dropdown"));
});

for (const drop of document.querySelectorAll("#nav-links .nav-dropdown")) drop.addEventListener("keydown", e => {
  const botao = drop.querySelector(".nav-dropdown-btn");
  const itens = [...drop.querySelectorAll('[role="menuitem"]:not(:disabled)')];
  if (e.key === "Escape") {
    e.preventDefault();
    drop.classList.remove("aberto");
    botao.setAttribute("aria-expanded", "false");
    botao.focus();
  } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) && itens.length) {
    e.preventDefault();
    fecharDropdownsNavegacao(drop);
    drop.classList.add("aberto");
    botao.setAttribute("aria-expanded", "true");
    const indice = itens.indexOf(document.activeElement);
    const proximo = e.key === "Home" ? 0 : e.key === "End" ? itens.length - 1
      : indice < 0 ? (e.key === "ArrowDown" ? 0 : itens.length - 1)
      : (indice + (e.key === "ArrowDown" ? 1 : -1) + itens.length) % itens.length;
    itens[proximo].focus();
  }
});

/* ---------------- atalhos da tela inicial ----------------
   Nada aqui inventa fluxo novo: os botões da tela vazia chamam as mesmas
   funções que os cliques da barra lateral já usavam (trocar de aba, focar a
   busca, abrir um personagem). */
$("boas-vindas").addEventListener("click", e => {
  const alvo = e.target.closest("[data-atalho]");
  if (!alvo) return;
  const acao = alvo.dataset.atalho;

  if (acao === "jogador" || acao === "notas" || acao === "personagens" || acao === "tiermaker" || acao === "explorador" || acao === "artefatos") {
    trocarGuia(acao);
    return;
  }

  if (acao === "busca") { focarBusca(); return; }

  if (acao === "aleatorio" && herois.length) {
    abrirHeroi(herois[Math.floor(Math.random() * herois.length)].nome);
  }
});

/* ---------------- Ctrl+K ----------------
   A barra do topo anuncia a tecla, então ela vale em qualquer lugar do
   painel: abre o catálogo e deixa o cursor na busca. */
document.addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "k") return;
  e.preventDefault();
  if (guia === "inicio" && window.Inicio) window.Inicio.focarBusca();
  else focarBusca();
});

/* ---------------- cartão da live na Twitch ----------------
   /api/live responde de um cache curto no servidor e manda, junto, há quantos
   segundos a transmissão começou e de quanto em quanto tempo vale reconsultar.
   Com isso o relógio corre aqui de segundo em segundo (sem pedir nada a
   ninguém) e só os espectadores e o jogo dependem da ida ao servidor.

   Quando o servidor não consegue saber (sem chave da Twitch e sem o plano B),
   `online` vem nulo e o cartão some — melhor sumir do que mentir que o canal
   está offline. */
let liveInicio = null;    // instante (ms) em que a transmissão começou
let liveEspec = null;     // último número de espectadores desenhado
let liveRelogio = null;   // contador de 1 em 1 segundo
let liveProxima = null;   // timer da próxima consulta

function tempoNoAr() {
  const t = Math.max(0, Math.round((Date.now() - liveInicio) / 1000));
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), seg = t % 60;
  const dois = n => String(n).padStart(2, "0");
  return h ? `${h}:${dois(m)}:${dois(seg)}` : `${m}:${dois(seg)}`;
}

function tocarRelogio() {
  $("bv-live-tempo").textContent = liveInicio == null ? "" : (idioma === "en" ? "live for " : "no ar há ") + tempoNoAr();
}

function pararRelogio() {
  clearInterval(liveRelogio);
  liveRelogio = null;
}

function piscar(el) {
  // reinicia a animação mesmo se ela ainda estiver rodando
  el.classList.remove("mudou");
  void el.offsetWidth;
  el.classList.add("mudou");
}

// o último dado da Twitch fica guardado para a troca de idioma redesenhar o
// cartão na hora ("ao vivo", "Jogando", "assistindo"), sem esperar o próximo giro
let liveUltimo = null;
window.addEventListener("idiomaTrocado", () => { if (liveUltimo) desenharLive(liveUltimo); });

function desenharLive(d) {
  liveUltimo = d || null;
  const cartao = $("bv-live");
  if (!d || d.online == null) {
    cartao.classList.add("oculto");
    liveInicio = null; liveEspec = null;
    pararRelogio();
    return;
  }

  cartao.classList.remove("oculto");
  cartao.classList.toggle("no-ar", !!d.online);
  if (d.url) cartao.href = d.url;

  const ava = $("bv-live-ava");
  if (d.avatar) {
    if (ava.getAttribute("src") !== d.avatar) ava.src = d.avatar;
    ava.hidden = false;
    ava.onerror = () => { ava.hidden = true; };
  } else {
    ava.hidden = true;
  }

  $("bv-live-estado").textContent = d.online ? T("ao vivo agora") : "offline";
  $("bv-live-titulo").textContent = d.online
    ? (d.titulo || (idioma === "en" ? `${d.canal} is live` : `${d.canal} está ao vivo`))
    : (idioma === "en" ? `${d.canal}'s Twitch Streams` : `Lives de ${d.canal} na Twitch`);
  $("bv-live-cta").textContent = d.online ? T("Assistir") : T("Ver canal");

  const jogo = $("bv-live-jogo"), espec = $("bv-live-espec");

  if (!d.online) {
    jogo.textContent = idioma === "en"
      ? "The channel is currently offline — this card lights up automatically when the stream starts."
      : "O canal está offline agora — este cartão acende sozinho quando a stream abrir.";
    espec.textContent = "";
    liveInicio = null; liveEspec = null;
    tocarRelogio();
    pararRelogio();
    return;
  }

  jogo.textContent = d.jogo ? (idioma === "en" ? "Playing " + d.jogo : "Jogando " + d.jogo) : "";

  if (d.espectadores != null) {
    if (liveEspec != null && d.espectadores !== liveEspec) piscar(espec);
    const numEspec = d.espectadores.toLocaleString(idioma === "en" ? "en-US" : "pt-BR");
    espec.textContent = idioma === "en" ? `${numEspec} watching` : `${numEspec} assistindo`;
    liveEspec = d.espectadores;
  } else {
    espec.textContent = "";
    liveEspec = null;
  }

  liveInicio = d.segundos != null ? Date.now() - d.segundos * 1000 : null;
  tocarRelogio();
  if (liveInicio != null && !liveRelogio) liveRelogio = setInterval(tocarRelogio, 1000);
}

const liveNaTela = () => !document.hidden && !$("boas-vindas").classList.contains("oculto")
  && !document.documentElement.classList.contains("rota-direta");

function agendarLive(ms) {
  clearTimeout(liveProxima);
  // nunca mais rápido que 10s, mesmo se o servidor pedir: o número de
  // espectadores da Twitch não muda mais fino que isso
  const espera = Math.max(10000, ms || 45000);
  liveProxima = setTimeout(() => {
    if (liveNaTela()) carregarLive(); else agendarLive(espera);
  }, espera);
}

async function carregarLive() {
  carregarLive.feita = true;
  let d = null;
  try { d = await fetch("/api/live").then(r => r.json()); } catch {}
  if (d) desenharLive(d);
  agendarLive(d && d.recarregar);
}

// voltar pra aba (ou pra tela inicial) pede número fresco na hora, em vez de
// esperar o próximo giro com um dado velho na tela
document.addEventListener("visibilitychange", () => { if (liveNaTela()) carregarLive(); });

// Em link direto para outra aba a tela inicial nem aparece: a consulta (e o
// avatar da Twitch, 44 KB) fica para quando ela abrir, pelo trocarGuia.
if (liveNaTela()) carregarLive();

/* ---------------- endereço na URL ----------------
   O hash guarda onde a pessoa está, então F5 (e o botão voltar) devolvem a
   mesma aba e o mesmo personagem em vez de jogar na tela inicial. */
/* Verdadeiro enquanto o painel está *reagindo* ao histórico — carga inicial,
   voltar ou avançar do navegador. Nesses momentos a URL já é a certa: gravar
   de novo empilharia um segundo registro apontando para o mesmo lugar, e o
   botão de voltar precisaria de dois cliques para sair de onde está. */
let restaurando = false;

function enderecoDaTela() {
  if (guia === "samuh") return window.Samuh.endereco();
  if (guia === "samuh-equipamentos") return "#samuh/equipamentos";
  if (guia === "jogador" && jogNome && jogServidor) return `#jogador/${jogServidor}/${encodeURIComponent(jogNome)}`;
  if (guia === "personagens") {
    return atual ? "#personagem/" + encodeURIComponent(atual) : "#personagens";
  }
  // um link por item, como no catálogo: #explorador/c1117 abre a página dele
  if (guia === "explorador" && expHeroi) return "#explorador/" + expHeroi;
  if (guia === "artefatos" && artAtual) return "#artefato/" + artAtual;
  return "#" + guia;
}

/* Cada passo do usuário vira um registro no histórico, para o voltar do
   navegador desfazer um passo de cada vez: do personagem para o catálogo, do
   catálogo para a aba anterior. Antes era tudo `replaceState`, então o voltar
   pulava o site inteiro e ia para a página anterior do navegador. */
function gravarEndereco(substituir) {
  const novo = enderecoDaTela();
  // No catálogo de Personagens os filtros vão junto (?elemento=…&classe=…).
  // Trocar filtro só reescreve o registro atual: cada clique num chip não
  // vira um passo do voltar.
  const consulta = novo === "#personagens" ? consultaDosFiltros() : "";
  if ((rotaDoEndereco() || "#inicio") === novo) {
    if (novo === "#personagens" && location.search !== consulta) {
      history.replaceState(history.state, "", urlDaRota(novo) + consulta);
    }
    return;
  }
  if (consulta) {
    if (restaurando || substituir === true) history.replaceState(null, "", urlDaRota(novo) + consulta);
    else history.pushState(null, "", urlDaRota(novo) + consulta);
    return;
  }
  // `restaurando` só cobre o trecho síncrono de `_restaurar`; depois de um
  // `await` ele já voltou a false, então o link inválido normalizado ali
  // (#explorador/zzz -> #explorador) pede `substituir` explicitamente.
  if (restaurando || substituir === true) history.replaceState(null, "", urlDaRota(novo));
  else history.pushState(null, "", urlDaRota(novo));
}

/* Vai a outro endereço do próprio site como um link faria: grava no histórico
   (o voltar do navegador desfaz) e deixa a restauração abrir a aba, baixando a
   parte dela se faltar. Usado pela ponte entre a ficha de Personagens e a do
   Samuh, que são links de verdade: só o clique simples passa por aqui. */
function irParaRota(rota) {
  history.pushState(null, "", urlDaRota(rota));
  restaurarEndereco();
}
function cliqueSimples(e) {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented;
}

function lerEndereco() {
  let bruto;
  try { bruto = decodeURIComponent(rotaDoEndereco().replace(/^#/, "")); }
  catch { return { guia: "inicio" }; }
  if (/^nota-\d+$/.test(bruto)) return { guia: "notas", nota: Number(bruto.slice(5)) };
  if (bruto === "samuh/equipamentos") return {guia:"samuh-equipamentos"};
  if (bruto === "samuh" || bruto.startsWith("samuh/")) {
    return {guia:"samuh", heroi:bruto.startsWith("samuh/") ? bruto.slice(6) : ""};
  }
  if (bruto.startsWith("personagem/")) {
    return { guia: "personagens", heroi: bruto.slice("personagem/".length) };
  }
  if (bruto.startsWith("explorador/")) {
    return { guia: "explorador", codigo: bruto.slice("explorador/".length) };
  }
  if (bruto.startsWith("artefato/")) {
    return { guia: "artefatos", artefato: bruto.slice("artefato/".length) };
  }
  if (bruto.startsWith("jogador/")) {
    const partes = bruto.split("/");
    return {guia: "jogador", servidor: partes[1], jogador: partes.slice(2).join("/")};
  }
  const abas = ["inicio", "jogador", "notas", "personagens", "explorador", "artefatos", "tiermaker", "ferramentas", "otimizador", "gvg", "garo", "timeline", "pve-cacadas", "pve-abismo", "pve-abismo-desafio", "pve-expedicoes", "pve-rift", "sobre"];
  return { guia: abas.includes(bruto) ? bruto : "", heroi: "", codigo: "", artefato: "" };
}

/* `_restaurar` chama direto as funções da aba do endereço (abrir a nota, o
   herói do Explorador, o artefato), e o trecho síncrono dele é o que
   `restaurando` cobre. Então a parte da aba chega antes, aqui fora. */
let restauracaoPedida = 0;

async function restaurarEndereco() {
  const vez = ++restauracaoPedida;
  const destino = lerEndereco().guia;
  const parte = PARTE_DA_GUIA[destino];
  if (parte && !parteCarregada(parte)) {
    let falhou = false;
    try { await garantirParte(parte); } catch { falhou = true; }
    // voltar/avançar de novo enquanto o arquivo vinha: vale o pedido mais novo
    if (vez !== restauracaoPedida) return;
    if (falhou) {
      // sem o arquivo não há o que abrir: mostra a aba, que avisa e tenta de novo
      restaurando = true;
      try { trocarGuia(destino, true); } finally { restaurando = false; }
      return;
    }
  }
  restaurando = true;
  let pedido;
  try { pedido = _restaurar(); } finally { restaurando = false; }
  await pedido;
}

async function _restaurar() {
  const alvo = lerEndereco();
  const endereco = rotaDoEndereco();
  if (alvo.guia === "samuh") {
    trocarGuia("samuh", true);
    await window.Samuh.restaurar(alvo.heroi);
    return;
  }
  if (alvo.nota) {
    const daLista = guia === "notas";
    trocarGuia("notas", true);
    await abrirNota(alvo.nota, true, daLista);
    return;
  }
  if (parteCarregada("notas")) fecharNota(true);
  // endereço sem hash é o começo do histórico: é a tela inicial
  if (!alvo.guia) { trocarGuia("inicio", true); return; }
  if (alvo.guia === "jogador") {
    rtaLimpar();
    trocarGuia("jogador", true);
    if (alvo.jogador && ["world_global", "world_asia", "world_eu", "world_kor", "world_jpn"].includes(alvo.servidor)) {
      await rtaSelecionar({nome: alvo.jogador, world_code: alvo.servidor}, false);
    }
    return;
  }
  if (alvo.guia === "ferramentas" || alvo.guia === "otimizador") {
    trocarGuia("otimizador", true);
    return;
  }
  if (alvo.guia === "gvg") {
    trocarGuia("gvg", true);
    return;
  }
  if (alvo.guia === "garo") {
    trocarGuia("garo", true);
    return;
  }
  if (alvo.guia === "timeline") {
    trocarGuia("timeline", true);
    return;
  }
  if (alvo.guia === "explorador") {
    trocarGuia("explorador", true);
    // com o índice em memória, voltar/avançar pelo histórico não baixa de
    // novo nem redesenha a grade (eram 340–390 ms no celular a cada volta)
    if (!expIndice) await expCarregarIndice();
    if (rotaDoEndereco() !== endereco) return;
    // código inválido ou sem amostra cai na busca, sem quebrar a tela
    if (alvo.codigo && /^c\d{3,5}$/.test(alvo.codigo)) await expAbrir(alvo.codigo, true);
    else expMostrarGrade(true);
    return;
  }
  if (alvo.guia === "artefatos") {
    trocarGuia("artefatos", true);
    await artCarregarIndice();
    if (rotaDoEndereco() !== endereco) return;
    // código inválido ou artefato que saiu do catálogo cai na grade
    if (alvo.artefato && /^[A-Za-z0-9_]{3,12}$/.test(alvo.artefato)) {
      await artAbrir(alvo.artefato, true);
    } else {
      artMostrarGrade(true);
    }
    return;
  }
  if (alvo.guia !== "personagens") { trocarGuia(alvo.guia, true); return; }
  // herói que não existe mais (renomeado, ou link velho) cai no catálogo
  if (alvo.heroi && (heroisPorNome.has(alvo.heroi) || herois.some(h => h.nome === alvo.heroi))) { await abrirHeroi(alvo.heroi); return; }
  // antes do trocarGuia, que desenha a lista: F5 e voltar da ficha já
  // chegam com o recorte que está no endereço
  aplicarFiltrosDoEndereco();
  trocarGuia("personagens", true);
  if (atual) mostrarCatalogo(); else desenharLista();
}

/* Colar um link com #explorador/c1117 (ou #personagem/Belian) numa aba já
   aberta não fazia nada: a URL mudava e a tela ficava onde estava. Como esses
   endereços existem para ser compartilhados, o descompasso era visível.
   `gravarEndereco` usa `replaceState`, que não dispara `hashchange`, então
   reagir aqui não cria laço com as próprias gravações do painel. */
window.addEventListener("hashchange", () => {
  // link com #rota (antigo, ou um <a href="#artefato/..."> da página): vira o
  // caminho novo no mesmo registro do histórico e abre o destino
  if (!ROTA_DO_SITE.test(location.hash)) return;
  history.replaceState(history.state, "", urlDaRota(location.hash) + location.search);
  restaurarEndereco();
});
// Voltar/avançar entre caminhos. Um registro com #rota também dispara o
// hashchange acima, que já cuida dele: atender os dois duplicava os GETs.
window.addEventListener("popstate", () => { if (!location.hash) restaurarEndereco(); });

/* Voltar e avançar do navegador. O tratador das notas (mais acima) cuida do
   artigo aberto: quando é ele que está em jogo, sair daqui evita que os dois
   mexam na tela no mesmo evento. */

/* ---------------- carga inicial ---------------- */
(async () => {
  // idioma primeiro: troca o texto que já está no HTML antes da primeira pintura
  aplicarIdiomaNoHtml();
  montarBotaoIdioma();
  // link direto para uma aba sob demanda: o arquivo dela vem junto com o catálogo
  { const parte = PARTE_DA_GUIA[lerEndereco().guia]; if (parte) garantirParte(parte).catch(() => { }); }

  /* Pulso único: presença + estado do bot. Alimenta o "online agora" do painel
     e, na mesma ida e volta, o selo do cabeçalho — o servidor responde ao POST
     com o JSON de /api/status. Antes eram dois timers (status a cada 30s,
     presença a cada 45s): ~3,3 pedidos por minuto por aba visível, que no pico
     de um patch viram fila. Agora são 1,3.

     Só com a aba à vista — aba em segundo plano não é gente olhando, e o
     navegador estrangula o timer dela de qualquer jeito. O intervalo tem que
     ser bem menor que a janela de 90s do servidor, senão quem está lendo a
     página pisca para fora da contagem entre um pulso e outro.

     Timeout em vez de setInterval: cada pulso agenda o próximo. Assim a volta
     da aba (visibilitychange) pulsa na hora e reinicia a contagem, em vez de o
     intervalo antigo disparar outro pulso segundos depois; e com a aba
     escondida nada fica agendado. */
  const PULSO_MS = 45000;
  let pulsoTimer = null;
  let pulsoEmVoo = false;
  let ultimoPulso = 0;
  const pulsar = async () => {
    clearTimeout(pulsoTimer);
    pulsoTimer = null;
    if (document.hidden) return;
    pulsoTimer = setTimeout(pulsar, PULSO_MS);
    // servidor lento no pico: não empilha um pulso em cima do outro
    if (pulsoEmVoo) return;
    pulsoEmVoo = true;
    ultimoPulso = Date.now();
    const controle = new AbortController();
    const prazo = setTimeout(() => controle.abort(), 20000);
    const abas = abasAbertasPendentes;
    const heroisAbertos = heroisAbertosPendentes;
    abasAbertasPendentes = {};
    heroisAbertosPendentes = {};
    let s = null;
    try {
      const r = await fetch("/api/presenca", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        // o primeiro pulso sai antes de o endereço ser restaurado: a `guia`
        // ainda é "inicio" mesmo em link direto para outra aba
        body: JSON.stringify({aba: aberturaContada ? guia : undefined, abas, herois: heroisAbertos}),
        signal: controle.signal,
      });
      if (r.status === 200) s = await r.json();
      else devolverAberturas(abas, heroisAbertos);
    } catch { devolverAberturas(abas, heroisAbertos); }
    finally { clearTimeout(prazo); pulsoEmVoo = false; }
    // 204 (servidor antigo), 429, erro de rede ou JSON que não é o do status:
    // o cabeçalho não pode ficar parado no "verificando…"
    if (ehStatusDoBot(s)) pintarStatus(s);
    else await atualizarStatus();
  };
  // pulso que falhou (rede, 429 no pico) não perde a contagem: volta para a
  // fila e segue no próximo
  const devolverAberturas = (abas, heroisAbertos) => {
    for (const [g, n] of Object.entries(abas)) abasAbertasPendentes[g] = (abasAbertasPendentes[g] || 0) + n;
    for (const [aba, porNome] of Object.entries(heroisAbertos || {})) {
      const destino = heroisAbertosPendentes[aba] || (heroisAbertosPendentes[aba] = {});
      for (const [nome, n] of Object.entries(porNome)) destino[nome] = (destino[nome] || 0) + n;
    }
  };
  // Página sumindo da tela (outra aba, minimizar, fechar): o que ainda não foi
  // contado sai agora, com `keepalive` para sobreviver ao fechamento. Não
  // renova a presença — quem saiu não está mais olhando.
  const entregarAberturasAoSair = () => {
    if (!Object.keys(abasAbertasPendentes).length && !Object.keys(heroisAbertosPendentes).length) return;
    const abas = abasAbertasPendentes;
    const heroisAbertos = heroisAbertosPendentes;
    abasAbertasPendentes = {};
    heroisAbertosPendentes = {};
    try {
      fetch("/api/presenca", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({abas, herois: heroisAbertos, saindo: true}),
        keepalive: true,
      }).catch(() => {});
    } catch { }
  };
  const aoMudarVisibilidade = () => {
    // Ao esconder só entrega as aberturas pendentes: o timer pendente
    // dispara, vê a aba escondida e não reagenda. Ao voltar, pulsa na hora —
    // salvo alt-tab em sequência: se o último pulso saiu há menos de 10s e o
    // próximo ainda está agendado, a presença continua valendo e não vira rajada.
    if (document.hidden) { entregarAberturasAoSair(); return; }
    if (pulsoTimer && Date.now() - ultimoPulso < 10000) return;
    pulsar();
  };

  // O pulso sai antes do catálogo em vez de esperar por ele: o `verificando…`
  // do cabeçalho é o que o visitante fica encarando enquanto ele não volta, e
  // em link direto (#explorador/c1117 e afins) a presença ficava atrás de duas
  // ou três requisições antes de sair. Um pedido só, onde antes saíam dois
  // (status e presença) em paralelo.
  const status = pulsar();
  document.addEventListener("visibilitychange", aoMudarVisibilidade);
  await carregarCatalogoHerois();
  window.ELEMENTO_ROTULO = ELEMENTO_ROTULO;
  window.ELEMENTO_COR = ELEMENTO_COR;
  window.ELEMENTO_ICONE = ELEMENTO_ICONE;

  // Sem `desenharLista()` aqui de propósito: são 388 cartões, e quem abre a
  // tela inicial não vê nenhum deles. Quem cai no catálogo desenha em
  // `trocarGuia("personagens")`, que a restauração abaixo chama.
  // Restaurar só depois de `herois` e `jogNome`: antes disso abriria um
  // personagem que ainda não está na lista.
  // um link quebrado que faça a restauração lançar não pode levar junto o
  // timer abaixo (recarga do RTA)
  try { await restaurarEndereco(); } catch (e) { console.error(e); }
  // a tela inicial já é a `guia` de partida: trocarGuia("inicio") não troca
  // nada e não conta a abertura
  if (!aberturaContada) contarAberturaDeAba(guia);
  try { await status; } catch { }

  setInterval(() => {
    if (guia === "jogador" && !document.hidden && jogNome && parteCarregada("jogador")) carregarJogador(true);
  }, 6 * 3600 * 1000);
})();
