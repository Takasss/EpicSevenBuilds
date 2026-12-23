"""
Vigia do laço asyncio do painel: quando ele para, diz no log onde parou.

O painel tem um laço só para tudo que é assíncrono. Em dezembro de 2026 o site
travou algumas vezes por 10 a 72 segundos, e o log só mostrava o efeito (o
prazo estourado de uma rota qualquer), nunca o que estava segurando o laço.

De tempos em tempos o vigia pede ao laço uma tarefa que não faz nada. Se ela
não roda em `LIMITE` segundos, as pilhas das threads vão para o log naquela
hora, com a parada ainda acontecendo. Ele também separa os dois casos que por
fora parecem iguais: o laço ocupado, com o resto do processo andando, e o
processo inteiro parado (disco, memória ou máquina), em que o próprio vigia
acorda atrasado.

As pilhas trazem só arquivo, linha e função: nenhum valor, endereço de
visitante ou conteúdo de pedido.
"""

import sys
import threading
import time
from pathlib import Path

LIMITE = 2.0              # segundos sem resposta do laço até avisar
INTERVALO = 1.0           # segundos entre uma pergunta e outra
PAUSA_ENTRE_FOTOS = 60.0  # as pilhas completas saem no máximo uma vez por minuto
QUADROS_DO_LACO = 14
QUADROS_DAS_OUTRAS = 5

# Quem está parado nestes pontos só espera serviço (thread do servidor sem
# pedido, pedido esperando o laço): entra na contagem, não na lista.
_ESPERAS = frozenset({
    ("threading.py", "wait"), ("threading.py", "_wait_for_tstate_lock"), ("threading.py", "join"),
    ("queue.py", "get"), ("selectors.py", "select"), ("selectors.py", "_select"),
    ("thread.py", "_worker"), ("wasyncore.py", "poll"), ("windows_events.py", "_poll"),
})


def _quadros(quadro, quantos: int) -> list:
    """Os `quantos` quadros mais internos, do mais de fora para o mais de dentro."""
    linhas = []
    while quadro is not None and len(linhas) < quantos:
        codigo = quadro.f_code
        linhas.append(f"{Path(codigo.co_filename).name}:{quadro.f_lineno} {codigo.co_name}")
        quadro = quadro.f_back
    return linhas[::-1]


def pilhas(id_do_laco) -> str:
    """Onde está cada thread agora: a do laço primeiro, depois as ocupadas."""
    nomes = {t.ident: t.name for t in threading.enumerate()}
    laco, outras, esperando = "  laço: a thread não existe mais", [], 0
    for ident, quadro in sys._current_frames().items():
        if ident == threading.get_ident():
            continue
        if ident == id_do_laco:
            laco = "  laço: " + " > ".join(_quadros(quadro, QUADROS_DO_LACO))
        elif (Path(quadro.f_code.co_filename).name, quadro.f_code.co_name) in _ESPERAS:
            esperando += 1
        else:
            outras.append(f"  {nomes.get(ident, ident)}: " + " > ".join(_quadros(quadro, QUADROS_DAS_OUTRAS)))
    return "\n".join([laco, *sorted(outras), f"  ({esperando} threads só esperando)"])


def _avisar(texto: str) -> None:
    print(f"⏱️  {time.strftime('%Y-%m-%d %H:%M:%S')} {texto}", flush=True)


def vigiar(laco, id_do_laco, avisar=_avisar, limite: float = LIMITE,
           intervalo: float = INTERVALO, parar=None) -> None:
    """Pergunta ao laço se ele está livre até `parar` ser ligado ou ele fechar."""
    parar = parar or threading.Event()
    proxima_foto = 0.0
    while True:
        antes = time.monotonic()
        if parar.wait(intervalo):
            return
        dormiu_demais = time.monotonic() - antes - intervalo
        if dormiu_demais >= limite:
            avisar(f"o processo inteiro ficou parado por {dormiu_demais:.1f} s (não foi só o laço)")

        livre = threading.Event()
        inicio = time.monotonic()
        try:
            laco.call_soon_threadsafe(livre.set)
        except RuntimeError:        # laço fechado: o processo está saindo
            return
        if livre.wait(limite):
            continue

        parado = time.monotonic() - inicio
        aviso = f"laço sem responder há {parado:.1f} s"
        if parado >= limite * 2:    # o vigia também acordou tarde
            aviso += ", com o processo inteiro parado junto"
        if inicio >= proxima_foto:
            proxima_foto = inicio + PAUSA_ENTRE_FOTOS
            aviso += "\n" + pilhas(id_do_laco)
        avisar(aviso)
        while not livre.wait(1.0):
            if parar.is_set() or laco.is_closed():
                return
        avisar(f"laço voltou depois de {time.monotonic() - inicio:.1f} s")


def iniciar(laco, thread_do_laco) -> threading.Thread:
    vigia = threading.Thread(target=vigiar, args=(laco, thread_do_laco.ident),
                             name="vigia-do-laco", daemon=True)
    vigia.start()
    return vigia
