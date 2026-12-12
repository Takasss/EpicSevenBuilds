"""
Ferramenta da tradução do compêndio para pt-BR.

O texto de habilidade e de artefato só existe em inglês (nenhuma fonte
publica ele traduzido — nem a Smilegate, nem os repositórios do CeciliaBot),
então a tradução é escrita à mão e guardada em `cache/codex/traducoes.json`,
casando texto original -> texto em português.

Este script não traduz nada sozinho: ele separa o que falta e junta o que
voltou pronto, para a tradução sair em lotes sem perder o que já foi feito.

Modos:
  estado     mostra quanto falta traduzir
  glossario  exporta os termos travados
  lote       separa o próximo lote de um balde
  juntar     grava um lote traduzido
  conferir   só valida um lote, sem gravar
  auto       traduz as pendências automaticamente (é o modo da rotina diária)

Baldes, na ordem em que valem a pena:
  skills     descrição das habilidades e da queima de alma
  exclusivo  equipamento exclusivo (texto e efeitos)
  artefatos  o que o artefato faz
  historias  texto de ambientação dos artefatos (o menos importante)
"""

import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

# rodado como arquivo, fora do pacote: a raiz do projeto entra no path
# para o `from e7 import ...` achar o pacote
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from e7 import e7_atomico
from e7 import e7_codex as c

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def baldes() -> dict:
    """Todo texto livre do compêndio, separado por onde aparece na tela."""
    b = {"skills": [], "exclusivo": [], "artefatos": [], "historias": []}
    for h in c.herois().values():
        for s in h.get("skills") or []:
            for t in (s.get("texto"), s.get("alma_texto")):
                if t:
                    b["skills"].append(t)
        ee = h.get("ex_equip")
        if ee:
            if ee.get("texto"):
                b["exclusivo"].append(ee["texto"])
            for e in ee.get("efeitos") or []:
                if e.get("texto"):
                    b["exclusivo"].append(e["texto"])
    for a in c.artefatos().values():
        if a.get("description"):
            b["artefatos"].append(a["description"])
        if a.get("story"):
            b["historias"].append(a["story"])
    return {k: sorted(set(v)) for k, v in b.items()}


def _traducoes() -> dict:
    if c.ARQ_TRADUCOES.exists():
        return json.loads(c.ARQ_TRADUCOES.read_text(encoding="utf-8"))
    return {}


def _gravar_traducoes(feitas: dict) -> None:
    """Grava o dicionário inteiro ou não grava nada.

    O `write_text` direto no arquivo zerava as traduções feitas à mão se o
    processo morresse no meio ou se um texto traduzido trouxesse um surrogate
    solto (o arquivo é truncado antes de o erro de codificação aparecer). Aqui
    o texto é codificado antes, vai para um temporário e só então troca de
    lugar com o arquivo, com nova tentativa se o painel estiver lendo."""
    e7_atomico.gravar_json(c.ARQ_TRADUCOES, feitas, indent=0, sort_keys=True)


def _texto_livre() -> set:
    livres = set()
    for v in baldes().values():
        livres |= set(v)
    return livres


def glossario(caminho: str = "glossary_pt.json"):
    """Só os termos fechados: nome de buff, debuff, efeito e rótulo de
    aprimoramento. É o vocabulário que precisa sair igual em todo lugar, e é o
    que vai junto com cada lote para quem estiver traduzindo."""
    feitas = _traducoes()
    livres = _texto_livre()
    termos = {k: v for k, v in feitas.items() if k not in livres}
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(termos, f, ensure_ascii=False, indent=1, sort_keys=True)
    print(f"{len(termos)} termos gravados em {caminho}")


def conferir(caminho: str, calado: bool = False) -> list:
    """As três coisas que não podem quebrar num lote traduzido, na ordem em que
    doem: variável perdida (some um número da tela), marcador desbalanceado
    (o texto perde a cor de buff/debuff) e chave que não existe no compêndio
    (a tradução simplesmente nunca aparece)."""
    novo = json.loads(open(caminho, encoding="utf-8").read())
    if not isinstance(novo, dict):
        sys.exit("o arquivo precisa ser um objeto {original: tradução}")

    validos = _texto_livre() | _nomes_de_efeito()
    problemas = []
    for k, v in novo.items():
        v = str(v)
        if not v.strip():
            problemas.append(("tradução em branco", k))
            continue
        if k.count("{{variable}}") != v.count("{{variable}}"):
            problemas.append(("nº de {{variable}} diferente", k))
        for marca in ("**", "++", "--"):
            if k.count(marca) != v.count(marca):
                problemas.append((f"nº de {marca} diferente", k))
        if k not in validos:
            problemas.append(("chave não existe no compêndio", k))

    if not calado:
        if problemas:
            print(f"{len(problemas)} problema(s) em {len(novo)} entrada(s):")
            for motivo, k in problemas[:20]:
                print(f"   [{motivo}] {k[:80]}")
        else:
            print(f"{len(novo)} entrada(s): tudo certo")
    return problemas


def _nomes_de_efeito() -> set:
    nomes = set()
    for h in c.herois().values():
        for s in h.get("skills") or []:
            for g in ("buff", "debuff", "efeitos"):
                for b in s.get(g) or []:
                    nomes.add(b.get("nome"))
            for m in s.get("melhorias") or []:
                nomes.add(m.get("nome"))
    for a in c.artefatos().values():
        for g in ("common", "buff", "debuff"):
            for b in a.get(g) or []:
                nomes.add(b.get("name"))
    return {n for n in nomes if n}


def estado():
    feitas = _traducoes()
    total_f = total_t = 0
    print(f"{'balde':<11} {'traduzidos':>11} {'faltam':>8} {'caracteres a fazer':>20}")
    for nome, itens in baldes().items():
        falta = [t for t in itens if t not in feitas]
        chars = sum(map(len, falta))
        total_f += len(itens) - len(falta)
        total_t += len(itens)
        print(f"{nome:<11} {len(itens)-len(falta):>11} {len(falta):>8} {chars:>20,}")
    print(f"{'TOTAL':<11} {total_f:>11} {total_t-total_f:>8}")
    print(f"\nentradas no dicionário: {len(feitas)}")


def lote(balde: str, quantos: int, caminho: str = ""):
    feitas = _traducoes()
    itens = baldes().get(balde)
    if itens is None:
        sys.exit(f"balde desconhecido: {'; '.join(baldes())}")
    falta = [t for t in itens if t not in feitas][:quantos]
    if not falta:
        print(f"balde {balde}: nada a traduzir")
        return
    # Sai como {original: ""} em vez de lista: assim quem traduz preenche o
    # valor sem precisar manter a ordem, e não há como parear errado.
    saida = {t: "" for t in falta}
    if caminho:
        with open(caminho, "w", encoding="utf-8") as f:
            json.dump(saida, f, ensure_ascii=False, indent=1)
        print(f"{len(falta)} texto(s) ({sum(map(len, falta)):,} caracteres) "
              f"em {caminho}")
    else:
        print(json.dumps(saida, ensure_ascii=False, indent=1))


def juntar(caminho: str):
    """Recebe {original: traducao} ou uma lista pareada e grava no dicionário."""
    novo = json.loads(open(caminho, encoding="utf-8").read())
    if not isinstance(novo, dict):
        sys.exit("o arquivo precisa ser um objeto {original: tradução}")
    problemas = conferir(caminho, calado=True)
    if problemas:
        print(f"{len(problemas)} problema(s); nada foi gravado:")
        for motivo, k in problemas[:20]:
            print(f"   [{motivo}] {k[:80]}")
        sys.exit(1)

    feitas = _traducoes()
    antes = len(feitas)
    feitas.update({k: str(v).strip() for k, v in novo.items()})
    _gravar_traducoes(feitas)
    print(f"gravadas {len(feitas) - antes} novas ({len(novo)} no lote); "
          f"dicionário com {len(feitas)}")


def _traduzir_texto_online(texto: str, glossario: dict) -> str:
    """Traduz um texto individual protegendo variáveis {{variable}}, marcadores e aplicando glossário."""
    vars_encontradas = []
    def _troca_var(m):
        idx = len(vars_encontradas)
        token = f"__XVAR{idx}__"
        vars_encontradas.append(token)
        return token
    protegido = re.sub(r'\{\{variable\}\}', _troca_var, texto)

    params = [("client", "dict-chrome-ex"), ("sl", "en"), ("tl", "pt"), ("q", protegido)]
    url = "https://clients5.google.com/translate_a/t?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        res = json.loads(resp.read().decode("utf-8"))
    trad = res[0] if isinstance(res, list) and res else protegido

    for idx, token in enumerate(vars_encontradas):
        padrao = re.compile(r'__\s*XVAR' + str(idx) + r'\s*__', re.IGNORECASE)
        trad = padrao.sub("{{variable}}", trad)

    def _troca_marcador(m):
        pref, miolo, suf = m.group(1), m.group(2), m.group(3)
        miolo_limpo = miolo.strip()
        for en, pt in glossario.items():
            if en.lower() == miolo_limpo.lower():
                return f"{pref}{pt}{suf}"
        return m.group(0)

    trad = re.sub(r'(\+\+|--|\*\*)([^\+\-\*]+)(\+\+|--|\*\*)', _troca_marcador, trad)
    trad = trad.replace("Ataque Único", "Ataque Individual")
    return trad.strip()


def auto(balde: str = "todos", quantos: int = 50, gravar: bool = True):
    """Traduz pendências automaticamente via API, validando regras e marcadores."""
    feitas = _traducoes()
    todos_baldes = baldes()
    if balde == "todos":
        itens = []
        for b in ("artefatos", "skills", "exclusivo", "historias"):
            itens.extend(todos_baldes.get(b, []))
    else:
        itens = todos_baldes.get(balde)
        if itens is None:
            sys.exit(f"balde desconhecido: {'; '.join(todos_baldes)}")

    falta = [t for t in dict.fromkeys(itens) if t not in feitas][:quantos]
    if not falta:
        print(f"balde {balde}: nada pendente a traduzir")
        return

    print(f"Traduzindo automaticamente {len(falta)} texto(s)...")
    gloss_path = Path(__file__).resolve().parent.parent / "translations" / "glossary_pt.json"
    glossario = json.loads(gloss_path.read_text(encoding="utf-8")) if gloss_path.exists() else {}

    novos = {}
    erros = 0
    for i, t in enumerate(falta, 1):
        try:
            trad = _traduzir_texto_online(t, glossario)
            if not trad:
                erros += 1
                continue
            if t.count("{{variable}}") != trad.count("{{variable}}"):
                print(f"   [aviso: var divergente] {t[:60]}")
                erros += 1
                continue
            falhou_marca = False
            for marca in ("**", "++", "--"):
                if t.count(marca) != trad.count(marca):
                    print(f"   [aviso: marca {marca} divergente] {t[:60]}")
                    falhou_marca = True
                    break
            if falhou_marca:
                erros += 1
                continue
            novos[t] = trad
            print(f"   [{i}/{len(falta)}] OK: {t[:50]}...")
        except Exception as e:
            print(f"   [erro ao traduzir: {e}] {t[:60]}")
            erros += 1

    if not novos:
        print("Nenhuma tradução válida pôde ser gerada automaticamente.")
        return

    if gravar:
        antes = len(feitas)
        feitas.update(novos)
        _gravar_traducoes(feitas)
        print(f"\n✅ {len(novos)} traduções gravadas com sucesso no compêndio! (Dicionário com {len(feitas)})")
        if erros:
            print(f"⚠️ {erros} texto(s) precisaram de revisão manual por inconsistência de marcadores.")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    if cmd == "estado":
        estado()
    elif cmd == "glossario":
        glossario(sys.argv[2] if len(sys.argv) > 2 else "glossary_pt.json")
    elif cmd == "lote":
        lote(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 50,
             sys.argv[4] if len(sys.argv) > 4 else "")
    elif cmd == "conferir":
        conferir(sys.argv[2])
    elif cmd == "juntar":
        juntar(sys.argv[2])
    elif cmd == "auto":
        balde = sys.argv[2] if len(sys.argv) > 2 else "todos"
        quantos = int(sys.argv[3]) if len(sys.argv) > 3 else 50
        auto(balde, quantos)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()

