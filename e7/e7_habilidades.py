"""Dano, cura e barreira de cada habilidade, no formato que o otimizador usa.

Junta duas fontes que o site já guarda em disco: os multiplicadores do catálogo
do Fribbels (`cache/herodata.json`) e a ficha do compêndio
(`cache/codex/herois.json`), de onde vêm os aprimoramentos da habilidade, o dano
adicional e o que o catálogo erra ou não diz: golpe que nunca (ou sempre) dá
crítico, que acerta todos, que cresce com a Vida do alvo. A conta com esses
números está em `danoDasHabilidades`, no static/otimizador-motor.js.

O que depende do momento da luta (vida perdida, número de debuffs, atributo do
alvo) e o equipamento exclusivo ficam de fora; só a penetração que cresce na luta
entra, no máximo, porque o catálogo a traz assim. O número é uma régua para
comparar builds, não o dano exato.
"""
import math
import re

from e7 import e7_codex, e7_optimizer

# campo do catálogo -> campo que vai para o navegador
_ESCALAS = {"selfAtkScaling": "atk", "selfHpScaling": "hp", "selfDefScaling": "def"}
_DANO = {**_ESCALAS, "rate": "rate", "pow": "pow", "selfSpdScaling": "spd", "increasedValue": "aumento", "penetration": "penetra",
         "cdmgIncrease": "dano_critico", "extraSelfAtkScaling": "extra_atk", "extraSelfHpScaling": "extra_hp", "extraSelfDefScaling": "extra_def"}
# nome no catálogo -> (tipo, campos do aprimoramento, palavra da linha dele no compêndio, como o
# equipamento exclusivo diz que é ele que dá o efeito). Tamarinne e Bernard têm um campo só deles.
_CURA = (("enh_healing_eff", "enh_heal_ab_up"), "heal", re.compile(r"\brecovers\b", re.I))
_BARREIRA = (("enh_barrier_strength", "enh_c3162_2"), "barrier", re.compile(r"\bgrants [^.]*\bbarrier\b", re.I))
_EFEITOS = {"heal": ("cura", *_CURA), "soulburn heal": ("cura_alma", *_CURA), "barrier": ("barreira", *_BARREIRA)}
_NO_TEXTO = {"heal": "recover", "barrier": "barrier"}      # como a própria habilidade fala do efeito

_SEM_CRITICO = re.compile(r"cannot trigger a critical hit", re.I)
_SEMPRE_CRITICO = re.compile(r"successful attack always results in a critical hit", re.I)
_TODOS = re.compile(r"\battacks? all enemies", re.I)
_VIDA_DO_OUTRO = re.compile(r"\b(?:target|enemy|ally)'s max health", re.I)
_VIDA_PROPRIA = re.compile(r"caster's max health", re.I)
_ATAQUE_EXTRA = re.compile(r"\n\s*\*\*[^*\n]+\*\*[^:\n]{0,40}:")     # linha "**Nome do golpe extra**: ..."
_AO_ATACAR = re.compile(r"when attacking[^.]*cannot trigger a critical hit", re.I)
_ADICIONAL = re.compile(r"^additional damage: ([\d.]+)%(?: of)? (?:caster's|self) (attack|max health|defense)", re.I | re.M)
_ATRIBUTO = {"attack": "extra_atk", "max health": "extra_hp", "defense": "extra_def"}

# `pow` mais os aprimoramentos dá 1,30 em nove de cada dez habilidades do jogo:
# é a estimativa para herói novo, que ainda não está no compêndio.
_POW_COMPLETO = 1.3

# O que nem o catálogo nem uma regra sobre o texto acertam, por herói.
_A_MAO = {
    ("c5149", 2): {"critico": False, "penetra": 1, "do_s1": True},      # Lethe: é o golpe extra do S1, descrito lá
    ("c2048", 2): {"do_s1": True},                                      # Silver Blade Aramintha: idem
    # não atacam: Luna, Yoonryoung e Requiemroar na S2, Hataan na S3
    ("c1066", 2): None, ("c3134", 2): None, ("c3075", 2): None, ("c3091", 3): None,
    # penetração escrita no texto que falta no catálogo. Sem regra: em outros heróis a mesma frase fala de outro golpe
    ("c2148", 1): {"penetra": 1}, ("c2148", 3): {"penetra": 1},         # Tidal Rift Elvira, pela passiva
    ("c5128", 2): {"penetra": 0.5}, ("c2047", 2): {"penetra": 0.5},     # Argent Waves Hwayoung, Martial Artist Ken
    ("c2082", 3): {"penetra": 0.5}, ("c1146", 2): {"penetra": 0.3},     # Top Model Luluca (o mínimo), Benimaru
    # números em que o compêndio, mais detalhado, discorda do catálogo
    ("c1154", 2): {"pow": 1.3}, ("c1114", 2): {"rate": 0.8, "pow": 1.3},    # Byblis, Rem
    ("c2005", 1): {"hp": 0, "alvos": 1},                                # Celestial Mercedes: um alvo, sem Vida
}
# Curas em que o aprimoramento soma à porcentagem, e barreira que já vem aprimorada no catálogo.
_SOMA_DIRETO, _JA_APRIMORADA = {("c3003", 2), ("c4003", 2)}, {("c1082", 2)}


def _numeros(bruto: dict, campos: dict) -> dict:
    """Só os campos preenchidos, já com o nome curto."""
    saida = {}
    for origem, destino in campos.items():
        valor = bruto.get(origem)
        if isinstance(valor, (int, float)) and math.isfinite(valor) and valor:
            saida[destino] = valor
    return saida


def _limpo(texto: str) -> str:
    """O texto da habilidade sem as marcas de negrito, buff e debuff."""
    return re.sub(r"\*\*|\+\+|--", "", texto or "").replace("\u2019", "'")


def _somar(skill: dict, vale) -> float:
    # um valor negativo é turno de recarga: a fonte já trocou o nome de um deles
    return sum(m["valor"] for m in skill.get("melhorias") or [] if vale(m) and 0 < (m.get("valor") or 0) < 1)


def _melhoria_do_dano(skills: dict, n: int, pow_: float) -> float:
    if not skills.get(n) or n == 1 and not skills[n].get("melhorias"):
        return max(0, _POW_COMPLETO - pow_)     # todo S1 tem aprimoramento de dano: sem nenhum, a ficha está incompleta
    nome = skills[n].get("nome")
    total = _somar(skills[n], lambda m: m.get("campo") == "enh_damage_dealt" or str(m.get("nome")).startswith("damage dealt"))
    for outro, skill in skills.items():         # "damage dealt by Falling Strike and Get Lost!", na ficha do S1
        if outro != n and nome:
            total += _somar(skill, lambda m: str(m.get("nome")).startswith("damage dealt by ") and nome in m["nome"])
    return total


def _dano(bruto: dict, skills: dict, n: int, nunca_critica: bool, pow_s1=None):
    skill, golpes = skills.get(n) or {}, bruto.get("hitTypes") or []
    inteiro, passiva = _limpo(skill.get("texto")), skill.get("passiva")
    # fora das passivas, o que vem depois de "**Nome**:" fala do golpe extra, não deste
    texto = inteiro if passiva else _limpo(_ATAQUE_EXTRA.split(skill.get("texto") or "")[0])
    efeito = {"tipo": "dano", **_numeros(bruto, _DANO)}
    for quanto, de_que in _ADICIONAL.findall(skill.get("multiplicadores") or "")[:1]:
        efeito.setdefault(_ATRIBUTO[de_que.lower()], float(quanto) / 100)
    if _VIDA_DO_OUTRO.search(inteiro) and not _VIDA_PROPRIA.search(inteiro):
        efeito.pop("hp", None)      # o catálogo guarda a escala com a Vida do alvo no mesmo campo
    if not golpes or "pow" not in efeito or not efeito.keys() & {"rate", "atk", "hp", "def", "extra_atk", "extra_hp", "extra_def"}:
        return None     # não ataca, ou só escala com algo do alvo
    efeito["melhoria"] = round(_melhoria_do_dano(skills, n, efeito["pow"]), 4)
    if passiva and not efeito["melhoria"] and efeito["pow"] == pow_s1 and not _ATAQUE_EXTRA.search(skill.get("texto") or ""):
        # passiva que ataca com o próprio S1 (contra-ataque, golpe extra): leva os aprimoramentos dele
        efeito["melhoria"] = round(_melhoria_do_dano(skills, 1, pow_s1), 4)
    efeito["alvos"] = 3 if passiva and _TODOS.search(inteiro) else bruto.get("targets") or 1
    efeito["critico"] = "crit" in golpes and not (nunca_critica or not passiva and _SEM_CRITICO.search(texto))
    if efeito["critico"] and _SEMPRE_CRITICO.search(texto):
        efeito["critico"] = "sempre"
    if bruto.get("note") == "S1 proc":
        efeito["do_s1"] = True      # o golpe é um extra que o S1 solta, guardado como S2
    return efeito


def _suporte(opcao: dict, skill: dict, qual: tuple, exclusivo: str = ""):
    """Cura ou barreira de uma habilidade, já com os aprimoramentos. `exclusivo` é o que o equipamento exclusivo faz nela."""
    achado, escalas = _EFEITOS.get(str(opcao.get("name") or "").partition(" ")[2]), _numeros(opcao, _ESCALAS)
    if not achado or not escalas:
        return None
    tipo, campos, palavra, da_no_exclusivo = achado
    texto, linhas = _limpo(skill.get("texto")), (skill.get("multiplicadores") or "").split("\n")
    if any(palavra in linha.lower() and re.search(r"\bEE\b", linha) for linha in linhas) \
            or da_no_exclusivo.search(exclusivo) and _NO_TEXTO[palavra] not in texto.lower():
        return None     # só existe com o equipamento exclusivo
    ganho = 0 if qual in _JA_APRIMORADA else _somar(skill, lambda m: m.get("campo") in campos)
    efeito = {"tipo": tipo, **{k: round(v + ganho if qual in _SOMA_DIRETO else v * (1 + ganho), 5) for k, v in escalas.items()}}
    # de quem é a Vida: a linha do efeito na ficha diz melhor que o texto, que pode falar de dois efeitos
    linha = next((x for x in linhas if f"{palavra} strength" in x.lower() and ("soulburn" in x.lower()) == tipo.endswith("_alma")), None)
    if "hp" in efeito and (re.search(r"target(?:'s)? max h", linha, re.I) if linha else _VIDA_DO_OUTRO.search(texto)):
        efeito["de_quem_recebe"] = True
    return efeito


def do_heroi(heroi: dict, ficha) -> list:
    """Os efeitos de S1, S2 e S3 (`None` quando a habilidade não tem número)."""
    skills = {s.get("indice"): s for s in (ficha or {}).get("skills") or []}
    nunca = any(_AO_ATACAR.search(_limpo(s.get("texto"))) for s in skills.values())
    brutas, exclusivos = heroi.get("skills") or {}, ((ficha or {}).get("ex_equip") or {}).get("efeitos") or []
    saida = []
    for n in (1, 2, 3):
        bruto, qual = brutas.get(f"S{n}") or {}, (heroi.get("code"), n)
        dano = _dano(bruto, skills, n, nunca, (brutas.get("S1") or {}).get("pow"))
        if dano and qual in _A_MAO:
            dano = _A_MAO[qual] and {**dano, **_A_MAO[qual]}
        efeitos = [dano] if dano else []
        exclusivo = " ".join(_limpo(e.get("texto")) for e in exclusivos if e.get("skill") == n)
        for efeito in filter(None, (_suporte(o, skills.get(n) or {}, qual, exclusivo) for o in bruto.get("options") or [])):
            if efeito["tipo"] == "barreira" and any(e["tipo"] == "barreira" for e in efeitos):
                efeito["tipo"] = "barreira_alma"    # a segunda é a mesma barreira com Queima de Alma
            efeitos.append(efeito)
        saida.append(efeitos or None)
    return saida


_pronto = (None, None, {})     # catálogo, compêndio e o que saiu deles


def todas() -> dict:
    """{código do herói: [S1, S2, S3]}, só de quem tem ao menos uma com número."""
    global _pronto
    catalogo, fichas = e7_optimizer.get_herodata(), e7_codex.herois()
    # os dois são o mesmo objeto até o arquivo mudar no disco
    if _pronto[0] is catalogo and _pronto[1] is fichas:
        return _pronto[2]
    por_nome = {f.get("name"): f for f in fichas.values()}
    saida = {}
    for nome, heroi in catalogo.items():
        habilidades = do_heroi(heroi, fichas.get(heroi.get("code")) or por_nome.get(nome))
        if heroi.get("code") and any(habilidades):
            saida[heroi["code"]] = habilidades
    _pronto = (catalogo, fichas, saida)
    return saida
