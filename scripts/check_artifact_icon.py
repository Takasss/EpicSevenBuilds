"""
Verifica se a Smilegate já libera o ícone oficial de um artefato recém-
anunciado e, quando libera, baixa e converte — sem esperar o Fribbels
colocar o item no catálogo.

`warm_cache.py` só tenta baixar ícone de artefato que já está no catálogo do
Fribbels (`e7_api.get_artifact_catalog`); um artefato de poucos dias costuma
não estar lá ainda, então a rotina diária nunca chega a tentar essa URL —
mesmo depois que a Smilegate para de devolver 403. Este script cobre esse
intervalo, sem depender do catálogo de ninguém.

Idempotente e barato: se o ícone já está em cache/assets/, sai sem tocar a
rede. Pensado para rodar em tarefa agendada, uma vez por dia — o normal é sair
sem fazer nada por dias até a Smilegate liberar.

Uso:  py -3 scripts/check_artifact_icon.py <código>       (ex: efw42)
"""

import asyncio
import sys

from pathlib import Path

import aiohttp

# roda como arquivo (`py -3 scripts/x.py`): a raiz do projeto entra no path
# para o `from e7 import ...` achar o pacote
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from e7 import e7_api
from e7 import e7_image
import warm_cache

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


async def verificar(codigo: str) -> bool:
    filename = f"artifact_{codigo}_ico.png"
    caminho = e7_image.ASSET_CACHE_DIR / filename
    if caminho.exists():
        print(f"{codigo}: ícone já em cache, nada a fazer.")
        return True

    url = e7_api.ARTIFACT_ICON_TEMPLATE.format(code=codigo)
    async with aiohttp.ClientSession() as session:
        try:
            async with session.head(url, timeout=15, allow_redirects=True) as r:
                status = r.status
        except Exception as e:
            print(f"{codigo}: falha ao checar a Smilegate ({type(e).__name__}), tento de novo depois.")
            return False

        if status != 200:
            print(f"{codigo}: Smilegate ainda não libera o ícone (HTTP {status}), aguardando.")
            return False

        print(f"{codigo}: Smilegate liberou o ícone — baixando...")
        reserva = e7_image.ARTIFACT_ICON_MIRROR.format(code=codigo)
        imagem = await e7_image._cached_image(session, url, filename, reserva=reserva)
        if imagem is None:
            print(f"{codigo}: HEAD veio OK mas o download falhou; tento de novo depois.")
            return False

    warm_cache.gerar_icones_leves()
    print(f"{codigo}: baixado e convertido. Pronto.")
    return True


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Uso: py -3 scripts/check_artifact_icon.py <código>")
    ok = asyncio.run(verificar(sys.argv[1]))
    sys.exit(0 if ok else 1)
