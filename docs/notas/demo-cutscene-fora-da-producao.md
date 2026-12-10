# Demo de cutscene removida

> "A demo de cutscene da Salomé foi descontinuada e removida do repo (commit 914d475, 03/11/2026); os endereços dela dão 404 para todos."

A demo de cutscene da Salomé (`static/cutscene-demo.*`, gerador `scripts/build_stove_cutscene_demo.py`, `app_desktop/stove_assets.py`) usava recursos do cliente do jogo e nunca foi ao ar. Em 03/11/2026 foi removida no commit 914d475.

`admin.py` (`_recusar_ferramentas_descontinuadas`) agora devolve 404 para `/static/cutscene-demo*` e `/assets/icons/cutscene-demo/` para todo mundo, inclusive no PC. Teste: `test_ultimate_descontinuada_retorna_404` em `tests/test_site.py`.

Não há arquivos da demo no servidor.

**Why:** um arquivo residual copiado sem querer para o servidor não pode voltar a ser servido.
**How to apply:** não recriar a demo nem copiar `cache/assets/cutscene-demo/` para o servidor.
