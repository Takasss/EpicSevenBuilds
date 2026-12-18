"""Private, display-only snapshot from an explicitly selected account export.

Reads the account export given as argument.
Account identifiers, raw packets and unequipped inventory never enter the view.
"""
import argparse
import base64
from collections import defaultdict
from datetime import datetime, timezone
from functools import lru_cache
import json
import math
from pathlib import Path
import re

from e7 import e7_optimizer as motor
from scripts.import_samuh_builds import _base_referencia, montar_snapshot, salvar_snapshot
from e7.e7_png import MAX_ICON_BYTES, MAX_TOTAL_BYTES, png_dimensions
from app_desktop.extractor_imprint import imprint_mode_info
from app_desktop.extractor_exclusive import exclusive_values, exclusive_bonus, PUBLIC_TO_WIRE
from app_desktop.extractor_progression import calculate_base, progression, valid_progression

SNAPSHOT_PATH = Path(__file__).resolve().parent.parent / "cache" / "taka-builds.json"

# Ícone só de pasta local do site: o cache espelhado ou a arte tirada do jogo.
ICONE_LOCAL = re.compile(r"/(?:assets/icons|static/jogo)/[A-Za-z0-9_.-]+")


def e_autosave_fribbels(dados):
    heroes = dados.get("heroes") if isinstance(dados, dict) else None
    return (isinstance(heroes, list) and "artifacts" not in dados
            and all(isinstance(h, dict) and "equipment" in h and "code" not in h for h in heroes))


def converter_autosave_fribbels(dados, catalogo):
    """Autosave do otimizador do Fribbels -> formato do extrator.

    O autosave guarda as peças dentro de cada herói e não traz código de herói,
    artefato, imprint nem ícones: o código sai do nome no catálogo e o resto
    fica como não informado na página.
    """
    codigos = {nome: info.get("code") for nome, info in catalogo.items()}
    heroes, items = [], []
    for hero in dados["heroes"]:
        code = codigos.get(hero.get("name"))
        identity = str(hero.get("id") or "")
        if not code or not identity:
            continue
        heroes.append({"id": identity, "code": code, "stars": hero.get("stars"), "awaken": None})
        for item in (hero.get("equipment") or {}).values():
            # O main do Fribbels já é o valor no nível atual de aprimoramento.
            items.append(dict(item, equippedById=identity, ingameEquippedId=None, currentMain=item.get("main")))
    return {"generatedAt": datetime.now(timezone.utc).isoformat(), "heroes": heroes, "items": items, "artifacts": []}


IMPRINT_STATS = {"att": "atk", "max_hp": "hp", "def": "def", "speed": "spd",
                 "att_rate": "atk_pct", "max_hp_rate": "hp_pct", "def_rate": "def_pct",
                 "cri": "chc", "cri_dmg": "chd", "acc": "eff", "res": "efr", "coop": "dac"}
IMPRINT_PERCENT = {"att_rate", "max_hp_rate", "def_rate", "cri", "cri_dmg", "acc", "res", "coop"}


def imprint_da_copia(hero, tabela, confirmations=None):
    imprint = hero.get("imprint") or {}
    grade = imprint.get("grade")
    grade = grade if imprint.get("status") in ("confirmed", "calculated") and grade in ("D", "C", "B", "A", "S", "SS", "SSS") else None
    # Older server exports explicitly contain mode=null. Re-evaluate their raw
    # options with the current verified mapping instead of freezing that null.
    activation = imprint
    if imprint.get("mode") not in ("self", "team") or imprint.get("modeStatus") not in ("confirmed", "calculated"):
        activation = imprint_mode_info(hero.get("raw"), confirmations)
    mode = activation.get("mode")
    mode = mode if activation.get("modeStatus") in ("confirmed", "calculated") and mode in ("self", "team") else None
    result = {"grau": grade, "modo": {"self": "proprio", "team": "time"}.get(mode),
              "atributo": None, "contabilizado": False}
    bonus = {}
    if not grade or not mode:
        return result, bonus
    row = (tabela or {}).get("concentracao" if mode == "self" else "liberacao", {})
    kind = row.get("tipo")
    value = dict(row.get("graus") or []).get(grade)
    if kind not in IMPRINT_STATS or type(value) not in (int, float) or not math.isfinite(value) or value < 0:
        return result, bonus
    value = round(value * 100, 6) if kind in IMPRINT_PERCENT else value
    result["atributo"] = {"type": kind, "value": value}
    if mode == "self":
        result["contabilizado"] = True
        bonus[IMPRINT_STATS[kind]] = value
    return result, bonus


@lru_cache(maxsize=1)
def catalogo_progressao():
    from e7 import e7_codex
    return {code: {"rarity": hero.get("rarity"), "camp": hero.get("stats", {}),
                   "nodes": [{gain["tipo"]: gain["valor"] for gain in node["ganhos"]}
                             for node in e7_codex.despertar(hero)]}
            for code, hero in e7_codex.herois().items()}


def progressao_da_copia(hero, info, catalogo):
    raw = hero.get("raw") if isinstance(hero.get("raw"), dict) else {}
    stars = hero.get("stars", raw.get("g"))
    awaken = hero.get("awaken")
    if awaken is None and raw:
        awaken = raw.get("z", 0)
    captured = dict(raw, g=stars, z=awaken)
    if hero.get("experience") is not None:
        captured["exp"] = hero["experience"]
    metadata = catalogo.get(hero.get("code"), {})
    value = hero.get("progression")
    if not valid_progression(value, stars, awaken):
        value = progression(captured, metadata.get("rarity") or hero.get("baseRarity"),
                            metadata.get("camp", {}), metadata.get("nodes", []))
    result = {"nivel": value.get("level"), "nivel_maximo": value.get("maxLevel"),
              "estrelas": stars, "despertar": awaken, "atributos_base": None,
              "base_status": "referencia_60", "bonus_catalogo": {}}
    base = _base_referencia(info)
    if valid_progression(value, stars, awaken):
        base = dict(value["baseStats"])
        # Preserve catalog bonuses already included before this correction (e.g.
        # Specialty Change). Do not silently infer a captured skill-tree state.
        # The per-copy level and awakening are always calculated independently.
        reference = _base_referencia(info)
        if reference and metadata.get("nodes"):
            fully_awakened = calculate_base(metadata["camp"], metadata["nodes"], 60, 6, 6)
            extra = {key: round(reference[key] - fully_awakened[key], 6) for key in reference
                     if abs(reference[key] - fully_awakened[key]) > 0.000001}
            for key, amount in extra.items():
                base[key] += amount
            result["bonus_catalogo"] = extra
        result["base_status"] = "capturada"
    result["atributos_base"] = base
    return result


def montar_builds(dados, catalogo, artefatos_info=None, imprints_info=None, confirmations=None, progressao_info=None, exclusivos_info=None):
    if not isinstance(dados, dict) or not all(isinstance(dados.get(k), list) for k in ("heroes", "items", "artifacts")):
        raise ValueError("Use o conta.json gerado pelo extrator.")
    metadata = artefatos_info or {}
    progressao_info = catalogo_progressao() if progressao_info is None else progressao_info
    by_code = {v["code"]: (name, v) for name, v in catalogo.items() if v.get("code")}
    gear, artifacts, exclusives = defaultdict(list), defaultdict(list), defaultdict(list)
    for key, target in (("items", gear), ("artifacts", artifacts), ("exclusiveEquipment", exclusives)):
        seen = set()
        entries = dados.get(key, [])
        if not isinstance(entries, list):
            raise ValueError("Lista de equipamentos inválida no arquivo.")
        for item in entries:
            identity = str(item.get("id") or item.get("ingameId") or "")
            if not identity or identity in seen:
                raise ValueError("Item sem ID ou duplicado no arquivo.")
            seen.add(identity)
            owner = str(item.get("equippedById") or item.get("ingameEquippedId") or "")
            if owner and owner != "0":
                target[owner].append(item)
    result = {"versao": 1, "dono": "Taka", "importado_em": dados.get("generatedAt"),
              "personagens": {}, "imagens": {}}
    images = (dados.get("assets") or {}).get("images", {})
    total_images = 0
    seen_heroes = set()
    for hero in sorted(dados["heroes"], key=lambda h: (len(str(h.get("id"))), str(h.get("id")))):
        identity, code = str(hero.get("id") or ""), hero.get("code")
        if not identity or identity in seen_heroes:
            raise ValueError("Personagem sem ID ou duplicado no arquivo.")
        seen_heroes.add(identity)
        if code not in by_code:
            continue  # Non-playable units have no character page.
        name, info = by_code[code]
        items, images_by_slot = [], {}
        for raw in gear[identity]:
            current = raw.get("currentMain")
            if not current or not isinstance(current.get("value"), (int, float)):
                if raw.get("enhance") != 15:
                    raise ValueError("Equipamento sem atributo atual. Gere um novo JSON no extrator.")
                current = raw.get("main")
            item = dict(raw, main=current)
            items.append(item)
            image_id = raw.get("imageId")
            image = images.get(image_id, {})
            url = image.get("dataUrl", "")
            if image_id and re.fullmatch(r"[A-Za-z0-9_]{1,128}", image_id) and url.startswith("data:image/png;base64,"):
                if image_id not in result["imagens"]:
                    if len(url) > MAX_ICON_BYTES * 2:
                        raise ValueError("Ícone acima do limite.")
                    png = base64.b64decode(url.split(",", 1)[1], validate=True)
                    png_dimensions(png)
                    total_images += len(png)
                    if total_images > MAX_TOTAL_BYTES:
                        raise ValueError("Ícones acima do limite total.")
                    result["imagens"][image_id] = url
                images_by_slot[motor.normalize_gear_item(item)["slot"]] = image_id
        if items:
            single = montar_snapshot({"heroes": [hero], "items": items}, {name: info})
            copy = single["personagens"][code]["copias"][0]
        else:
            copy = {"estrelas": hero.get("stars"), "despertar": hero.get("awaken"), "completa": False,
                    "pecas": [], "conjuntos": [], "atributos_referencia": None}
        for piece in copy["pecas"]:
            piece["imagem"] = images_by_slot.get(piece["slot"])
        copy["imprint"], imprint_bonus = imprint_da_copia(hero, (imprints_info or {}).get(code), confirmations)
        copy["bonus_imprint"] = imprint_bonus
        copy["artefatos"] = []
        for artifact in artifacts[identity]:
            acode = artifact.get("code", "")
            if not re.fullmatch(r"ef[A-Za-z0-9_]{1,40}", acode):
                raise ValueError("Código de artefato inválido.")
            extra = metadata.get(acode, {})
            icon = extra.get("icone")
            # Only local catalog icons, never URLs supplied by the account file.
            if not isinstance(icon, str) or not ICONE_LOCAL.fullmatch(icon):
                icon = None
            stats = [{"type": s["type"], "value": s["value"]} for s in artifact.get("stats", [])
                     if s.get("type") in ("Attack", "Health") and type(s.get("value")) in (int, float)
                     and math.isfinite(s["value"]) and 0 <= s["value"] < 1e7]
            level = artifact.get("level")
            copy["artefatos"].append({"nome": extra.get("nome") or artifact.get("name") or acode,
                "nome_pt": extra.get("nome_pt"), "icone": icon,
                "nivel": level if type(level) is int and 0 <= level <= 30 else None, "atributos": stats})
        bonus = {"atk": 0, "hp": 0}
        copy["artefato_contabilizado"] = all(
            {s["type"] for s in a["atributos"]} == {"Attack", "Health"} for a in copy["artefatos"])
        for artifact in copy["artefatos"]:
            for stat in artifact["atributos"]:
                bonus[{"Attack": "atk", "Health": "hp"}[stat["type"]]] += stat["value"]
        copy["bonus_artefato"] = bonus
        if len(exclusives[identity]) > 1:
            raise ValueError("Dois equipamentos exclusivos vinculados à mesma cópia.")
        copy["exclusivo"] = None
        copy["bonus_exclusivo"] = {}
        for item in exclusives[identity]:
            ecode = item.get("code", "")
            if not isinstance(ecode, str) or not re.fullmatch(r"exc[A-Za-z0-9_]{1,40}", ecode):
                raise ValueError("Código de equipamento exclusivo inválido.")
            values = exclusive_values(item)
            extra = (exclusivos_info or {}).get(ecode, {})
            icon = extra.get("icone")
            if not isinstance(icon, str) or not ICONE_LOCAL.fullmatch(icon):
                icon = None
            copy["exclusivo"] = {"nome": extra.get("nome"), "nome_pt": extra.get("nome_pt"), "icone": icon,
                "atributos": [{"type": PUBLIC_TO_WIRE[s["type"]], "value": s["value"]} for s in values["stats"]],
                "opcao_habilidade": (values["skillOption"] or {}).get("variant"),
                "contabilizado": values["statsStatus"] == "captured"}
            copy["bonus_exclusivo"] = exclusive_bonus(values)
        copy.update(progressao_da_copia(hero, info, progressao_info))
        base = copy["atributos_base"]
        if base and (copy["pecas"] or copy["base_status"] == "capturada"):
            # Own imprint percentages use the hero base. Artifact flat stats
            # share the final rounding, but are never multiplied by imprint.
            combined = dict(bonus)
            for additions in (imprint_bonus, copy["bonus_exclusivo"]):
                for stat, value in additions.items():
                    combined[stat] = combined.get(stat, 0) + value
            totals = motor.calculate_build_stats(base, copy["pecas"], heroi_bonus=combined)
            copy["atributos_referencia"] = {key: totals[key] for key in motor.ORDEM_STATS}
        group = result["personagens"].setdefault(code, {"nome": name, "copias": []})
        copy["copia"] = len(group["copias"]) + 1
        group["copias"].append(copy)
    copies = [c for h in result["personagens"].values() for c in h["copias"]]
    result["resumo"] = {
        "personagens_com_build": sum(any(c["pecas"] for c in h["copias"]) for h in result["personagens"].values()),
        "builds_completas": sum(c["completa"] for c in copies),
        "equipamentos_equipados": sum(len(c["pecas"]) for c in copies),
    }
    return result


@lru_cache(maxsize=1)
def _ler_snapshot(path, mtime, size, file_id):
    if size > 48 * 1024 * 1024:
        raise ValueError("Arquivo de builds acima do limite.")
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if data.get("versao") != 1 or data.get("dono") != "Taka":
        raise ValueError("Arquivo de builds inválido.")
    return data


def carregar_snapshot():
    stat = SNAPSHOT_PATH.stat()
    return _ler_snapshot(str(SNAPSHOT_PATH), stat.st_mtime_ns, stat.st_size, stat.st_ino)


def extras_de_catalogo(dados):
    """Nome, ícone e tabelas locais de artefato, imprint e exclusivo para os
    códigos do arquivo. Separado do `main` porque o importador público do
    Samuh usa o mesmo conversor sem gravar em `SNAPSHOT_PATH`, que é a conta
    do Taka."""
    from e7 import e7_codex
    from e7 import e7_image
    pt = e7_codex.nomes_pt().get("artefatos", {})
    anunciados = e7_codex.nomes_en_artefatos()

    def icone(code):
        # Artefato recém-lançado ainda não tem ícone no espelho: o servidor usa
        # a arte tirada do jogo (static/jogo), que não existe no PC onde este
        # importador roda. Se o compêndio conhece o código, aponta para lá; sem
        # o arquivo, a ficha mostra o nome no lugar da imagem.
        local = e7_image.icone_artefato_local(code)
        if local or code not in anunciados or not re.fullmatch(r"ef[A-Za-z0-9_]{1,40}", code):
            return local
        return f"/static/jogo/artifact_{code}_ico.webp"
    metadata = {a["code"]: {"nome_pt": pt.get(a["code"]), "icone": icone(a["code"])}
                for a in dados.get("artifacts", [])}
    imprint_catalog = {code: e7_codex.imprints(hero) for code, hero in e7_codex.herois().items()}
    exclusive_catalog = {}
    for item in dados.get("exclusiveEquipment", []):
        match = re.fullmatch(r"exc([0-9]{4})01", item.get("code", ""))
        if match:
            code = "c" + match[1]
            extra = (e7_codex.herois().get(code, {}).get("ex_equip") or {})
            exclusive_catalog[item["code"]] = {"nome": extra.get("nome"),
                "icone": e7_image.local_icon_url(f"ee_{code}.webp")}
    return metadata, imprint_catalog, exclusive_catalog


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("arquivo", type=Path)
    args = parser.parse_args()
    if args.arquivo.stat().st_size > 48 * 1024 * 1024:
        parser.error("Arquivo acima do limite.")
    dados = json.loads(args.arquivo.read_text(encoding="utf-8-sig"))
    catalogo = motor.get_herodata()
    if not catalogo:
        parser.error("Catálogo de heróis indisponível.")
    if e_autosave_fribbels(dados):
        dados = converter_autosave_fribbels(dados, catalogo)
    metadata, imprint_catalog, exclusive_catalog = extras_de_catalogo(dados)
    confirmation_path = SNAPSHOT_PATH.parent / "extractor_imprint_confirmations.json"
    confirmations = json.loads(confirmation_path.read_text(encoding="utf-8")) if confirmation_path.is_file() else {}
    snapshot = montar_builds(dados, catalogo, metadata, imprint_catalog, confirmations, exclusivos_info=exclusive_catalog)
    salvar_snapshot(snapshot, SNAPSHOT_PATH)
    print(json.dumps(snapshot["resumo"], ensure_ascii=False))
    print(f"Builds internas salvas em {SNAPSHOT_PATH}")


if __name__ == "__main__":
    main()
