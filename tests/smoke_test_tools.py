"""
Script de Teste Completo do Ecossistema de Ferramentas:
- e7_optimizer (Cálculo de builds nv. 60 e sugestão de Mod Stones)
- e7_gvg (Consultas de counters e registro de batalhas)
- e7_garo (Analytics e filtros de períodos)
- sniffer (Normalização e parsing de equipamentos)
- admin.py (Endpoints da API Flask)
"""

import sys
import os
from pathlib import Path

# Ajusta sys.path: o teste mora em tests/, os módulos que ele exercita ficam na
# raiz do projeto (e o sniffer, em app_desktop/).
BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))
sys.path.insert(0, str(BASE_DIR / "app_desktop"))

import json
from e7 import e7_optimizer
from e7 import e7_gvg
from e7 import e7_garo
from app_desktop.sniffer import normalizar_item, carregar_arquivo_equipamentos
import admin

def testar_otimizador():
    print("\n--- Testando e7_optimizer ---")
    base = e7_optimizer.get_hero_base_stats("Ran")
    assert base is not None, "Falha ao obter status base do Ran"
    print(f"Base do Ran: Atk={base['atk']}, Spd={base['spd']}, Chc={base['chc']}%")

    inv = e7_optimizer.get_sample_inventory()
    assert len(inv) >= 6, "Inventário de exemplo incompleto"
    print(f"Inventário carregado: {len(inv)} peças")

    resultado = e7_optimizer.run_optimizer(
        hero_name="Ran",
        inventory=inv,
        targets={"spd": 250, "atk": 3200, "chc": 100, "chd": 280},
        use_mod_stones=True,
        max_results=3,
    )
    assert len(resultado.get("builds", [])) > 0, "Nenhuma combinação encontrada"
    top1 = resultado["builds"][0]
    print(f"Build Top #1: Rank={top1['rank']}, Score={top1['score']}")
    print(f"Stats finais: Spd={top1['stats']['spd']}, Atk={top1['stats']['atk']}, Sets={top1['stats']['active_sets']}")
    if top1.get("mod_suggestion"):
        print(f"Sugestão de Mod Stone: {top1['mod_suggestion']['motivo']}")

    # Bônus de Impressão/EE: sem ele o cálculo fica abaixo do que o jogo mostra.
    base_r = e7_optimizer.get_hero_base_stats("Ran")
    seis = [i for i in inv if i["slot"] == "Weapon"][:1] + [
        i for s in ("Helm", "Armor", "Necklace", "Ring", "Boot")
        for i in inv if i["slot"] == s
    ][:5]
    sem = e7_optimizer.calculate_build_stats(base_r, seis)
    com = e7_optimizer.calculate_build_stats(base_r, seis, {"hp": 1809, "atk": 120})
    assert com["hp"] - sem["hp"] == 1809, "bônus de Vida do herói não foi somado"
    assert com["atk"] - sem["atk"] == 120, "bônus de Ataque do herói não foi somado"
    print(f"Bônus de Impressão/EE aplicado: +1809 Vida, +120 Ataque")
    print("✅ e7_optimizer OK!")

def testar_motor_fribbels():
    """Motor no modelo do Fribbels: filtro mín/máx, métricas derivadas, 24 conjuntos."""
    print("\n--- Testando o motor de paridade com o Fribbels ---")

    assert len(e7_optimizer.CONJUNTOS) == 24, "faltam conjuntos na tabela"
    for chave in ("set_riposte", "set_warfare", "set_pursuit", "set_weakening", "set_fervor"):
        assert chave in e7_optimizer.SET_INDICE, f"{chave} ausente"

    base = e7_optimizer.get_hero_base_stats("Ran")
    inv = e7_optimizer.get_sample_inventory()

    # Métricas derivadas existem e são coerentes entre si.
    stats = e7_optimizer.calculate_build_stats(base, [i for i in inv][:6])
    for m in e7_optimizer.METRICAS:
        assert m in stats, f"métrica {m} não foi calculada"
    assert stats["ehp"] >= stats["hp"], "vida efetiva não pode ser menor que a vida"
    assert stats["mcdmg"] >= stats["dmg"], "dano crítico máximo tem que superar o dano médio"

    # Conjunto de 2 peças empilha, o de 4 não — a regra do StatCalculator deles.
    def com_conjunto(chave, quantas):
        pecas = []
        for i, slot in enumerate(e7_optimizer.SLOTS):
            pecas.append({"slot": slot, "set": chave if i < quantas else "set_coop",
                          "main_stat": {"type": "att", "value": 0}, "substats": []})
        return e7_optimizer.calculate_build_stats(base, pecas)
    hp2 = com_conjunto("set_max_hp", 2)["hp"]
    hp6 = com_conjunto("set_max_hp", 6)["hp"]
    ganho2 = hp2 - base["hp"]
    assert abs((hp6 - base["hp"]) - ganho2 * 3) <= 3, "conjunto de Vida deveria empilhar 3x com 6 peças"
    atk4 = com_conjunto("set_att", 4)["atk"]
    assert abs(atk4 - (base["atk"] * 1.45)) <= 2, "conjunto de Ataque deveria dar 45%"

    # Busca exaustiva com filtro.
    r = e7_optimizer.otimizar("Ran", inv, filtros={"spd": {"min": 200}},
                              ordenar_por="dmgps", max_results=3)
    assert "erro" not in r, r.get("erro")
    assert r["busca"]["exaustiva"], "a busca precisa varrer tudo que passou pelos filtros"
    assert len(r["builds"]) > 0, "nenhuma build passou no filtro de velocidade"
    for b in r["builds"]:
        assert b["stats"]["spd"] >= 200, "build abaixo do mínimo passou pelo filtro"
    ordem = [b["valor_ordenacao"] for b in r["builds"]]
    assert ordem == sorted(ordem, reverse=True), "resultados fora de ordem"
    print(f"Busca: {r['busca']['combinacoes']} combinações, {r['busca']['aprovadas']} aprovadas")
    print(f"Top #1 por Dano por Velocidade: {r['builds'][0]['valor_ordenacao']}")

    # Filtro impossível tem que devolver zero build, não a build menos ruim.
    vazio = e7_optimizer.otimizar("Ran", inv, filtros={"spd": {"min": 9999}}, max_results=3)
    assert vazio.get("builds") == [], "filtro impossível deveria devolver lista vazia"

    # Um espaço grande pode ser resolvido por limites; se o prazo terminar,
    # a resposta deve identificar a busca parcial sem anunciar confirmação.
    grande = []
    for slot in e7_optimizer.SLOTS:
        for i in range(200):
            grande.append({"id": f"{slot}{i}", "slot": slot, "set": "set_speed", "level": 90,
                           "main_stat": {"type": "att", "value": 500}, "substats": []})
    ampla = e7_optimizer.otimizar("Ran", grande, ordenar_por="cp", segundos=0.1)
    assert ampla['busca']['combinacoes'] > e7_optimizer.LIMITE_COMBINACOES
    assert ampla['busca']['exaustiva'] != ampla['busca']['incompleta']
    if ampla['busca']['incompleta']:
        assert ampla['busca']['motivo_interrupcao'] == 'tempo'
    print("Busca ampla identifica corretamente conclusão ou interrupção: OK")

    # Conjunto exigido tem que SE FORMAR na build. O bug que isto cobre: pedir
    # Crítico devolvia builds sem nenhuma peça de Crítico, porque o pedido só
    # cortava a pool quando os conjuntos fechavam as 6 peças.
    for pedido in (["set_cri"], ["set_speed"], ["set_speed", "set_cri"],
                   ["set_cri", "set_penetrate"]):
        r = e7_optimizer.otimizar("Ran", inv, conjuntos_exigidos=pedido,
                                  ordenar_por="cp", max_results=5)
        assert "erro" not in r, r.get("erro")
        assert r["builds"], f"nenhuma build para {pedido}"
        exigencia = e7_optimizer.exigencia_de_conjuntos(pedido)
        for b in r["builds"]:
            contagem = {}
            for it in b["items"]:
                i = e7_optimizer.SET_INDICE.get(it["set"])
                if i is not None:
                    contagem[i] = contagem.get(i, 0) + 1
            for indice, precisa in exigencia.items():
                assert contagem.get(indice, 0) >= precisa, (
                    f"build de rank {b['rank']} não forma o conjunto pedido {pedido}")
    print("Conjunto exigido se forma de verdade na build: OK")

    # Mesmo conjunto duas vezes soma as peças (Vida + Vida = 4 de Vida).
    assert e7_optimizer.exigencia_de_conjuntos(["set_max_hp", "set_max_hp"]) == {0: 4}
    # Pedido impossível recusa dizendo o motivo, em vez de devolver zero build.
    impossivel = e7_optimizer.otimizar(
        "Ran", inv, conjuntos_exigidos=["set_speed", "set_cri", "set_penetrate"])
    assert "erro" in impossivel and "8 peças" in impossivel["erro"], impossivel
    print("Pedido de conjunto impossível recusa explicando: OK")

    # A resposta precisa ser JSON que o NAVEGADOR aceita. O `json` do Python
    # engole `Infinity`, o `JSON.parse` recusa — então o filtro de ponta aberta
    # devolvia uma resposta completa que matava a tela ao ser lida, e nenhum
    # teste em Python via o problema. `allow_nan=False` é o que reproduz o
    # navegador aqui.
    r = e7_optimizer.otimizar("Ran", inv, filtros={"spd": {"min": 200}, "cp": {"max": 200000}},
                              ordenar_por="dmgps", max_results=3)
    json.dumps(r, allow_nan=False)
    assert r["filtros"]["spd"]["max"] is None, "ponta aberta deveria ir como null"
    assert r["filtros"]["cp"]["min"] is None, "ponta aberta deveria ir como null"
    print("Resposta é JSON válido para o navegador (sem Infinity/NaN): OK")
    print("✅ motor de paridade OK!")


def testar_gvg():
    print("\n--- Testando e7_gvg ---")
    defesas = e7_gvg.get_all_defenses()
    print(f"Defesas cadastradas: {len(defesas)}")
    if not defesas:
        # Estado legítimo: a semente inventada foi arquivada de propósito e o
        # banco só volta a encher quando a comunidade reportar batalhas.
        print("⏭️  banco de GvG vazio (aguardando relatos da comunidade), pulando.")
        return

    torre = ["Ran", "Senya", "Choux"]
    res = e7_gvg.find_defense_by_heroes(torre)
    assert res is not None, "Defesa Ran/Senya/Choux não encontrada"
    assert len(res["counters"]) > 0, "Nenhum counter retornado"
    print(f"Counters encontrados: {len(res['counters'])}")
    top_cnt = res["counters"][0]
    print(f"Counter #1: {top_cnt['heroes']} - WR: {top_cnt['winrate']}% ({top_cnt['wins']}V / {top_cnt['losses']}D)")

    # Teste de registro de batalha
    novo_res = e7_gvg.record_battle_result(torre, top_cnt["heroes"], won=True, reporter="Teste Unitario")
    assert novo_res.get("ok"), "Falha ao registrar batalha"
    print(f"Batalha registrada com sucesso! Novo WR: {novo_res['winrate']}%")
    print("✅ e7_gvg OK!")

def testar_garo():
    print("\n--- Testando e7_garo ---")
    analytics_7d = e7_garo.get_garo_analytics("7d")
    totais = analytics_7d["totais"]
    print(f"Analytics 7d: Skystones={totais['skystones']}, Marcadores={totais['covenant_bookmarks']}, Ouro={totais['gold']}")
    assert totais["skystones"] > 0, "Totais de Skystones zerados"

    # Teste de registro de nova sessão
    sessao = e7_garo.record_shop_session(skystones=300, covenant_packs=5, mystic_packs=1, notes="Teste de Sessão")
    assert sessao.get("ok"), "Falha ao registrar sessão da loja"
    print("✅ e7_garo OK!")

def testar_sniffer_parsing():
    print("\n--- Testando normalização do Sniffer ---")
    raw_item = {
        "gear": "weapon",
        "rank": "Epic",
        "set": "speed",
        "level": 90,
        "name": "Espada Teste",
        "mainStat": {"type": "att", "value": 500},
        "subStats": [
            {"type": "speed", "value": 14},
            {"type": "crit_rate", "value": 8},
            {"type": "crit_dmg", "value": 15},
            {"type": "eff_res", "value": 6}
        ]
    }
    norm = normalizar_item(raw_item)
    assert norm is not None
    assert norm["slot"] == "Weapon"
    assert norm["set"] == "set_speed"
    assert len(norm["substats"]) == 4
    print(f"Item normalizado com sucesso: {norm['name']} ({norm['slot']} - {norm['set']})")
    print("✅ sniffer normalizer OK!")

def testar_endpoints_api():
    print("\n--- Testando Endpoints do Flask (admin.py) ---")
    client = admin.app.test_client()

    # 1. GET /api/inventario/meu — rota do dono. Um visitante tem que levar 401:
    #    o inventário salvo é o equipamento real do dono do painel.
    r = client.get("/api/inventario/meu")
    assert r.status_code == 401, f"a rota do inventário vazou para visitante ({r.status_code})"
    print("GET /api/inventario/meu: OK (401 para visitante, como esperado)")

    # 2. POST /api/otimizador/calcular
    r = client.post("/api/otimizador/calcular", json={
        "heroi": "Ran",
        "metas": {"spd": 250, "atk": 3000, "chc": 100},
        "use_mod_stones": True
    })
    assert r.status_code == 200
    res_otim = r.get_json()
    assert res_otim.get("ok") and len(res_otim["resultado"]["builds"]) > 0
    print(f"POST /api/otimizador/calcular: OK (Retornou {len(res_otim['resultado']['builds'])} builds)")

    # 3. GET /api/gvg/counters
    r = client.get("/api/gvg/counters?h1=Ran&h2=Senya&h3=Choux")
    assert r.status_code == 200
    dados_gvg = r.get_json()
    assert dados_gvg.get("ok")
    print(f"GET /api/gvg/counters: OK (encontrado={dados_gvg.get('encontrado')})")

    # 4. GET /api/garo/stats
    r = client.get("/api/garo/stats?periodo=7d")
    assert r.status_code == 200
    dados_garo = r.get_json()
    assert dados_garo.get("ok") and "totais" in dados_garo.get("dados", {})
    print("GET /api/garo/stats: OK")

    print("✅ Todos os endpoints da API responderam com 200 OK!")

if __name__ == "__main__":
    testar_otimizador()
    testar_motor_fribbels()
    testar_gvg()
    testar_garo()
    testar_sniffer_parsing()
    testar_endpoints_api()
    print("\n🎉 TODOS OS TESTES PASSARAM COM SUCESSO!")
