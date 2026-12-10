"""Publica as builds e o inventário de equipamentos do Samuh.

Uso: python scripts/import_samuh_builds.py caminho/gear.txt
O vínculo é por ID de instância, nunca pelo nome (pode haver heróis repetidos).
O comando publica builds, peças livres e imagens PNG validadas, sem IDs da conta.
Com o conta.json do extrator, as builds também levam artefato, exclusivo,
imprint e a progressão de cada cópia (via e7_taka_builds, sem tocar no arquivo
privado do Taka). O uso programático pode omitir o inventário. O arquivo
original não é alterado.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
import math
import re
from pathlib import Path
import secrets
import sys

# roda como arquivo (`py -3 scripts/x.py`): a raiz do projeto entra no path
# para o `from e7 import ...` achar o pacote
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from e7 import e7_optimizer as motor
from e7.e7_equipment_history import equipment_history

ROOT = Path(__file__).resolve().parent.parent
DESTINO = ROOT / "static" / "samuh-builds.json"
# Ícones das peças, um arquivo por imageId ao lado do snapshot (ver externalizar_imagens).
PASTA_PECAS = "samuh-pecas"
SETS_EN = (
    "Health", "Defense", "Attack", "Speed", "Critical", "Hit", "Destruction",
    "Lifesteal", "Counter", "Resist", "Unity", "Rage", "Immunity", "Penetration",
    "Revenge", "Injury", "Protection", "Torrent", "Reversal", "Riposte", "Warfare",
    "Pursuit", "Weakening", "Fervor",
)


def _id(valor):
    if valor is None or isinstance(valor, bool):
        return ""
    valor = str(valor).strip()
    return "" if valor.lower() in ("", "0", "none", "null", "undefined") else valor


def _numero(valor):
    numero = float(valor)
    if not math.isfinite(numero) or numero < 0 or numero > 1e7:
        raise ValueError("Atributo de equipamento inválido")
    return int(numero) if numero.is_integer() else round(numero, 4)


def _peca(item):
    # O campo enriquecido main já usa 65 para 65%; mainStatValue bruto usa 0.65.
    # O normalizador prioriza main e substats, preservando as unidades corretas.
    raw_slot = str(item.get("slot") or item.get("gear") or "").strip().lower()
    if raw_slot not in motor.SLOT_MAP:
        raise ValueError("Slot de equipamento não reconhecido")
    if not (item.get("main_stat") or item.get("mainStat") or item.get("main")):
        raise ValueError("Use um export com atributos enriquecidos (main e substats)")
    normal = motor.normalize_gear_item(dict(item, main=item["currentMain"]) if item.get("currentMain") else item)
    slot = normal.get("slot")
    conjunto = item.get("f") if item.get("f") in motor.SET_INDICE else normal.get("set")
    if slot not in motor.SLOTS or conjunto not in motor.SET_INDICE:
        raise ValueError(f"Slot ou conjunto não reconhecido: {slot}, {conjunto}")
    main = normal.get("main_stat")
    if not isinstance(main, dict) or main.get("type") not in motor.STAT_TRANSLATIONS:
        raise ValueError("Equipamento sem atributo principal reconhecido")
    subs = []
    originais = item.get("substats") or item.get("subStats") or []
    for indice, sub in enumerate(normal.get("substats", [])):
        if sub.get("type") not in motor.STAT_TRANSLATIONS:
            raise ValueError("Subatributo não reconhecido")
        original = originais[indice] if isinstance(originais, list) and indice < len(originais) else {}
        subs.append({"type": sub["type"], "value": _numero(sub["value"]),
                     "modified": bool(original.get("modified")) if isinstance(original, dict) else False})
    peca = {
        "slot": slot, "set": conjunto, "level": int(_numero(item.get("level", 0))),
        "enhance": int(_numero(item.get("enhance", 0))), "grade": str(item.get("rank") or item.get("grade") or ""),
        "main_stat": {"type": main["type"], "value": _numero(main["value"])},
        "substats": subs,
    }
    peca["historico"] = equipment_history(item, peca)
    return peca


def _data_obtencao(item):
    """Dia (UTC) em que a peça entrou na conta, para o filtro "Recentes".

    O jogo grava `ct` (segundos Unix) na criação da peça: o extrator o deixa em
    `raw.ct`, o Fribbels no topo do item. Aprimorar ou reforjar não muda o
    valor, então isto é data de obtenção, não de alteração. Só o dia vai para
    o arquivo público: a hora exata diria quando o dono joga."""
    bruto = item.get("raw") if isinstance(item.get("raw"), dict) else {}
    ct = item.get("ct", bruto.get("ct"))
    if type(ct) not in (int, float) or not math.isfinite(ct) or not 1.4e9 <= ct <= 4.1e9:
        return None
    return datetime.fromtimestamp(ct, timezone.utc).date().isoformat()


def _base_referencia(info):
    valores = (info.get("calculatedStatus") or {}).get("lv60SixStarFullyAwakened")
    if not valores:
        return None
    campos = {"atk": "atk", "hp": "hp", "def": "def", "spd": "spd",
              "chc": "chc", "chd": "chd", "eff": "eff", "efr": "efr"}
    return {k: _numero(valores[v] * (100 if k in ("chc", "chd", "eff", "efr") else 1))
            for k, v in campos.items()}


def montar_snapshot(dados, catalogo, agora=None, incluir_inventario=False):
    if not isinstance(dados, dict) or not isinstance(dados.get("items"), list) or not isinstance(dados.get("heroes"), list):
        raise ValueError("O arquivo deve conter as listas items e heroes")
    por_codigo = {info["code"]: dict(info, name=nome) for nome, info in catalogo.items() if info.get("code")}
    herois = {}
    for heroi in dados["heroes"]:
        chave = _id(heroi.get("id"))
        if chave:
            if chave in herois:
                raise ValueError("ID de herói duplicado no arquivo")
            herois[chave] = heroi
    equipados = defaultdict(list)
    imagens = {}
    total_imagens = 0
    def arte(item, peca):
        nonlocal total_imagens
        image_id = item.get("imageId")
        image = ((dados.get("assets") or {}).get("images") or {}).get(image_id, {}) if isinstance(image_id,str) else {}
        url = image.get("dataUrl", "") if isinstance(image,dict) else ""
        if not image_id or not re.fullmatch(r"[A-Za-z0-9_]{1,128}",image_id) or not isinstance(url,str) or not url.startswith("data:image/png;base64,"):
            return
        if image_id not in imagens:
            from e7.e7_png import png_dimensions, MAX_ICON_BYTES, MAX_TOTAL_BYTES
            if len(url) > MAX_ICON_BYTES * 2:
                raise ValueError("Ícone acima do limite.")
            png = base64.b64decode(url.split(",",1)[1], validate=True)
            png_dimensions(png)
            total_imagens += len(png)
            if total_imagens > MAX_TOTAL_BYTES:
                raise ValueError("Ícones acima do limite total.")
            imagens[image_id] = url
        peca["imagem"] = image_id
    vistos = set()
    sem_vinculo = 0
    for item in dados["items"]:
        dono = _id(item.get("ingameEquippedId")) or _id(item.get("equippedById")) or _id(item.get("p"))
        if not dono:
            continue
        if dono not in herois or herois[dono].get("code") not in por_codigo:
            sem_vinculo += 1
            continue
        identificador = _id(item.get("ingameId")) or _id(item.get("id"))
        if identificador and identificador in vistos:
            raise ValueError("Equipamento duplicado no arquivo")
        vistos.add(identificador)
        peca = _peca(item)
        arte(item, peca)
        if any(p["slot"] == peca["slot"] for p in equipados[dono]):
            raise ValueError("Duas peças ocupam o mesmo slot de um herói")
        equipados[dono].append(peca)

    personagens = {}
    portadores = {}
    completas = 0
    for identificador in sorted(equipados, key=lambda v: (len(v), v)):
        heroi = herois[identificador]
        codigo = heroi["code"]
        info = por_codigo[codigo]
        grupo = personagens.setdefault(codigo, {"nome": info["name"], "copias": []})
        pecas = sorted(equipados[identificador], key=lambda p: motor.SLOTS.index(p["slot"]))
        contagem = Counter(p["set"] for p in pecas)
        conjuntos = []
        for chave, quantidade in contagem.items():
            indice = motor.SET_INDICE[chave]
            necessarias = motor.SET_PECAS[chave]
            conjuntos.append({"chave": chave, "nome": motor.SET_NOME[chave], "nome_en": SETS_EN[indice],
                              "pecas": quantidade, "necessarias": necessarias, "ativos": quantidade // necessarias})
        base = _base_referencia(info)
        referencia = motor.calculate_build_stats(base, pecas) if base else None
        completa = len(pecas) == 6
        completas += completa
        grupo["copias"].append({
            "copia": len(grupo["copias"]) + 1,
            "estrelas": heroi.get("stars"), "despertar": heroi.get("awaken"),
            "completa": completa, "pecas": pecas, "conjuntos": conjuntos,
            # Referência explícita: o export não contém bônus de imprint/EE/artefato.
            "atributos_referencia": {k: referencia[k] for k in motor.ORDEM_STATS} if referencia else None,
        })
        portadores[identificador] = {"nome":info["name"], "copia":len(grupo["copias"])}
    resultado = {
        "versao": 1, "dono": "Samuh", "importado_em": agora or datetime.now(timezone.utc).isoformat(),
        "resumo": {"personagens_com_build": len(personagens), "copias_com_gear": len(equipados),
                   "builds_completas": completas, "builds_incompletas": len(equipados) - completas,
                   "equipamentos_equipados": sum(map(len, equipados.values())),
                   "equipamentos_sem_vinculo": sem_vinculo, "equipamentos_no_arquivo": len(dados["items"])},
        "personagens": personagens,
    }
    if imagens:
        resultado["imagens"] = imagens
    if incluir_inventario:
        inventario = []
        ids_inventario = set()
        sem_principal = 0
        for item in dados["items"]:
            identificador = _id(item.get("ingameId")) or _id(item.get("id"))
            if identificador and identificador in ids_inventario:
                raise ValueError("Equipamento duplicado no inventário")
            if identificador:
                ids_inventario.add(identificador)
            owner = _id(item.get("ingameEquippedId")) or _id(item.get("equippedById")) or _id(item.get("p"))
            # Peça livre que o extrator não conseguiu resolver (o export de
            # 31/10/2026 trouxe três "ecs28*", recém-lançadas, sem nível nem
            # valor principal: faltava a tabela estática delas). Sem o
            # principal não há o que mostrar, e ela não pertence a nenhuma
            # build — fica fora e entra na contagem. Peça equipada assim
            # continua derrubando a importação: a build ficaria errada.
            if not owner and (item.get("currentMain") or item.get("main") or {}).get("value") is None:
                sem_principal += 1
                continue
            peca = _peca(item)
            arte(item, peca)
            peca["portador"] = portadores.get(owner)
            peca["equipado"] = bool(owner)
            if isinstance(item.get("locked"),bool):
                peca["locked"] = item["locked"]
            if type(item.get("gearScore")) in (int,float):
                peca["pontuacao"] = _numero(item["gearScore"])
            obtido = _data_obtencao(item)
            if obtido:
                peca["obtido_em"] = obtido
            inventario.append(peca)
        resultado["equipamentos"] = inventario
        resultado["resumo"]["equipamentos_livres_sem_principal"] = sem_principal
        resultado["conjuntos_equipamentos"] = [{"chave": key, "nome": motor.SET_NOME[key],
            "nome_en": SETS_EN[motor.SET_INDICE[key]]} for key in sorted({p["set"] for p in inventario})]
        resultado["imagens"] = imagens
    return resultado


def enriquecer_com_conta(resultado, completo):
    """Troca as builds do snapshot pelas do conversor completo
    (`e7_taka_builds.montar_builds`), que lê artefato, exclusivo, imprint e a
    progressão de cada cópia — dados que o export do extrator traz e que este
    importador sozinho descartava.

    Ficam só as cópias com alguma peça, como sempre foi a página: o conversor
    completo inclui toda cópia do catálogo, e a cópia de alimentação sem nada
    equipado viraria "2 cópias" no herói. Os dois ordenam as cópias pelo ID de
    instância, então a numeração filtrada é a mesma do `portador` do
    inventário; isso é conferido peça por peça, e qualquer divergência recusa
    a importação em vez de ligar uma peça à cópia errada."""
    personagens = {}
    for codigo, grupo in completo["personagens"].items():
        copias = [c for c in grupo["copias"] if c["pecas"]]
        for numero, copia in enumerate(copias, 1):
            copia["copia"] = numero
        if copias:
            personagens[codigo] = {"nome": grupo["nome"], "copias": copias}
    assinatura = lambda grupos: {
        (codigo, c["copia"]): sorted((p["slot"], p["set"], p["main_stat"]["type"], p["main_stat"]["value"]) for p in c["pecas"])
        for codigo, g in grupos.items() for c in g["copias"]}
    if assinatura(personagens) != assinatura(resultado["personagens"]):
        raise ValueError("Builds do conversor completo não batem com as do inventário")
    resultado["personagens"] = personagens
    resultado.setdefault("imagens", {}).update(completo.get("imagens") or {})
    copias = [c for g in personagens.values() for c in g["copias"]]
    resultado["resumo"].update({
        "copias_com_artefato": sum(bool(c.get("artefatos")) for c in copias),
        "copias_com_exclusivo": sum(bool(c.get("exclusivo")) for c in copias),
        "imprints_com_modo": sum(bool((c.get("imprint") or {}).get("modo")) for c in copias),
    })
    return resultado


def externalizar_imagens(dados, pasta):
    """Tira os PNGs do snapshot e grava cada um em `pasta/<imageId>.png`.

    Embutidos em base64 eles eram 80% do JSON (1,3 MB de 1,6 MB comprimido, já
    que PNG em base64 quase não comprime) e todo visitante baixava os 286 para
    ver 56 cartões. Como arquivo, cada ícone tem cache próprio de 30 dias e só
    vem quando um cartão o mostra. O `?v=` é o hash do conteúdo: se o jogo
    trocar a arte de um imageId, o endereço muda junto.

    Grava os arquivos antes do JSON, para o snapshot nunca apontar para um
    arquivo que ainda não existe. Arquivos antigos ficam: são inofensivos."""
    from e7.e7_png import png_dimensions
    pasta = Path(pasta)
    imagens = dados.get("imagens") or {}
    for image_id, url in list(imagens.items()):
        if not isinstance(url, str) or not url.startswith("data:image/png;base64,"):
            continue
        if not re.fullmatch(r"[A-Za-z0-9_]{1,128}", image_id):
            raise ValueError("Nome de ícone inválido.")
        png = base64.b64decode(url.split(",", 1)[1], validate=True)
        png_dimensions(png)
        pasta.mkdir(parents=True, exist_ok=True)
        arquivo = pasta / f"{image_id}.png"
        if not arquivo.is_file() or arquivo.read_bytes() != png:
            temporario = arquivo.with_suffix("." + secrets.token_hex(8) + ".tmp")
            try:
                temporario.write_bytes(png)
                temporario.replace(arquivo)
            finally:
                temporario.unlink(missing_ok=True)
        imagens[image_id] = f"/static/{PASTA_PECAS}/{image_id}.png?v={hashlib.sha256(png).hexdigest()[:12]}"
    return dados


def salvar_snapshot(dados, destino):
    destino = Path(destino)
    destino.parent.mkdir(parents=True, exist_ok=True)
    temporario = destino.with_suffix("." + secrets.token_hex(8) + ".tmp")
    try:
        temporario.write_text(json.dumps(dados, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")
        temporario.replace(destino)
    finally:
        temporario.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("arquivo", type=Path)
    parser.add_argument("--destino", type=Path, default=DESTINO)
    args = parser.parse_args()
    bruto = json.loads(args.arquivo.read_text(encoding="utf-8-sig"))
    catalogo = motor.get_herodata()
    if not catalogo:
        raise SystemExit("Catálogo de heróis indisponível em cache/herodata.json")
    resultado = montar_snapshot(bruto, catalogo, incluir_inventario=True)
    if isinstance(bruto.get("artifacts"), list):
        # Export do extrator: artefato, exclusivo e imprint vêm junto. Sem as
        # confirmações locais de imprint, que são da conta do Taka.
        from e7 import e7_taka_builds
        metadata, imprints, exclusivos = e7_taka_builds.extras_de_catalogo(bruto)
        completo = e7_taka_builds.montar_builds(bruto, catalogo, metadata, imprints, {}, exclusivos_info=exclusivos)
        enriquecer_com_conta(resultado, completo)
    externalizar_imagens(resultado, args.destino.parent / PASTA_PECAS)
    salvar_snapshot(resultado, args.destino)
    print(json.dumps(resultado["resumo"], ensure_ascii=False, indent=2))
    print(f"Builds salvas em {args.destino}")


if __name__ == "__main__":
    main()
