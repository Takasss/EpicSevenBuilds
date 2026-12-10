"""Build a private staging snapshot, including an online SQLite backup.

Does not stop services or copy account capture recordings. The final cutover
still needs a new sync while writers are stopped; this is a staging snapshot.
"""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
DIRECTORIES = ('e7', 'app_desktop', 'scripts', 'windows', 'static', 'templates',
               'fonts', 'data', 'translations', 'tests')
CACHE_DIRECTORIES = ('assets', 'builds', 'codex', 'explorador', 'gvg', 'jogadores', 'notas', 'partidas')
FILES = ('admin.py', 'bot.py', 'teste.py', 'requirements.txt', '.env', '.flask_secret', 'Extrair Conta E7.cmd')


def include(path):
    return path.is_file() and not path.is_symlink() and not any(
        part == '__pycache__' for part in path.parts) and path.suffix not in ('.pyc', '.tmp', '.lock')


def build(output):
    output = output.resolve()
    if output.is_relative_to(ROOT.resolve()):
        # o pacote leva .env e segredos: dentro do projeto, um `git add` o pegaria
        raise SystemExit("Salve o pacote fora da pasta do projeto.")
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(output)
    files = [ROOT / name for name in FILES if (ROOT / name).is_file()]
    for name in DIRECTORIES:
        files.extend(p for p in (ROOT / name).rglob('*') if include(p))
    for name in CACHE_DIRECTORIES:
        files.extend(p for p in (ROOT / 'cache' / name).rglob('*') if include(p))
    files.extend(p for p in (ROOT / 'cache').glob('*.json')
                 if 'before-' not in p.name and not p.name.startswith(('taka-', 'extractor_diagnostic')))
    manifest = []
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        backup = Path(temp) / 'corpus.db'
        source = ROOT / 'cache' / 'corpus.db'
        if source.exists():
            with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as src:
                with closing(sqlite3.connect(backup)) as dest:
                    src.backup(dest, pages=1024, sleep=.01)
                    if dest.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                        raise ValueError('SQLite backup failed quick_check')
        with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
            for index, file in enumerate(files):
                relative = file.relative_to(ROOT).as_posix()
                content = file.read_bytes()
                archive.writestr(relative, content)
                manifest.append({'path': relative, 'size': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
                if index % 1000 == 0:
                    print(f'Packaged {index}/{len(files)} files', flush=True)
            if backup.exists():
                archive.write(backup, 'cache/corpus.db')
                manifest.append({'path': 'cache/corpus.db', 'size': backup.stat().st_size, 'sqliteBackup': True})
            archive.writestr('migration-manifest.json', json.dumps({'stagingOnly': True, 'files': manifest}, indent=2))
    print(json.dumps({'archive': str(output), 'files': len(manifest), 'bytes': output.stat().st_size}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    build(parser.parse_args().output)
