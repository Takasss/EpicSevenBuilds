"""Serve the migrated copy on loopback without starting the bot or scheduler."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
# pythonw has no standard streams; keep startup errors in a private local log.
if sys.stdout is None or sys.stderr is None:
    (ROOT / 'logs').mkdir(exist_ok=True)
    stream = (ROOT / 'logs' / 'migration-preview.log').open('a', encoding='utf-8', buffering=1)
    sys.stdout = sys.stderr = stream
import admin
from waitress import serve

if __name__ == '__main__':
    admin.preparar()
    print('Migration preview: http://127.0.0.1:8711 (no background scheduler)', flush=True)
    serve(admin.app, host='127.0.0.1', port=8711, threads=8)
