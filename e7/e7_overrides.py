"""
Edições manuais por personagem.

O bot continua puxando tudo do site automaticamente; este módulo guarda apenas
o que foi ajustado à mão no painel e aplica por cima do resultado automático.
Quem não tem edição salva continua 100% automático, e apagar a edição volta
sozinho para os dados do site.
"""

import json
import threading
from pathlib import Path

from e7 import e7_atomico

OVERRIDES_PATH = Path(__file__).resolve().parent.parent / "data" / "overrides.json"

CAMPOS_STATS = (
    "avg_atk", "avg_def", "avg_hp", "avg_spd",
    "avg_crit_rate", "avg_crit_dmg", "avg_eff", "avg_res",
)

_lock = threading.RLock()
_cache_dados = None
_cache_mtime = 0.0


def carregar() -> dict:
    """Lê do disco apenas quando o mtime muda: o painel roda em outro processo,
    então o bot precisa enxergar a edição assim que ela é salva, sem reiniciar,
    mas sem pagar custo de parse JSON se nada mudou."""
    global _cache_dados, _cache_mtime
    try:
        mtime = OVERRIDES_PATH.stat().st_mtime
    except OSError:
        return {}
    if _cache_dados is not None and mtime == _cache_mtime:
        return _cache_dados
    try:
        dados = json.loads(e7_atomico.ler_texto(OVERRIDES_PATH))
        _cache_dados = dados if isinstance(dados, dict) else {}
        _cache_mtime = mtime
        return _cache_dados
    except (OSError, ValueError):
        return {}


def salvar_tudo(dados: dict) -> None:
    global _cache_dados, _cache_mtime
    with _lock:
        # troca atômica com re-tentativa: no Windows o replace falha se um
        # leitor estiver com o arquivo aberto naquele instante
        e7_atomico.gravar_json(OVERRIDES_PATH, dados, indent=2, sort_keys=True)
        try:
            _cache_mtime = OVERRIDES_PATH.stat().st_mtime
        except OSError:
            _cache_mtime = 0.0
        _cache_dados = dados


def obter(nome: str) -> dict:
    return carregar().get(nome, {})


def salvar(nome: str, edicao: dict) -> None:
    # A transação inclui leitura e alteração. Não muda o cache compartilhado
    # antes de a gravação terminar, nem perde outra edição simultânea.
    with _lock:
        dados = dict(carregar())
        if edicao:
            dados[nome] = edicao
        else:
            dados.pop(nome, None)
        salvar_tudo(dados)


def limpar(nome: str) -> None:
    with _lock:
        dados = dict(carregar())
        if dados.pop(nome, None) is not None:
            salvar_tudo(dados)


def resumo_vazio() -> dict:
    """Base de um herói sem resumo automático: mesmas chaves que o resumo do
    fribbels traz, sem número nenhum (None = "—" na tela) e sem amostra."""
    base = {campo: None for campo in CAMPOS_STATS}
    base.update(set_combos=[], artifacts=[], sample_size=0)
    return base


def aplicar(nome: str, resumo: dict, edicao: dict = None,
            mesmo_sem_automatico: bool = False) -> dict:
    """Devolve o resumo com a edição manual por cima. Não altera o original.

    Sem resumo automático devolve None — a menos que `mesmo_sem_automatico`
    seja pedido e exista edição: aí a edição vale por cima de `resumo_vazio()`,
    em vez de ficar salva sem aparecer em lugar nenhum (o painel usa isto; o
    bot continua dizendo que não há builds)."""
    if resumo is None and not mesmo_sem_automatico:
        return None
    if edicao is None:
        edicao = obter(nome)
    if resumo is None:
        if not edicao:
            return None
        resumo = resumo_vazio()
    if not edicao:
        return resumo

    resultado = dict(resumo)

    stats = edicao.get("stats") or {}
    for campo in CAMPOS_STATS:
        if campo in stats and stats[campo] is not None:
            resultado[campo] = stats[campo]

    if edicao.get("artifacts"):
        resultado["artifacts"] = [dict(a) for a in edicao["artifacts"]]
    if edicao.get("set_combos"):
        resultado["set_combos"] = [dict(c) for c in edicao["set_combos"]]

    # ícones grandes que ficam na frente da arte do personagem
    if edicao.get("featured_artifact"):
        resultado["featured_artifact"] = dict(edicao["featured_artifact"])
    if edicao.get("featured_set"):
        resultado["featured_set"] = dict(edicao["featured_set"])

    resultado["editado"] = True
    return resultado
