"""
EpicSevenBuilds - Bot do Discord

Consulta e exibe builds médias, estatísticas, artefatos recomendados e conjuntos
de equipamentos para heróis do jogo Epic Seven diretamente no Discord.
Suporta comandos Slash (/personagem, /politica) e busca por prefixo (!).
"""

import asyncio
import json
import os
import re
import socket
import sys
import urllib.request
from pathlib import Path

import aiohttp
import discord
from discord import app_commands
from discord.ext import commands, tasks

from e7 import e7_api
from e7 import e7_image
from e7 import e7_index
from e7 import e7_overrides
from e7 import e7_stats

# No Windows, o console às vezes não usa UTF-8 por padrão, o que quebra os
# prints com emoji (ex: "✅ Bot logado..."). Força UTF-8 para evitar isso.
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

PREFIXO = "!"

# Duas cópias do bot logadas ao mesmo tempo respondem duas vezes cada comando.
# Segurar uma porta local funciona como trava entre processos: a segunda cópia
# não consegue abrir e encerra sozinha.
_trava = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
try:
    _trava.bind(("127.0.0.1", 8712))
except OSError:
    sys.exit("O bot já está rodando neste computador (encerrando esta cópia).")


def _valor_env(bruto):
    """Valor de uma linha do .env. Entre aspas vale tudo até a aspa que fecha
    (um '#' ali é parte da senha); sem aspas, comentário inline só começa em
    ' #' (espaço/tab antes), então 'abc#123' continua inteiro."""
    v = bruto.strip()
    if v[:1] in ("'", '"'):
        fim = v.find(v[0], 1)
        if fim > 0:
            return v[1:fim]
        return v.strip("'\"")
    for i, ch in enumerate(bruto):
        if ch == "#" and i > 0 and bruto[i - 1] in " 	":
            return bruto[:i].strip()
    return v


def _carregar_env():
    env_path = Path(__file__).parent / ".env"
    if env_path.is_file():
        try:
            with open(env_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    k = k.strip()
                    v = _valor_env(v)
                    if k not in os.environ and v:
                        os.environ[k] = v
        except Exception:
            pass


_carregar_env()

DISCORD_TOKEN = os.environ.get("DISCORD_BOT_TOKEN")
if not DISCORD_TOKEN:
    sys.exit("Defina a variável de ambiente DISCORD_BOT_TOKEN antes de rodar o bot.")


def message_content_liberado(token: str) -> bool:
    """O intent de conteúdo de mensagem depende de aprovação do Discord. Se
    ligarmos sem ele estar liberado, o bot nem consegue logar — então antes de
    subir perguntamos à API se já foi aprovado.

    Assim que o Discord aprovar, basta reiniciar o bot: o '!' passa a funcionar
    sozinho, sem mudar nada no código.
    """
    GATEWAY_MESSAGE_CONTENT = 1 << 18
    GATEWAY_MESSAGE_CONTENT_LIMITED = 1 << 19
    try:
        req = urllib.request.Request(
            "https://discord.com/api/v10/applications/@me",
            headers={
                "Authorization": f"Bot {token}",
                # A API do Discord responde 403 ao User-Agent padrão do Python.
                "User-Agent": "DiscordBot (https://github.com/EpicSevenBuilds, 1.0)",
            },
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            flags = json.load(resp).get("flags", 0)
        return bool(flags & (GATEWAY_MESSAGE_CONTENT | GATEWAY_MESSAGE_CONTENT_LIMITED))
    except Exception as e:
        print(f"⚠️  Não consegui verificar o intent de mensagens ({e}); seguindo sem o prefixo.")
        return False


PREFIXO_ATIVO = message_content_liberado(DISCORD_TOKEN)

intents = discord.Intents.default()
intents.message_content = PREFIXO_ATIVO
# O bot nunca precisa pingar ninguém. Sem isto, um texto do usuário repetido
# na resposta ("@everyone", <@&cargo>) virava menção de verdade se o bot
# tivesse a permissão de mencionar todos.
bot = commands.Bot(command_prefix=PREFIXO, intents=intents,
                   allowed_mentions=discord.AllowedMentions.none())

ESTILO_BOTAO = {
    "fire":  discord.ButtonStyle.red,
    "ice":   discord.ButtonStyle.blurple,
    "wind":  discord.ButtonStyle.green,
    "light": discord.ButtonStyle.grey,
    "dark":  discord.ButtonStyle.grey,
}

indice = e7_index.HeroIndex()

_http_session: aiohttp.ClientSession = None


async def get_http_session() -> aiohttp.ClientSession:
    global _http_session
    if _http_session is None:
        _http_session = aiohttp.ClientSession()
    return _http_session


def registrar_consulta(personagem: str, guild) -> None:
    """Contabiliza a consulta. Nunca deve derrubar o comando, então engole
    qualquer erro de gravação."""
    try:
        e7_stats.registrar(
            personagem,
            servidor_id=guild.id if guild else None,
            servidor_nome=guild.name if guild else None,
        )
    except Exception:
        pass


# ========== MONTAGEM DA RESPOSTA ==========
async def montar_resposta(nome: str):
    """Retorna (embed, file) com o card de build do herói."""
    emoji, cor = indice.elemento(nome)
    embed = discord.Embed(title=f"{nome} {emoji}", color=cor)

    session = await get_http_session()
    falhou = False
    try:
        resumo = await e7_api.get_build_summary(session, nome)
    except e7_api.FalhaAoBuscar:
        resumo, falhou = None, True
    except Exception:
        resumo, falhou = None, True

    # edições feitas no painel entram por cima do resultado automático
    resumo = e7_overrides.aplicar(nome, resumo)

    if not resumo:
        # falha de rede e "personagem sem builds" são coisas diferentes; dizer
        # "não há builds" quando a fonte caiu confunde quem está usando.
        embed.description = (
            "Não consegui buscar os dados agora. Tente de novo em alguns instantes."
            if falhou else
            "Ainda não há builds suficientes registradas para este personagem."
        )
        embed.set_footer(text="Créditos ao site: https://fribbels.github.io/e7/hero-library.html")
        return embed, None

    try:
        portrait = await e7_api.get_hero_portrait_url(session, nome)
        buf = await e7_image.render_build_card(session, portrait, resumo)
    except Exception:
        embed.description = "Não consegui montar a imagem agora, tente novamente em instantes."
        return embed, None

    embed.set_image(url="attachment://build.png")
    return embed, discord.File(buf, filename="build.png")


# O nome do herói viaja dentro do custom_id do botão ("variacao:<nome>"). Com
# o custom_id aleatório que o discord.py inventa, o clique só era entendido
# pelo processo que mandou a mensagem: depois de reiniciar o bot, todo botão de
# mensagem antiga respondia "Esta interação falhou".
PREFIXO_BOTAO = "variacao:"
LIMITE_CUSTOM_ID = 100  # teto do Discord para o custom_id


def custom_id_variacao(nome: str):
    """custom_id do botão de um herói, ou None quando não cabe no teto do
    Discord. O nome vai como é (espaço, apóstrofo e "&" são aceitos); a conta
    é em bytes UTF-8, que nunca fica abaixo da conta em caracteres."""
    custom_id = PREFIXO_BOTAO + nome
    if not nome or len(custom_id.encode("utf-8", "replace")) > LIMITE_CUSTOM_ID:
        return None
    return custom_id


def nome_do_custom_id(custom_id: str):
    """Caminho de volta do `custom_id_variacao`: o nome do herói, ou None se o
    custom_id não for de um botão de variação."""
    if not isinstance(custom_id, str) or not custom_id.startswith(PREFIXO_BOTAO):
        return None
    return custom_id[len(PREFIXO_BOTAO):] or None


class BotaoVariacao(discord.ui.DynamicItem[discord.ui.Button],
                    template=re.compile(re.escape(PREFIXO_BOTAO) + r"(?P<nome>.+)", re.DOTALL)):
    """Botão de uma versão do personagem.

    É registrado uma vez na subida do bot (`add_dynamic_items`); a partir daí
    o discord.py reconhece pelo custom_id o clique em qualquer mensagem, nova
    ou de antes do último reinício, sem guardar nada por mensagem."""

    def __init__(self, nome: str, botao: discord.ui.Button):
        super().__init__(botao)
        self.nome = nome

    @classmethod
    async def from_custom_id(cls, interaction: discord.Interaction, item: discord.ui.Button, match):
        return cls(nome_do_custom_id(match.string), item)

    async def callback(self, interaction: discord.Interaction):
        alvo = self.nome
        await interaction.response.defer()
        registrar_consulta(alvo, interaction.guild)
        embed, file = await montar_resposta(alvo)
        anexos = [file] if file else []
        await interaction.edit_original_response(
            embed=embed, attachments=anexos, view=VariacoesView(alvo)
        )


class VariacoesView(discord.ui.View):
    """Botões para alternar entre as versões do mesmo personagem."""

    def __init__(self, nome_atual: str):
        super().__init__(timeout=None)
        # sem repetidos: o Discord recusa a mensagem inteira se dois botões
        # tiverem o mesmo custom_id
        for nome in list(dict.fromkeys(indice.irmaos(nome_atual)))[:25]:
            custom_id = custom_id_variacao(nome)
            if custom_id is None:
                continue
            attr = indice.herois.get(nome, {}).get("attribute")
            estilo = ESTILO_BOTAO.get(attr, discord.ButtonStyle.primary)
            rotulo = indice.rotulo(nome)
            if len(rotulo) > 80:
                rotulo = rotulo[:77] + "..."
            self.add_item(BotaoVariacao(nome, discord.ui.Button(
                label=rotulo,
                style=estilo,
                disabled=(nome == nome_atual),
                custom_id=custom_id,
            )))
        # Esta view só desenha os botões: quem atende o clique é o
        # BotaoVariacao registrado na subida. Encerrada, o discord.py não a
        # guarda ao enviar a mensagem; antes ficava uma view presa na memória
        # a cada resposta e a cada clique, para sempre (timeout=None).
        self.stop()


# Botões das mensagens enviadas antes de os botões levarem o nome do herói no
# custom_id: o id deles era aleatório e morreu no reinício seguinte. Sem
# resposta, o Discord mostra só "Esta interação falhou"; com esta, a pessoa
# sabe o que fazer. É o único componente que o bot não reconhece: hoje todo
# botão dele é de variação.
AVISO_BOTAO_ANTIGO = ("Esta mensagem é de uma versão antiga do bot e os botões dela não "
                      "funcionam mais. Use `/personagem` de novo para ver as versões do personagem.")


def e_botao_antigo(interaction: discord.Interaction) -> bool:
    if interaction.type is not discord.InteractionType.component:
        return False
    return nome_do_custom_id((interaction.data or {}).get("custom_id")) is None


@bot.listen("on_interaction")
async def responder_botao_antigo(interaction: discord.Interaction):
    if not e_botao_antigo(interaction) or interaction.response.is_done():
        return
    try:
        # só quem clicou vê o aviso; a mensagem original fica como está
        await interaction.response.send_message(AVISO_BOTAO_ANTIGO, ephemeral=True)
    except discord.HTTPException:
        pass


# ========== COMANDOS SLASH ==========
@bot.tree.command(name="personagem", description="Mostra a build média dos jogadores para um personagem")
@app_commands.describe(nome="Nome do personagem (aceita apelidos, ex: voadeira, arby, motokrau)")
async def personagem(interaction: discord.Interaction, nome: app_commands.Range[str, 1, 60]):
    await interaction.response.defer()

    if not indice.pronto:
        await interaction.edit_original_response(
            content="Ainda estou carregando a lista de personagens, tente de novo em instantes."
        )
        return

    alvo = indice.resolver(nome)
    if alvo is None:
        await interaction.edit_original_response(
            # o texto volta escapado: sem markdown nem link mascarado em nome do bot
            content="Não encontrei nenhum personagem parecido com **"
                    f"{discord.utils.escape_markdown(discord.utils.escape_mentions(nome))}**."
        )
        return

    registrar_consulta(alvo, interaction.guild)
    embed, file = await montar_resposta(alvo)
    anexos = [file] if file else []
    await interaction.edit_original_response(
        embed=embed, attachments=anexos, view=VariacoesView(alvo)
    )


@personagem.autocomplete("nome")
async def personagem_autocomplete(interaction: discord.Interaction, current: str):
    if not indice.pronto:
        return []
    return [
        app_commands.Choice(name=indice.rotulo(nome)[:100], value=nome[:100])
        for nome in indice.buscar(current)
    ]


POLITICA_URL = "https://claude.ai/code/artifact/8311de46-f6e3-4a21-94f1-67bff72a24f8"


@bot.tree.command(name="politica", description="Política de privacidade: quais dados o bot usa")
async def politica(interaction: discord.Interaction):
    embed = discord.Embed(
        title="Política de Privacidade",
        description=(
            "O **EpicSevenBuilds** mostra a build média dos jogadores de Epic Seven.\n\n"
            "**O bot não guarda nada seu.** O texto do comando é lido, comparado com a "
            "lista de personagens e descartado na mesma hora.\n\n"
            "• Não armazena o conteúdo de mensagens\n"
            "• Não guarda identificadores de usuários nem cria perfis\n"
            "• Não lê mensagens diretas (DMs)\n"
            "• Não compartilha dados com terceiros\n"
            "• Não usa dados para publicidade ou treino de IA\n\n"
            f"Política completa: {POLITICA_URL}"
        ),
        color=45823,
    )
    embed.set_footer(text="Dados de build: fribbels.github.io/e7/hero-library.html")
    await interaction.response.send_message(embed=embed)


# ========== PREFIXO "!" ==========
@bot.event
async def on_message(message: discord.Message):
    if message.author.bot or not message.content.startswith(PREFIXO):
        return

    consulta = message.content[len(PREFIXO):].strip()
    if not consulta or len(consulta) > 60 or "\n" in consulta:
        return

    # Aqui a correspondência é exata de propósito: com busca aproximada o bot
    # responderia a mensagens comuns que só por acaso começam com "!".
    alvo = indice.resolver_estrito(consulta) if indice.pronto else None
    if alvo is None:
        return

    registrar_consulta(alvo, message.guild)
    async with message.channel.typing():
        embed, file = await montar_resposta(alvo)

    kwargs = {"embed": embed, "view": VariacoesView(alvo)}
    if file:
        kwargs["file"] = file
    await message.channel.send(**kwargs)


# ========== BOT LIFECYCLE & SYNC ==========
INTERVALO_ATUALIZACAO_INDICE_HORAS = 3


@tasks.loop(hours=INTERVALO_ATUALIZACAO_INDICE_HORAS)
async def atualizar_indice():
    """Sem isso, um personagem novo lançado no site só apareceria depois de
    reiniciar o bot: o índice de busca era montado uma única vez, no início.

    get_hero_catalog já tem cache de 24h por conta própria, então rodar isso
    a cada poucas horas é barato — na prática só busca de verdade no site uma
    vez por dia, e nos demais ciclos só relê o que já está em cache. Espera a
    lista nova quando a de ontem venceu: recebendo a cópia velha, o herói novo
    só entraria na volta seguinte, três horas depois."""
    session = await get_http_session()
    catalogo = await e7_api.get_hero_catalog(session, esperar=True)
    antes = len(indice.herois)
    indice.construir(catalogo)
    depois = len(indice.herois)
    if depois != antes:
        print(f"📚 Índice atualizado: {antes} -> {depois} personagens (site mudou)")


@bot.event
async def setup_hook():
    # uma vez só, antes de conectar: é o que faz os botões de variação de
    # mensagens antigas voltarem a responder depois de um reinício
    bot.add_dynamic_items(BotaoVariacao)
    atualizar_indice.start()
    while not indice.pronto:
        await asyncio.sleep(0.2)
    print(f"📚 Índice pronto: {len(indice.herois)} personagens, {len(indice.termos)} termos de busca")


LIMPOS_PATH = str(Path(__file__).resolve().parent / "data" / "guilds_limpas.json")


def _guilds_limpas() -> set:
    try:
        with open(LIMPOS_PATH, "r", encoding="utf-8") as f:
            return set(json.load(f))
    except (OSError, json.JSONDecodeError):
        return set()


def _salvar_guilds_limpas(ids: set):
    try:
        with open(LIMPOS_PATH, "w", encoding="utf-8") as f:
            json.dump(sorted(ids), f)
    except OSError:
        pass


@bot.event
async def on_ready():
    print(f"✅ Bot logado como {bot.user}")
    if PREFIXO_ATIVO:
        print(f'💬 Prefixo "{PREFIXO}" ativo (ex: {PREFIXO}abigail)')
    else:
        print(
            f'💤 Prefixo "{PREFIXO}" inativo: o Discord ainda não liberou o '
            "Message Content Intent. Depois de aprovado, é só reiniciar o bot."
        )

    await bot.tree.sync()
    print("🔁 Comando global /personagem sincronizado.")

    # Remove os comandos antigos (um por personagem) que ficaram registrados por
    # servidor — hoje tudo é coberto pelo /personagem. Guarda quais já foram
    # limpos para não repetir ~100 chamadas de API a cada reinício.
    limpas = _guilds_limpas()
    pendentes = [g for g in bot.guilds if g.id not in limpas]
    if not pendentes:
        print(f"🧹 Nada a limpar ({len(limpas)} servidores já limpos).")
    for guild in pendentes:
        try:
            bot.tree.clear_commands(guild=guild)
            await bot.tree.sync(guild=guild)
            limpas.add(guild.id)
            print(f"🧹 Comandos antigos limpos em: {guild.name} ({guild.id})")
        except Exception as e:
            print(f"⚠️  Não consegui limpar em {guild.name}: {e}")
    _salvar_guilds_limpas(limpas)


def main():
    bot.run(DISCORD_TOKEN)


if __name__ == "__main__":
    main()
