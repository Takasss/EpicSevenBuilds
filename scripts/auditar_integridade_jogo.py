"""Read-only hash inventory; reports are written outside the game directory."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app_desktop.extractor_io import write_json


def snapshot(directory):
    root = Path(directory).resolve(strict=True)
    files = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        with path.open("rb") as stream:
            soma = hashlib.sha256()
            for bloco in iter(lambda: stream.read(1 << 20), b""):
                soma.update(bloco)
            digest = soma.hexdigest()
        files[path.relative_to(root).as_posix()] = {"bytes": path.stat().st_size, "sha256": digest}
    return {"root": str(root), "files": files}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game_directory", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("--compare", type=Path)
    args = parser.parse_args()
    if args.report.resolve().is_relative_to(args.game_directory.resolve()):
        raise ValueError("O relatório precisa ficar fora da pasta do jogo.")
    result = snapshot(args.game_directory)
    if args.compare:
        before = json.loads(args.compare.read_text(encoding="utf-8"))
        if result["root"] != before["root"]:
            raise ValueError("As pastas comparadas são diferentes.")
        result["comparison"] = {
            "added": sorted(result["files"].keys() - before["files"].keys()),
            "removed": sorted(before["files"].keys() - result["files"].keys()),
            "changed": sorted(name for name in result["files"].keys() & before["files"].keys()
                              if result["files"][name] != before["files"][name]),
        }
    write_json(args.report, result)
    print(json.dumps({"files": len(result["files"]), "report": str(args.report),
                      "comparison": result.get("comparison")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
