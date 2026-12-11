# Estrutura de pastas

> "Em 01/10/2026 a raiz foi reorganizada em pastas; notas antigas citam caminhos da raiz que mudaram (e7/, scripts/, templates/, data/, windows/)."

A pedido do Taka (o GitHub mostrava ~60 arquivos soltos na raiz), em
01/10/2026 tudo foi para pastas. Notas mais antigas citam os nomes sem pasta;
o arquivo mudou de lugar (alguns também mudaram de nome; veja a tabela no
[README das notas](README.md)):

- `e7_*.py` → `e7/` (pacote). Import: `from e7 import e7_api`. Módulo com
  `__main__` (rotina) roda como parte do pacote, a partir da raiz.
- `warm_cache`, `translate_codex`, `check_languages`, `check_artifact_icon`,
  `update_builds_media`, `download_animations`, `import_samuh_builds`,
  `benchmark_optimizer` → `scripts/` (o `e7_taka_builds` importa
  `scripts.import_samuh_builds`).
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

**How to apply:** o arquivo citado por uma nota antiga está na pasta nova.
As tarefas agendadas apontam para arquivos de `windows/` e para o
`iniciar.vbs`: mover um deles quebra a tarefa que o usa. Ver
[reiniciar-painel-supervisor](reiniciar-painel-supervisor.md).
