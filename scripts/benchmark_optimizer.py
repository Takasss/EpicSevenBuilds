"""Benchmark local e somente leitura. Não envia nem salva o inventário."""
import argparse
import importlib.util
import json
import time
import sys
from pathlib import Path

# roda como arquivo (`py -3 scripts/x.py`): a raiz do projeto entra no path
# para o `from e7 import ...` achar o pacote
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from e7 import e7_optimizer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('arquivo', type=Path, help='Export JSON/TXT com a lista items')
    parser.add_argument('--caso', choices=('ran', 'achates'), default='ran')
    parser.add_argument('--motor-anterior', type=Path, help='Opcional: cópia anterior de e7_optimizer.py')
    args = parser.parse_args()
    engine = e7_optimizer
    if args.motor_anterior:
        spec = importlib.util.spec_from_file_location('optimizer_benchmark_anterior', args.motor_anterior)
        engine = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(engine)
    dados = json.loads(args.arquivo.read_text(encoding='utf-8-sig'))
    itens = dados.get('items', dados.get('itens')) if isinstance(dados, dict) else dados
    if not isinstance(itens, list) or not itens:
        parser.error('O arquivo precisa conter uma lista de equipamentos não vazia.')
    heroi, filtros, conjuntos = 'Ran', {'spd': {'min': 280}}, ['set_speed']
    if args.caso == 'achates':
        heroi = 'Achates'
        filtros = {'spd': {'min': 240}, 'hp': {'min': 18000}, 'efr': {'min': 100}}
        conjuntos = ['set_speed', 'set_max_hp']
    inicio = time.perf_counter()
    resultado = engine.otimizar(heroi, itens, filtros=filtros, conjuntos_exigidos=conjuntos,
        incluir_travados=True, apenas_nivel_maximo=True, ordenar_por='spd', max_results=25)
    print(json.dumps({
        'cenario': args.caso,
        'motor': 'anterior' if args.motor_anterior else 'atual',
        'segundos': round(time.perf_counter() - inicio, 4),
        'busca': resultado.get('busca'),
        'erro': resultado.get('erro'),
        'top_velocidades': [b['stats']['spd'] for b in resultado.get('builds', [])[:3]],
    }, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
