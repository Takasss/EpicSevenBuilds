# Estrutura de pastas

> "Em 01/10/2026 a raiz foi reorganizada em pastas; notas antigas citam caminhos da raiz que mudaram (e7/, scripts/, templates/, data/, windows/)."

A pedido do Taka (o GitHub mostrava ~60 arquivos soltos na raiz), em
01/10/2026 tudo foi para pastas. Notas mais antigas citam os nomes sem pasta;
o arquivo mudou de lugar (alguns também mudaram de nome; veja a tabela no
[README das notas](README.md)):

- `e7_*.py` → `e7/` (pacote). Import: `from e7 import e7_api`. Rotina com
  `__main__` roda da raiz com `py -3 -m e7.e7_codex --imagens`.
- `warm_cache`, `translate_codex`, `check_languages`, `check_artifact_icon`,
  `update_builds_media`, `download_animations`, `import_samuh_builds`,
  `benchmark_optimizer` → `scripts/` (rodam `py -3 scripts\x.py`; o
  `e7_taka_builds` importa `scripts.import_samuh_builds`).
- `public_page.html`, `admin_page.html` → `templates/`.
- `aliases.json`, `characters.json`, `overrides.json`, `ficha_reforja.png` e o
  estado local (`visitas.json`, `estatisticas.json`, `guilds_limpas.json`) → `data/`.
- `start.bat`, `supervisor.bat`, `daily_explorer.bat`, `check_*.bat` e os
  `.vbs` das rotinas → `windows/`. `iniciar_oculto.vbs` virou `iniciar.vbs`
  na raiz. As três tarefas agendadas (EpicSevenBuilds, -ArtifactIcon,
  -Explorador) já apontam para os caminhos novos.
- Ficaram na raiz: `admin.py`, `bot.py`, `teste.py`, `iniciar.vbs`, os dois
  `.cmd` do extrator (o ZIP do extrator espera o `.cmd` ao lado de
  `app_desktop\`), README, requirements e `.env*`.

**How to apply:** ao seguir uma nota antiga, procurar o arquivo na pasta
nova. Mover algo de `windows/` ou o `iniciar.vbs` exige atualizar as tarefas
agendadas junto. Ver [reiniciar-painel-supervisor](reiniciar-painel-supervisor.md).
