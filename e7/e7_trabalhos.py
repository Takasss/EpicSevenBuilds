"""Trabalho demorado de rota em segundo plano, um por chave.

`/api/notas/<id>` (tradução de post longo) e `/api/jogador/<nome>` (primeira
sincronização com a API oficial) esperavam dentro da requisição por até 4 e
3 minutos. No pico do patch 8.7 (29/10/2026, ~15× o tráfego normal) cada uma
dessas esperas era uma das 16 threads do waitress parada, e bastavam algumas
notas novas sendo abertas ao mesmo tempo para o site inteiro enfileirar.

Aqui a rota só dispara o trabalho no laço assíncrono do painel e espera uns
segundos: se ficou pronto, responde como sempre; se não, a página recebe um
"processando" e pergunta de novo. Pedidos da mesma chave (a mesma nota, o
mesmo jogador com os mesmos filtros) se juntam ao trabalho que já está
rodando em vez de abrir outro.

Nada aqui acumula para sempre: há um teto de trabalhos rodando ao mesmo tempo
(o seguinte recebe `Lotado` na hora), cada trabalho tem prazo, e o resultado
de quem terminou só fica guardado o bastante para a página que estava
esperando vir buscá-lo.
"""
import asyncio
import concurrent.futures
import contextvars
import threading
import time


class Lotado(Exception):
    """Já há trabalhos demais rodando; tente de novo em instantes."""


class _Item:
    __slots__ = ("futuro", "fim", "reter_ok", "alguem_volta")

    def __init__(self, futuro, reter_ok):
        self.futuro = futuro
        self.fim = None          # time.monotonic() de quando terminou
        self.reter_ok = reter_ok
        # Algum pedido saiu com "processando" e vai voltar para buscar o
        # resultado. Só nesse caso ele fica guardado depois de pronto; se
        # todo mundo que esperava recebeu a resposta, guardar só serviria
        # para entregar a próxima visita um resultado que já envelheceu.
        self.alguem_volta = False


class Trabalhos:
    """Um conjunto de trabalhos de um tipo só (notas, jogador).

    `limite`: quantos podem rodar ao mesmo tempo. `prazo`: segundos até o
    trabalho ser cancelado — sem isso uma API de fora que nunca responde
    deixava a tarefa viva no laço para sempre. `reter_ok`/`reter_erro`:
    quanto tempo o resultado fica guardado depois de pronto. O sucesso fica
    mais (a página pergunta de 3 em 3 s e precisa achá-lo); o erro fica pouco,
    para quem clicar em "tentar de novo" logo depois disparar outra tentativa
    em vez de receber a mesma falha guardada.

    `max_esperando`: quantos pedidos podem ficar parados esperando ao mesmo
    tempo, somando todas as chaves. Cada um é uma thread do servidor presa;
    sem teto, bastava repetir o pedido de um trabalho lento para ocupar todas.
    Quem chega com as vagas tomadas espera só `ESPERA_SEM_VAGA` (o bastante
    para o resultado que já estava pronto) e sai com "processando"."""

    ESPERA_SEM_VAGA = 0.05

    def __init__(self, loop, *, limite=8, prazo=600.0, reter_ok=30.0,
                 reter_erro=10.0, teto=256, max_esperando=4):
        self.loop = loop
        self.limite = limite
        self.prazo = prazo
        self.reter_ok = reter_ok
        self.reter_erro = reter_erro
        self.teto = teto
        self.max_esperando = max_esperando
        self._esperando = 0
        # RLock: se o trabalho termina antes do add_done_callback (resposta
        # que já estava em cache), o callback roda na hora, nesta thread, que
        # ainda segura a trava.
        self._trava = threading.RLock()
        self._itens = {}

    async def _com_prazo(self, coro):
        return await asyncio.wait_for(coro, self.prazo)

    def _vencido(self, item, agora):
        if item.fim is None:
            return False
        falhou = item.futuro.cancelled() or item.futuro.exception() is not None
        return agora - item.fim > (self.reter_erro if falhou else item.reter_ok)

    def _podar(self, agora):
        for chave in [c for c, i in self._itens.items() if self._vencido(i, agora)]:
            del self._itens[chave]
        # Teto de chaves terminadas: chave é coisa que vem da URL (nome de
        # jogador, filtros), então em tese um laço externo cria quantas quiser.
        if len(self._itens) > self.teto:
            prontos = sorted((i.fim, c) for c, i in self._itens.items() if i.fim is not None)
            for _, chave in prontos[:len(self._itens) - self.teto]:
                del self._itens[chave]

    def rodando(self) -> int:
        with self._trava:
            return sum(1 for i in self._itens.values() if i.fim is None)

    def pedir(self, chave, fabrica, espera: float, reter_ok=None):
        """Junta-se ao trabalho de `chave` (ou abre um com `fabrica()`, que
        devolve a corrotina) e espera até `espera` segundos.

        Devolve `(True, valor)` se terminou; se o trabalho falhou, levanta a
        mesma exceção que ele levantou, para a rota responder o mesmo erro de
        sempre. Devolve `(False, None)` se ainda está rodando. Levanta `Lotado`
        se seria preciso abrir um trabalho novo e não há vaga."""
        with self._trava:
            agora = time.monotonic()
            self._podar(agora)
            item = self._itens.get(chave)
            if item is None:
                if sum(1 for i in self._itens.values() if i.fim is None) >= self.limite:
                    raise Lotado()
                # Contexto vazio: o run_coroutine_threadsafe copia o contexto
                # de quem chama, e a tarefa levaria junto o `request` do Flask
                # — que deixa de valer quando a resposta 202 sai. Assim o
                # trabalho não tem como depender dele por engano.
                futuro = contextvars.Context().run(
                    asyncio.run_coroutine_threadsafe, self._com_prazo(fabrica()), self.loop)
                item = _Item(futuro, self.reter_ok if reter_ok is None else reter_ok)
                self._itens[chave] = item

                def _terminou(_f, item=item, chave=chave):
                    with self._trava:
                        item.fim = time.monotonic()
                        if not item.alguem_volta and self._itens.get(chave) is item:
                            del self._itens[chave]
                futuro.add_done_callback(_terminou)

            com_vaga = self._esperando < self.max_esperando
            if com_vaga:
                self._esperando += 1
            else:
                espera = min(espera, self.ESPERA_SEM_VAGA)

        try:
            concurrent.futures.wait([item.futuro], timeout=max(0.0, espera))
        finally:
            if com_vaga:
                with self._trava:
                    self._esperando -= 1
        with self._trava:
            # conferido sob a trava: ou o trabalho já terminou e o resultado
            # sai agora, ou a marca entra antes de o `_terminou` decidir se
            # guarda o resultado
            if not item.futuro.done():
                item.alguem_volta = True
                return False, None
        return True, item.futuro.result()
