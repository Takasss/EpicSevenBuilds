"""
Relatos de problema enviados pelo formulário da aba Sobre.

Quem escreve aqui é qualquer visitante, sem login, então tudo o que chega é
tratado como hostil:

* só entram os campos conhecidos, com tipo, tamanho e valores conferidos;
* o texto é guardado como texto puro (nada é interpretado como HTML, link ou
  comando) e passa por uma limpeza que tira caracteres de controle e os
  invisíveis/bidirecionais usados para disfarçar conteúdo;
* há teto por pessoa, teto global por hora e teto de relatos guardados, para
  o formulário não servir para encher o disco nem para spam;
* o IP não é gravado. O limite por pessoa usa um hash com sal sorteado na
  subida do processo, que só existe na memória.

O painel lê e muda o estado (rotas com login no admin.py). Lá o texto é
escrito com `textContent`, nunca como HTML.
"""

import hashlib
import json
import re
import secrets
import threading
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from e7 import e7_atomico

ARQUIVO_RELATOS = Path(__file__).resolve().parent.parent / "data" / "relatos.json"

CATEGORIAS = ("erro", "dado-errado", "sugestao", "outro")
ESTADOS = ("novo", "resolvido")

MENSAGEM_MIN = 10
MENSAGEM_MAX = 1500
MENSAGEM_LINHAS_MAX = 40
CONTATO_MAX = 80

TETO_GUARDADOS = 500             # relatos no arquivo, somando novos e resolvidos
LIMITE_POR_PESSOA = 3            # por janela curta
JANELA_POR_PESSOA = 10 * 60
LIMITE_POR_PESSOA_DIA = 10
LIMITE_GLOBAL_HORA = 60          # todos os visitantes somados
TETO_REMETENTES = 5000           # trava de memória da tabela de limites

ID_VALIDO = re.compile(r"^[0-9a-f]{16}$")

_trava = threading.RLock()
_memoria = None
_sal = secrets.token_hex(16)
_envios = {}                     # marca do remetente -> [instantes]
_envios_globais = []
_recentes = {}                   # hash do texto -> instante (duplicata)


class RelatoInvalido(ValueError):
    """Campo fora do esperado; a mensagem pode ser mostrada ao visitante."""


class LimiteDeRelatos(Exception):
    """Envio recusado por excesso (por pessoa, global ou caixa cheia)."""


def _carregar() -> list:
    global _memoria
    if _memoria is not None:
        return _memoria
    try:
        dados = json.loads(e7_atomico.ler_texto(ARQUIVO_RELATOS))
        lista = dados.get("relatos") if isinstance(dados, dict) else None
        _memoria = [r for r in lista if isinstance(r, dict)] if isinstance(lista, list) else []
    except (OSError, ValueError):
        _memoria = []
    return _memoria


def _gravar() -> None:
    e7_atomico.gravar_json(ARQUIVO_RELATOS, {"relatos": _carregar()}, indent=1)


def limpar_texto(valor: str, multilinha: bool) -> str:
    """Texto puro e visível: sem controle, sem invisível, sem bidi.

    Categoria Unicode C inteira sai (controle, formato, uso privado, não
    atribuído, surrogate): é onde moram o NUL, os escapes de terminal, o
    zero-width e os RLO/LRO que fazem um texto parecer outro. Quebra de linha
    só sobrevive em campo multilinha; tab vira espaço."""
    valor = unicodedata.normalize("NFC", valor.replace("\r\n", "\n").replace("\r", "\n"))
    saida = []
    for ch in valor:
        if ch == "\n":
            saida.append("\n" if multilinha else " ")
        elif ch == "\t":
            saida.append(" ")
        elif unicodedata.category(ch)[0] == "C":
            continue
        elif unicodedata.category(ch) in ("Zl", "Zp"):
            saida.append("\n" if multilinha else " ")
        else:
            saida.append(ch)
    texto = "".join(saida)
    texto = re.sub(r"[^\S\n]+", " ", texto)            # espaços repetidos
    texto = re.sub(r" ?\n ?", "\n", texto)
    texto = re.sub(r"\n{3,}", "\n\n", texto)           # no máximo uma linha em branco
    return texto.strip()


def validar(dados: dict, abas_validas=()) -> dict:
    """Devolve só os campos aceitos, já limpos. Levanta RelatoInvalido."""
    if not isinstance(dados, dict):
        raise RelatoInvalido("envie um objeto JSON válido")

    categoria = dados.get("categoria")
    if not isinstance(categoria, str) or categoria not in CATEGORIAS:
        raise RelatoInvalido("escolha um tipo de relato válido")

    bruto = dados.get("mensagem")
    if not isinstance(bruto, str):
        raise RelatoInvalido("escreva a mensagem")
    if len(bruto) > MENSAGEM_MAX * 2:                  # antes de gastar CPU limpando
        raise RelatoInvalido(f"a mensagem passa de {MENSAGEM_MAX} caracteres")
    mensagem = limpar_texto(bruto, multilinha=True)
    if len(mensagem) < MENSAGEM_MIN:
        raise RelatoInvalido(f"descreva o problema com pelo menos {MENSAGEM_MIN} caracteres")
    if len(mensagem) > MENSAGEM_MAX:
        raise RelatoInvalido(f"a mensagem passa de {MENSAGEM_MAX} caracteres")
    if mensagem.count("\n") >= MENSAGEM_LINHAS_MAX:
        raise RelatoInvalido(f"a mensagem passa de {MENSAGEM_LINHAS_MAX} linhas")

    contato = dados.get("contato", "")
    if contato is None:
        contato = ""
    if not isinstance(contato, str) or len(contato) > CONTATO_MAX * 2:
        raise RelatoInvalido("contato inválido")
    contato = limpar_texto(contato, multilinha=False)
    if len(contato) > CONTATO_MAX:
        raise RelatoInvalido(f"o contato passa de {CONTATO_MAX} caracteres")

    onde = dados.get("onde", "")
    onde = onde if isinstance(onde, str) and onde in abas_validas else ""

    return {"categoria": categoria, "mensagem": mensagem, "contato": contato, "onde": onde}


def _marca(remetente: str) -> str:
    return hashlib.sha256(f"{_sal}|{remetente}".encode("utf-8", "replace")).hexdigest()[:16]


def _conferir_limites(remetente: str, agora: float) -> str:
    """Levanta LimiteDeRelatos; devolve a marca para registrar o envio."""
    marca = _marca(remetente)
    for chave in [m for m, ts in _envios.items() if not ts or agora - ts[-1] > 86400]:
        del _envios[chave]
    meus = [t for t in _envios.get(marca, []) if agora - t < 86400]
    if (sum(1 for t in meus if agora - t < JANELA_POR_PESSOA) >= LIMITE_POR_PESSOA
            or len(meus) >= LIMITE_POR_PESSOA_DIA):
        raise LimiteDeRelatos("muitos relatos seguidos. Tente de novo mais tarde")
    if marca not in _envios and len(_envios) >= TETO_REMETENTES:
        raise LimiteDeRelatos("muitos relatos agora. Tente de novo mais tarde")

    _envios_globais[:] = [t for t in _envios_globais if agora - t < 3600]
    if len(_envios_globais) >= LIMITE_GLOBAL_HORA:
        raise LimiteDeRelatos("muitos relatos agora. Tente de novo mais tarde")
    return marca


def registrar(dados: dict, remetente: str, abas_validas=()) -> dict:
    """Valida, confere os limites e guarda. Devolve o relato guardado.

    `remetente` é o IP de quem enviou; serve só para o limite por pessoa e
    nunca é gravado."""
    relato = validar(dados, abas_validas)
    agora = time.time()
    with _trava:
        marca = _conferir_limites(remetente, agora)
        lista = _carregar()

        # o mesmo texto de novo em pouco tempo (duplo clique, reenvio): aceita
        # sem guardar outra cópia
        impressao = hashlib.sha256(relato["mensagem"].encode("utf-8", "replace")).hexdigest()
        for chave in [h for h, t in _recentes.items() if agora - t > 3600]:
            del _recentes[chave]
        if impressao in _recentes:
            return {"duplicado": True}

        if len(lista) >= TETO_GUARDADOS:
            resolvidos = [r for r in lista if r.get("estado") == "resolvido"]
            if not resolvidos:
                raise LimiteDeRelatos("a caixa de relatos está cheia. Tente de novo mais tarde")
            lista.remove(min(resolvidos, key=lambda r: r.get("criado", "")))

        relato.update(
            id=secrets.token_hex(8),
            criado=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            estado="novo",
        )
        lista.append(relato)
        _gravar()
        _envios.setdefault(marca, []).append(agora)
        _envios_globais.append(agora)
        _recentes[impressao] = agora
        return relato


def listar() -> dict:
    with _trava:
        lista = sorted(_carregar(), key=lambda r: r.get("criado", ""), reverse=True)
        return {
            "relatos": [dict(r) for r in lista],
            "novos": sum(1 for r in lista if r.get("estado") == "novo"),
            "total": len(lista),
            "teto": TETO_GUARDADOS,
        }


def mudar_estado(ident: str, estado: str) -> bool:
    if not ID_VALIDO.match(ident or "") or estado not in ESTADOS:
        return False
    with _trava:
        for r in _carregar():
            if r.get("id") == ident:
                r["estado"] = estado
                _gravar()
                return True
    return False


def apagar(ident: str) -> bool:
    if not ID_VALIDO.match(ident or ""):
        return False
    with _trava:
        lista = _carregar()
        for r in lista:
            if r.get("id") == ident:
                lista.remove(r)
                _gravar()
                return True
    return False
