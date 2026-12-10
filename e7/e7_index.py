"""
Índice de heróis: descobre quais personagens existem (catálogo do site),
como agrupá-los em versões do mesmo personagem, e como encontrá-los por
nome oficial ou apelido em português.
"""

import json
import unicodedata
from pathlib import Path

from e7 import e7_api

BASE_DIR = Path(__file__).resolve().parent.parent

# (emoji, cor do embed) por elemento do jogo.
ELEMENTOS = {
    "fire":  ("🔥", 16711680),
    "ice":   ("💧", 3447003),
    "wind":  ("🍃", 65280),
    "light": ("🌟", 15844367),
    "dark":  ("🌙", 9936031),
    "aether": ("🌀", 13212648),
}
ELEMENTO_PADRAO = ("✨", 45823)


def norm(texto: str) -> str:
    """minúsculas e sem acento, para busca tolerante a digitação."""
    texto = unicodedata.normalize("NFKD", texto.lower())
    return "".join(c for c in texto if not unicodedata.combining(c))


def carregar_personagens() -> dict:
    with open(BASE_DIR / "data" / "characters.json", "r", encoding="utf-8") as f:
        return json.load(f)


def carregar_apelidos() -> dict:
    caminho = BASE_DIR / "data" / "aliases.json"
    if not caminho.exists():
        return {}
    with open(caminho, "r", encoding="utf-8") as f:
        return json.load(f)


class HeroIndex:
    """O catálogo do site é a fonte da verdade sobre quais heróis existem;
    o characters.json fornece o agrupamento curado das versões."""

    def __init__(self):
        self.herois = {}      # nome oficial -> dados do site
        self.grupos = {}      # chave do grupo -> [nomes oficiais]
        self.grupo_de = {}    # nome oficial -> chave do grupo
        self.termos = []      # [(termo normalizado, nome oficial)]
        self.exato = {}       # termo normalizado -> nome oficial
        self.pronto = False

    def construir(self, catalogo: dict, personagens: dict = None, apelidos: dict = None):
        if personagens is None:
            personagens = carregar_personagens()
        if apelidos is None:
            apelidos = carregar_apelidos()

        self.herois = catalogo
        nomes_site = set(catalogo)
        # montados à parte e trocados no fim: reaproveitar os dicionários da
        # chamada anterior fazia o passo 2 pular os heróis auto-agrupados (já
        # estavam em `grupo_de`) enquanto o passo 1 reescrevia os grupos curados
        # sem eles, e a cada reconstrução (a cada 3 h no bot) os heróis novos
        # sumiam das variações; e quem lê durante a reconstrução não vê meio índice
        grupos, grupo_de = {}, {}

        # 1) grupos vindos do characters.json (curados manualmente)
        ultima_palavra = {}
        for cmd, dados in personagens.items():
            membros = []
            for var in dados["variacoes"].values():
                nome = e7_api.hero_name_from_title(var["title"])
                if nome in nomes_site:
                    membros.append(nome)
            if membros:
                grupos[cmd] = membros
                for nome in membros:
                    grupo_de[nome] = cmd
                    ultima_palavra.setdefault(nome.split()[-1].lower(), cmd)

        # 2) heróis novos do site: entram no grupo existente quando o sobrenome
        #    bate (ex: "Tidal Rift Elvira" -> grupo da Elvira); senão viram um
        #    grupo próprio.
        for nome in sorted(nomes_site):
            if nome in grupo_de:
                continue
            chave = nome.split()[-1].lower()
            cmd = ultima_palavra.get(chave)
            if cmd is None:
                cmd = f"auto:{chave}"
                ultima_palavra[chave] = cmd
            grupos.setdefault(cmd, []).append(nome)
            grupo_de[nome] = cmd

        # 3) termos de busca: nome oficial + apelidos em português
        termos = {}
        for nome in nomes_site:
            termos.setdefault(norm(nome), nome)
        for apelido, nome in apelidos.items():
            if nome in nomes_site:
                termos.setdefault(norm(apelido), nome)

        # o índice exato também aceita a forma sem espaços, porque no prefixo
        # o pessoal escreve "!guardcaptainkrau" tanto quanto "!guard captain krau"
        exato = dict(termos)
        for termo, nome in termos.items():
            exato.setdefault(termo.replace(" ", ""), nome)

        self.grupos = grupos
        self.grupo_de = grupo_de
        self.exato = exato
        self.termos = sorted(termos.items())
        self.pronto = True

    def elemento(self, nome: str):
        attr = self.herois.get(nome, {}).get("attribute")
        return ELEMENTOS.get(attr, ELEMENTO_PADRAO)

    def rotulo(self, nome: str) -> str:
        emoji, _cor = self.elemento(nome)
        return f"{nome} {emoji}"

    def irmaos(self, nome: str):
        """Outras versões do mesmo personagem (para os botões)."""
        chave = self.grupo_de.get(nome)
        if not chave:
            return [nome]
        return self.grupos.get(chave, [nome])

    def resolver(self, consulta: str):
        """Nome oficial para uma consulta livre, ou None. Cai para busca
        aproximada quando não há correspondência exata."""
        alvo = self.resolver_estrito(consulta)
        if alvo:
            return alvo
        resultados = self.buscar(consulta, limite=1)
        return resultados[0] if resultados else None

    def resolver_estrito(self, consulta: str):
        """Só correspondência exata (nome oficial ou apelido). Usado no prefixo
        "!", onde uma busca aproximada responderia a mensagens comuns do chat."""
        q = norm(consulta).strip()
        return self.exato.get(q) or self.exato.get(q.replace(" ", ""))

    def buscar(self, consulta: str, limite: int = 25):
        q = norm(consulta).strip()
        if not q:
            return sorted(self.herois)[:limite]

        comeca, contem, vistos = [], [], set()
        for termo, nome in self.termos:
            if nome in vistos:
                continue
            if termo.startswith(q):
                comeca.append(nome)
                vistos.add(nome)
            elif q in termo:
                contem.append(nome)
                vistos.add(nome)
        return (comeca + contem)[:limite]
