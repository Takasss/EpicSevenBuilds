# Otimizador: núcleo compilado

> **Histórico.** Este motor saiu do projeto em 23/12/2026, quando a busca passou
> para o navegador: veja [otimizador-no-navegador](otimizador-no-navegador.md).

> "Motor compilado (numba) do otimizador, de 22/10/2026; no Windows depende do Visual C++ Redistributable."

Em 22/10/2026 o Taka pediu um otimizador "extremamente mais rápido" que o da
Fribbels (repo fribbels/Fribbels-Epic-7-Optimizer). Ela força a barra: 6 laços
aninhados na GPU, com o filtro só na folha. Aqui ficou
`e7/e7_optimizer_kernel.py`, chamado por `e7_optimizer_search._com_nucleo`.

Como é o motor:
- busca em profundidade compilada com numba (`nogil`);
- cortes: teto e piso por atributo, somas ponderadas dos mínimos (pega o caso
  de vários mínimos apertados), conjuntos exigidos e o K-ésimo melhor
  compartilhado entre as fatias;
- rodada de aquecimento exata nas 12/24/48 melhores peças de cada slot, que
  vira o piso do top-K;
- roda em fatias de 400 mil nós numa fila única de threads
  (`EPIC7_OTIM_THREADS`, com teto), para várias buscas dividirem a CPU;
- a build atual entra no resultado se passar nos filtros.

Medido no PC (inventário real de 2.860 peças, 12 s): ~200 milhões de builds
por segundo, contra 2 a 4 milhões do motor NumPy. O Jack-O com 4 mínimos
saiu de "nada" para 25 builds. `tests/test_optimizer_kernel.py` compara com a
enumeração completa, com o aquecimento forçado.

**Servidor:** no Windows o numba precisa do Visual C++ Redistributable
(sem `msvcp140.dll` ele não carrega). No servidor o motor é bem mais lento
que no PC de desenvolvimento e assume ~10 s depois que o painel sobe (antes
disso responde o NumPy, `limites_e_blocos`).

**Prioridade baixa (22/10/2026):** para não competir com outros processos,
as threads do otimizador rodam em THREAD_PRIORITY_LOWEST
(`_prioridade_baixa`).
- A chamada ctypes precisa de `argtypes`/`restype` declarados. Sem isso, o
  pseudo-handle vai como int de 32 bits e falha calado: o teste mostrou
  59% de impacto mesmo "com" prioridade baixa.
- Medido com processos normais saturando a CPU: na prioridade normal os
  outros ficavam com 59%; na baixa ficam com 102%, e o otimizador quase para
  até liberar CPU.

**How to apply:** `metodo` igual a `limites_e_blocos` na resposta quer dizer
que quem respondeu foi o motor NumPy: o núcleo ainda não assumiu ou o numba
não carregou. Ver
[otimizador-poda-por-deficit](otimizador-poda-por-deficit.md).
