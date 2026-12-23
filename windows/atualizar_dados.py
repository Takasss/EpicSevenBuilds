"""Run maintenance with this installation's Python, preserving failures in logs."""
import argparse
from datetime import datetime
from pathlib import Path
import os
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
STEPS = [
    ('e7.e7_corpus', '--limite=3200'),
    ('e7.e7_explorer',),
    ('e7.e7_gvg_rta',),
    ('e7.e7_codex',),
    ('e7.e7_codex', '--imagens'),
    ('scripts.translate_codex', 'auto'),
    ('scripts.warm_cache',),
    ('scripts.download_animations',),
    ('scripts.update_builds_media', '--artes', '--miniaturas'),
    ('scripts.check_languages',),
    # Por último: um 429 da Stove não atrasa as etapas do site. Uma publicação
    # inteira passa de 32 mil consultas e a Stove publica toda semana: 1.800 em
    # três passadas por dia dão 37.800 (800 davam 16.800, e os times do Abismo
    # nunca terminavam). Com a fila vazia, a passada quase não consulta.
    ('scripts.collect_pve', '--max-requests=1800', '--min-hours=7'),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--listar', action='store_true', help='Show commands without executing them')
    args = parser.parse_args()
    if args.listar:
        for step in STEPS:
            print('python -u -m ' + ' '.join(step))
        return 0
    log = ROOT / 'logs' / 'explorador.log'
    log.parent.mkdir(exist_ok=True)
    failed = []
    ffmpeg = ROOT / 'tools' / 'ffmpeg.exe'
    with log.open('ab', buffering=0) as stream:
        for step in STEPS:
            if step[0] == 'scripts.update_builds_media' and ffmpeg.is_file():
                step = (*step, '--ffmpeg', str(ffmpeg))
            stream.write(f'\n===== {datetime.now().astimezone().isoformat()} {step}\n'.encode())
            try:
                result = subprocess.run([sys.executable, '-u', '-m', *step], cwd=ROOT,
                    stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                    env={**os.environ, 'PYTHONIOENCODING': 'utf-8'}, timeout=4*3600)
                code = result.returncode
            except (OSError, subprocess.TimeoutExpired) as error:
                stream.write(f'Falha: {type(error).__name__}\n'.encode())
                code = 1
            if code:
                failed.append(step[0])
            stream.write(f'===== exit={code}\n'.encode())
        stream.write(f'===== fim; etapas com falha: {failed}\n'.encode())
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
