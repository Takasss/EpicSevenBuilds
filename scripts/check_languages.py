"""
Verificação Diária de Idiomas (PT / EN) — EpicSevenBuilds
=========================================================
Audita o site inteiro para garantir paridade bilíngue completa:
  1. [PT ➡️ EN]: Conteúdo em português que vaza na versão em inglês (falta data-en ou dicionário).
  2. [EN ➡️ PT]: Conteúdo em inglês que vaza na versão em português (habilidades/artefatos sem tradução,
     textos em inglês fixos na interface sem equivalente em português).
  3. Integridade dos dicionários front-end (public.js e tools.js).
  4. Estado de tradução do Compêndio (habilidades de heróis, exclusivos, artefatos).

Uso:
  py -3 scripts/check_languages.py              -> Auditoria completa com relatório no console e em logs/
  py -3 scripts/check_languages.py --estrito    -> Sai com código 1 se houver vazamentos graves
  py -3 scripts/check_languages.py --json       -> Emite apenas o resumo estruturado em JSON
"""

import sys
import os
import re
import json
from datetime import datetime
from pathlib import Path

# Força UTF-8 na saída do terminal
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
LOGS_DIR = RAIZ / "logs"
LOGS_DIR.mkdir(exist_ok=True)
ARQ_LOG = LOGS_DIR / "verificacao_idiomas.log"
ARQ_JSON = LOGS_DIR / "verificacao_idiomas.json"

# Nomes próprios, marcas e siglas que são iguais em PT e EN (não são vazamentos)
IGNORAR_TERMOS = {
    "epic seven", "epic seven builds", "epicsevenbuilds", "discord", "youtube", "twitch", "rta",
    "gvg", "pve", "pvp", "fribbels", "bebam água cup", "bba cup", "samuh",
    "samuhgamer", "tier maker", "tier list", "json", "txt", "png", "svg",
    "ctrl", "k", "s", "a", "b", "c", "d", "ss", "cr", "pc", "hp", "atk", "def",
    "speed", "eff", "res", "cd", "aoe", "ai", "ia", "utc-3", "api", "url"
}

# Palavras indicativas de português para detecção heurística
PALAVRAS_PT = {
    "não", "são", "para", "com", "uma", "um", "seu", "sua", "seus", "suas",
    "mais", "todos", "todas", "sobre", "escolha", "carregar", "salvar", "fechar",
    "excluir", "adicionar", "buscar", "filtros", "filtro", "herói", "heróis",
    "habilidade", "habilidades", "personagem", "personagens", "equipamento",
    "equipamentos", "estatísticas", "partida", "partidas", "vitórias", "derrotas",
    "média", "horário", "adversários", "recorrentes", "clique", "veja", "dados",
    "recarga", "conjunto", "conjuntos", "artefato", "artefatos", "linha", "linhas",
    "curadoria", "mostrar", "ocultar", "puro", "prontidão", "combate"
}

# Palavras indicativas de inglês
PALAVRAS_EN = {
    "the", "and", "with", "from", "for", "your", "all", "select", "choose",
    "stats", "skills", "gear", "matches", "average", "builds", "recommended",
    "damage", "attack", "health", "defense", "speed", "critical", "effectiveness",
    "resistance", "current", "season", "recent", "search", "loading", "save",
    "clear", "delete", "toggle", "hero", "heroes", "artifact", "artifacts"
}


# ==============================================================================
# 1. PARSER DOS DICIONÁRIOS JAVASCRIPT
# ==============================================================================
def extrair_dicionario_js(caminho: Path, nome_var: str) -> dict:
    if not caminho.exists():
        return {}
    conteudo = caminho.read_text(encoding="utf-8")
    m = re.search(r'(?:const|let|var)\s+' + nome_var + r'\s*=\s*\{([\s\S]*?)\n\};', conteudo)
    if not m:
        return {}
    res = {}
    for linha in m.group(1).splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("//"):
            continue
        matches = re.findall(r'(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([a-zA-Z0-9_]+))\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"', linha)
        for g1, g2, v in matches:
            chave = g1 if g1 else g2
            res[chave] = v
    return res


def carregar_dicionarios():
    pub = RAIZ / "static" / "public.js"
    fer = RAIZ / "static" / "tools.js"
    return {
        "ESTATICO_EN": extrair_dicionario_js(pub, "ESTATICO_EN"),
        "UI_EN": extrair_dicionario_js(pub, "UI_EN"),
        "PLACEHOLDER_EN": extrair_dicionario_js(pub, "PLACEHOLDER_EN"),
        "STAT_TRANSLATIONS_EN": extrair_dicionario_js(fer, "STAT_TRANSLATIONS_EN"),
        "SET_NOMES_EN": extrair_dicionario_js(fer, "SET_NOMES_EN"),
        "MOTIVOS_ABERTURA_EN": extrair_dicionario_js(fer, "MOTIVOS_ABERTURA_EN"),
        "EFEITOS_BUFFS_EN": extrair_dicionario_js(fer, "EFEITOS_BUFFS_EN"),
    }


# ==============================================================================
# 2. VERIFICAÇÃO DO HTML (public_page.html)
# ==============================================================================
def verificar_html(dicionarios: dict) -> tuple:
    from bs4 import BeautifulSoup, Comment, NavigableString

    caminho = RAIZ / "templates" / "public_page.html"
    if not caminho.exists():
        return [], []

    html = caminho.read_text(encoding="utf-8")
    soup = BeautifulSoup(html, "html.parser")

    # Remove comentários, scripts, estilos e tags puramente gráficas
    for c in soup.find_all(string=lambda t: isinstance(t, Comment)):
        c.extract()

    estatico = dicionarios["ESTATICO_EN"]
    ui = dicionarios["UI_EN"]
    placeholders = dicionarios["PLACEHOLDER_EN"]

    vazamentos_pt_em_en = []
    vazamentos_en_em_pt = []

    for el in soup.find_all(True):
        if el.name in ["script", "style", "svg", "path", "head", "meta", "link", "title", "code"]:
            continue

        # 1. Atributos traduzíveis: placeholder, title, aria-label
        for attr in ["placeholder", "title", "aria-label"]:
            if not el.has_attr(attr):
                continue
            val = el[attr].strip()
            if not val or len(val) < 2:
                continue
            val_norm = re.sub(r'\s+', ' ', val)

            # Verifica se está traduzido
            traduzido = False
            if el.has_attr("data-en"):
                alvo = el.get("data-en-alvo") or "texto"
                if (attr == "placeholder" and alvo == "placeholder") or \
                   (attr == "title" and alvo == "titulo") or \
                   (attr == "aria-label" and alvo == "aria-label"):
                    traduzido = True

            if val in placeholders or val_norm in placeholders or \
               val in estatico or val_norm in estatico or \
               val in ui or val_norm in ui:
                traduzido = True

            if not traduzido:
                # Checa se o atributo está em português
                palavras = set(re.findall(r'\b[a-zA-ZáàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]+\b', val.lower()))
                tem_pt = bool(palavras & PALAVRAS_PT) or bool(re.search(r'[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]', val))
                if tem_pt and val.lower() not in IGNORAR_TERMOS:
                    vazamentos_pt_em_en.append({
                        "tipo": f"atributo [{attr}]",
                        "tag": el.name,
                        "seletor": f"#{el.get('id')}" if el.get('id') else f".{'.'.join(el.get('class', []))}",
                        "texto": val,
                        "motivo": f"Atributo {attr} em português sem tradução no modo EN"
                    })

        # 2. Conteúdo de texto do elemento
        if el.has_attr("data-en"):
            # O elemento possui sua própria tradução EN
            continue

        # Se algum ancestral tem data-en com alvo HTML, ele traduz o bloco inteiro
        ancestral = el.parent
        tem_ancestral_html = False
        while ancestral and ancestral.name != "[document]":
            if ancestral.has_attr("data-en") and ancestral.get("data-en-alvo") == "html":
                tem_ancestral_html = True
                break
            ancestral = ancestral.parent
        if tem_ancestral_html:
            continue

        for child in el.children:
            if not isinstance(child, NavigableString):
                continue
            txt = str(child).strip()
            if not txt or len(txt) < 2:
                continue
            txt_norm = re.sub(r'\s+', ' ', txt)

            # Verifica se existe no dicionário estático
            if txt in estatico or txt_norm in estatico or txt in ui or txt_norm in ui:
                continue

            palavras = set(re.findall(r'\b[a-zA-ZáàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]+\b', txt.lower()))
            if txt.lower() in IGNORAR_TERMOS or not palavras:
                continue

            # Detecta português não traduzido (PT vazando em EN)
            tem_pt = bool(palavras & PALAVRAS_PT) or bool(re.search(r'[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]', txt))
            if tem_pt:
                vazamentos_pt_em_en.append({
                    "tipo": "texto HTML",
                    "tag": el.name,
                    "seletor": f"#{el.get('id')}" if el.get('id') else (f".{'.'.join(el.get('class', []))}" if el.get('class') else ""),
                    "texto": txt_norm,
                    "motivo": "Texto em português no HTML sem atributo data-en ou entrada no dicionário"
                })

            # Detecta inglês estático na marcação padrão PT (EN vazando em PT)
            tem_en = bool(palavras & PALAVRAS_EN) and not tem_pt
            if tem_en and len(palavras) >= 2 and txt.lower() not in IGNORAR_TERMOS:
                # Se não tem tradução PT e parece inglês puro
                vazamentos_en_em_pt.append({
                    "tipo": "texto em inglês no HTML",
                    "tag": el.name,
                    "seletor": f"#{el.get('id')}" if el.get('id') else (f".{'.'.join(el.get('class', []))}" if el.get('class') else ""),
                    "texto": txt_norm,
                    "motivo": "Texto aparenta estar em inglês direto no HTML (versão padrão PT)"
                })

    return vazamentos_pt_em_en, vazamentos_en_em_pt


# ==============================================================================
# 3. VERIFICAÇÃO DOS DICIONÁRIOS FRONT-END
# ==============================================================================
def verificar_dicionarios(dicionarios: dict) -> list:
    problemas = []

    for nome_dict, mapa in dicionarios.items():
        for k, v in mapa.items():
            if not v or not str(v).strip():
                problemas.append({
                    "dicionario": nome_dict,
                    "chave": k,
                    "problema": "Valor de tradução vazio"
                })
                continue

            # Checa variáveis no formato {{variable}}
            qtd_k_var = k.count("{{variable}}")
            qtd_v_var = v.count("{{variable}}")
            if qtd_k_var != qtd_v_var:
                problemas.append({
                    "dicionario": nome_dict,
                    "chave": k,
                    "problema": f"Contagem de {{variable}} divergente ({qtd_k_var} na chave, {qtd_v_var} na tradução)"
                })

            # Checa se português vazou no valor em inglês (ex: palavras tipicamente em PT no valor)
            palavras_v = set(re.findall(r'\b[a-zA-ZáàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]+\b', v.lower()))
            pt_no_en = palavras_v & {"não", "para", "com", "escolha", "habilidade", "herói", "heróis", "selecione", "partida"}
            if pt_no_en and k.lower() not in IGNORAR_TERMOS:
                problemas.append({
                    "dicionario": nome_dict,
                    "chave": k,
                    "problema": f"Palavras em português encontradas na tradução em inglês: {list(pt_no_en)}"
                })

    return problemas


# ==============================================================================
# 4. VERIFICAÇÃO DO COMPÊNDIO (Heróis, Habilidades, Exclusivos, Artefatos)
# ==============================================================================
def verificar_compendio() -> dict:
    from e7 import e7_codex as c

    traducoes = c.traducoes()

    herois = c.herois()
    artefatos = c.artefatos()

    pendencias_skills = []
    pendencias_exclusivos = []
    pendencias_artefatos = []
    pendencias_historias = []

    # 1. Habilidades de heróis
    for hid, h in herois.items():
        nome_heroi = h.get("nome") or h.get("name") or hid
        for s in h.get("skills") or []:
            s_nome = s.get("nome", "Skill")
            for campo in ["nome", "texto", "alma_texto"]:
                t = s.get(campo)
                if t and t not in traducoes:
                    pendencias_skills.append({
                        "heroi": nome_heroi,
                        "skill": s_nome,
                        "campo": campo,
                        "trecho": t[:80] + "..." if len(t) > 80 else t
                    })
            for grupo in ("buff", "debuff", "efeitos"):
                for efeito in s.get(grupo) or []:
                    for campo in ("nome", "texto"):
                        t = efeito.get(campo)
                        if t and t not in traducoes:
                            pendencias_skills.append({"heroi": nome_heroi, "skill": s_nome,
                                                      "campo": grupo + "." + campo, "trecho": t[:80]})

        ee = h.get("ex_equip")
        if ee:
            if ee.get("nome") and ee["nome"] not in traducoes:
                pendencias_exclusivos.append({"heroi": nome_heroi, "campo": "ex_equip.nome",
                                             "trecho": ee["nome"]})
            if ee.get("texto") and ee["texto"] not in traducoes:
                pendencias_exclusivos.append({
                    "heroi": nome_heroi,
                    "campo": "ex_equip.texto",
                    "trecho": ee["texto"][:80] + "..." if len(ee["texto"]) > 80 else ee["texto"]
                })
            for e in ee.get("efeitos") or []:
                if e.get("texto") and e["texto"] not in traducoes:
                    pendencias_exclusivos.append({
                        "heroi": nome_heroi,
                        "campo": "ex_equip.efeito",
                        "trecho": e["texto"][:80] + "..." if len(e["texto"]) > 80 else e["texto"]
                    })

    # 2. Artefatos
    for aid, a in artefatos.items():
        nome_art = a.get("name") or aid
        for grupo in ("buff", "debuff", "common"):
            for efeito in a.get(grupo) or []:
                for campo in ("name", "description"):
                    t = efeito.get(campo)
                    if t and t not in traducoes:
                        pendencias_artefatos.append({"artefato": nome_art,
                                                    "campo": grupo + "." + campo, "trecho": t[:80]})
        desc = a.get("description")
        if desc and desc not in traducoes:
            pendencias_artefatos.append({
                "artefato": nome_art,
                "campo": "description",
                "trecho": desc[:80] + "..." if len(desc) > 80 else desc
            })
        story = a.get("story")
        if story and story not in traducoes:
            pendencias_historias.append({
                "artefato": nome_art,
                "campo": "story",
                "trecho": story[:80] + "..." if len(story) > 80 else story
            })

    total_pendencias = len(pendencias_skills) + len(pendencias_exclusivos) + len(pendencias_artefatos) + len(pendencias_historias)
    total_traducoes = len(traducoes)

    return {
        "total_traducoes_armazenadas": total_traducoes,
        "total_pendencias": total_pendencias,
        "skills": pendencias_skills,
        "exclusivos": pendencias_exclusivos,
        "artefatos": pendencias_artefatos,
        "historias": pendencias_historias,
    }


# ==============================================================================
# 5. VERIFICAÇÃO DE BUILDS E CARDS DE PERSONAGENS
# ==============================================================================
def verificar_builds_cards() -> list:
    """Verifica se os dados das builds públicas (sets, artefatos e ficha) estão devidamente traduzidos."""
    problemas = []
    try:
        import admin
        app = admin.app.test_client()
        for nome_heroi in ["Politis", "Sea Phantom Politis"]:
            res = app.get(f"/api/heroi/{nome_heroi}")
            if res.status_code != 200:
                continue
            data = res.get_json()
            card = data.get("card", {})
            for art in card.get("artifacts", []):
                if not art.get("nome_pt") and not art.get("name_pt"):
                    problemas.append(f"[{nome_heroi}] Artefato {art.get('name')} sem tradução nome_pt")
            for combo in card.get("set_combos", []):
                if not combo.get("text_pt") and not combo.get("texto_pt"):
                    problemas.append(f"[{nome_heroi}] Combo {combo.get('text')} sem text_pt")
            for hab in data.get("ficha", {}).get("habilidades", []):
                if hab.get("nome") in ["Call of the Stars", "Astral Guide", "Starfall", "Graceful Gesture", "Phantom's Waltz", "Fanatic Ball"]:
                    problemas.append(f"[{nome_heroi}] Habilidade {hab.get('nome')} ainda em inglês na ficha")
    except Exception as e:
        problemas.append(f"Erro ao auditar builds/cards: {e}")
    return problemas


# ==============================================================================
# 6. EXECUÇÃO DA AUDITORIA COMPLETA E RELATÓRIO
# ==============================================================================

def executar_auditoria():
    agora = datetime.now()
    ts = agora.strftime("%d/%m/%Y %H:%M:%S")

    dicionarios = carregar_dicionarios()
    vazamentos_pt_en, vazamentos_en_pt = verificar_html(dicionarios)
    problemas_dict = verificar_dicionarios(dicionarios)
    compendio = verificar_compendio()
    problemas_builds = verificar_builds_cards()

    total_alertas = len(vazamentos_pt_en) + len(vazamentos_en_pt) + len(problemas_dict) + compendio["total_pendencias"] + len(problemas_builds)

    # Monta estrutura de dados do relatório
    dados_relatorio = {
        "data_hora": ts,
        "status": "OK" if total_alertas == 0 else "PENDENCIAS_ENCONTRADAS",
        "total_alertas": total_alertas,
        "resumo": {
            "html_pt_em_en": len(vazamentos_pt_en),
            "html_en_em_pt": len(vazamentos_en_pt),
            "dicionarios_erros": len(problemas_dict),
            "builds_cards_erros": len(problemas_builds),
            "compendio_skills_faltando": len(compendio["skills"]),
            "compendio_exclusivos_faltando": len(compendio["exclusivos"]),
            "compendio_artefatos_faltando": len(compendio["artefatos"]),
            "compendio_historias_faltando": len(compendio["historias"]),
        },
        "detalhes": {
            "vazamentos_pt_em_en": vazamentos_pt_en,
            "vazamentos_en_em_pt": vazamentos_en_pt,
            "problemas_dicionarios": problemas_dict,
            "problemas_builds": problemas_builds,
            "compendio": compendio
        }
    }

    # Grava JSON estruturado
    with open(ARQ_JSON, "w", encoding="utf-8") as f:
        json.dump(dados_relatorio, f, ensure_ascii=False, indent=2)

    # Grava LOG legível
    linhas_log = [
        f"======================================================================",
        f" RELATÓRIO DIÁRIO DE VERIFICAÇÃO DE IDIOMAS (PT <-> EN)",
        f" Data/Hora: {ts}",
        f" Status: {'✅ 100% CONFORME' if total_alertas == 0 else f'⚠️ {total_alertas} PENDÊNCIAS ENCONTRADAS'}",
        f"======================================================================",
        f"",
        f"1. PÁGINA HTML (public_page.html):",
        f"   - Português vazando no modo EN (sem data-en/dicionário): {len(vazamentos_pt_en)}",
        f"   - Inglês vazando no modo PT: {len(vazamentos_en_pt)}",
    ]

    if vazamentos_pt_en:
        linhas_log.append("\n   [DETALHE: Português vazando na versão em Inglês]")
        for item in vazamentos_pt_en:
            linhas_log.append(f"     * <{item['tag']}{item['seletor']}>: \"{item['texto']}\"")

    if vazamentos_en_pt:
        linhas_log.append("\n   [DETALHE: Inglês vazando na versão padrão Português]")
        for item in vazamentos_en_pt:
            linhas_log.append(f"     * <{item['tag']}{item['seletor']}>: \"{item['texto']}\"")

    linhas_log.extend([
        f"",
        f"2. DICIONÁRIOS FRONT-END (public.js / tools.js):",
        f"   - Problemas encontrados: {len(problemas_dict)}",
    ])
    if problemas_dict:
        for p in problemas_dict:
            linhas_log.append(f"     * [{p['dicionario']}] {p['chave']}: {p['problema']}")

    linhas_log.extend([
        f"",
        f"3. CARDS DE BUILD DOS PERSONAGENS (Sets e Artefatos):",
        f"   - Problemas encontrados: {len(problemas_builds)}",
    ])
    if problemas_builds:
        for pb in problemas_builds:
            linhas_log.append(f"     * {pb}")

    linhas_log.extend([
        f"",
        f"4. COMPÊNDIO DO JOGO (Heróis e Artefatos):",
        f"   - Total de traduções válidas no cache: {compendio['total_traducoes_armazenadas']}",
        f"   - Textos em inglês aguardando tradução para PT-BR: {compendio['total_pendencias']}",
        f"     * Habilidades de heróis: {len(compendio['skills'])}",
        f"     * Equipamentos exclusivos: {len(compendio['exclusivos'])}",
        f"     * Descrição de artefatos: {len(compendio['artefatos'])}",
        f"     * Histórias de artefatos: {len(compendio['historias'])}",
    ])

    if compendio["skills"]:
        linhas_log.append("\n   [HERÓIS COM HABILIDADES PENDENTES DE TRADUÇÃO]")
        herois_pendentes = sorted(set(x["heroi"] for x in compendio["skills"]))
        for h in herois_pendentes:
            linhas_log.append(f"     * {h}")

    if compendio["artefatos"]:
        linhas_log.append("\n   [ARTEFATOS PENDENTES DE TRADUÇÃO]")
        art_pendentes = sorted(set(x["artefato"] for x in compendio["artefatos"]))
        for a in art_pendentes:
            linhas_log.append(f"     * {a}")

    linhas_log.append("\n======================================================================\n")

    log_txt = "\n".join(linhas_log)
    with open(ARQ_LOG, "a", encoding="utf-8") as f:
        f.write(log_txt)

    return dados_relatorio, log_txt


def main():
    estrito = "--estrito" in sys.argv or "--strict" in sys.argv
    apenas_json = "--json" in sys.argv

    dados, relatorio_txt = executar_auditoria()

    if apenas_json:
        print(json.dumps(dados, ensure_ascii=False, indent=2))
    else:
        print(relatorio_txt)

    if estrito and dados["total_alertas"] > 0:
        sys.exit(1)
    sys.exit(0)


if __name__ == "__main__":
    main()
