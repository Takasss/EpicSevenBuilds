"""
Gravação atômica de JSON que sobrevive ao Windows.

`Path.replace` falha com PermissionError quando outra thread está com o
destino aberto para leitura (no Windows não dá para trocar um arquivo aberto).
Sem re-tentativa isso virava 500 e o dado gravado era perdido. Aqui a troca é
tentada de novo por alguns milissegundos, o texto é codificado ANTES de criar o
arquivo temporário (um surrogate solto não deixa mais `.tmp` órfão pela metade)
e o temporário é sempre removido se algo falhar.
"""

import atexit
import json
import secrets
import threading
import time
from pathlib import Path

TENTATIVAS = 12
ESPERA_INICIAL = 0.002


def substituir(tmp, destino, tentativas: int = TENTATIVAS) -> None:
    """Path.replace com re-tentativa curta e crescente em PermissionError.
    Qualquer outro OSError sobe na hora (o chamador não muda seu cache)."""
    espera = ESPERA_INICIAL
    for n in range(tentativas):
        try:
            Path(tmp).replace(destino)
            return
        except PermissionError:
            if n == tentativas - 1:
                raise
            time.sleep(espera)
            espera = min(espera * 2, 0.1)


def codificar_json(dados, **kwargs) -> bytes:
    """JSON em UTF-8 sempre válido: surrogate solto vira U+FFFD em vez de
    estourar UnicodeEncodeError no meio da gravação."""
    kwargs.setdefault("ensure_ascii", False)
    texto = json.dumps(dados, **kwargs)
    return texto.encode("utf-8", "replace")


def gravar_json(destino, dados, **kwargs) -> None:
    """Grava `dados` em `destino` de forma atômica (tmp único + replace)."""
    gravar_bytes(destino, codificar_json(dados, **kwargs))


def gravar_bytes(destino, conteudo: bytes) -> None:
    """A parte do disco de `gravar_json`, para quem precisa codificar com uma
    trava na mão e gravar já sem ela."""
    destino = Path(destino)
    destino.parent.mkdir(parents=True, exist_ok=True)
    tmp = destino.with_name(f"{destino.name}.{secrets.token_hex(4)}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(conteudo)
        substituir(tmp, destino)
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise


def ler_texto(caminho) -> str:
    """Lê o arquivo inteiro de uma vez e o fecha na hora, para não segurar o
    destino aberto enquanto o JSON é interpretado."""
    with open(caminho, "rb") as f:
        return f.read().decode("utf-8")


class GravadorPeriodico:
    """Grava o que estiver pendente a cada `intervalo` s numa thread daemon e
    de novo ao sair (`atexit`).

    `registrar()` só grava dentro de um intervalo mínimo, então o último trecho
    antes de um restart se perdia; e o supervisor mata o processo (SIGKILL não
    roda `atexit`), então é a gravação periódica que de fato salva os dados.
    A thread só nasce na primeira vez que `garantir()` é chamado (nunca no
    import), só grava se `pendente()` e nunca corre em paralelo consigo mesma."""

    def __init__(self, nome, pendente, gravar, intervalo: float = 10.0):
        self.nome = nome
        self.pendente = pendente
        self.gravar = gravar
        self.intervalo = intervalo
        self._trava = threading.Lock()       # protege a criação da thread
        self._gravando = threading.Lock()    # uma gravação por vez
        self._parar = threading.Event()
        self._thread = None
        self._atexit = False

    def garantir(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        with self._trava:
            if self._thread is not None and self._thread.is_alive():
                return
            self._parar.clear()
            self._thread = threading.Thread(
                target=self._laco, name=f"grava-{self.nome}", daemon=True)
            self._thread.start()
            if not self._atexit:
                atexit.register(self.descarregar)
                self._atexit = True

    def _laco(self) -> None:
        while not self._parar.wait(self.intervalo):
            self.descarregar()

    def descarregar(self) -> None:
        """Grava agora se houver pendência. Nunca levanta."""
        try:
            if not self.pendente():
                return
        except Exception:
            return
        if not self._gravando.acquire(blocking=False):
            return
        try:
            self.gravar()
        except Exception:
            pass
        finally:
            self._gravando.release()

    def parar(self) -> None:
        self._parar.set()
