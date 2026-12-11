# ⚔️ EpicSevenBuilds — Desktop Companion

Ferramentas locais para o **EpicSevenBuilds**.

## Extrator de conta

O extrator tem duas partes:

- **Cliente** (esta pasta, público): captura as respostas do jogo com o Npcap
  e envia uma cópia ao backend do site. Não lê arquivos do jogo. O que ele
  captura e envia, proteções e limites estão em
  [EXTRACTOR_CLIENT.md](EXTRACTOR_CLIENT.md).
- **Decodificador** (no servidor do site): transforma a captura no JSON da
  conta. O decodificador do extrator não faz parte do repositório público.
  Sem ele, a rota do extrator responde `decoder_unavailable` e o resto do
  site funciona igual.

### O que a captura gera

Com a captura ligada, o jogador reabre o Epic Seven até o saguão e o JSON da
conta é gerado automaticamente, com personagens, equipamentos, artefatos,
exclusivos, imprints, materiais e moedas. A janela também abre exportações
finais já prontas. Os resultados ficam em `cache/extractor_runs/`.

O acesso ao decodificador é por chave individual, guardada num `acesso.json`
privado; o administrador pode revogar cada chave. Nenhuma chave vem no
repositório.

### Companion legado

As seções seguintes descrevem o companion legado (`main.py`). O `build.bat`
desta pasta é dessa interface antiga, não do extrator.

---

## 🚀 Funcionalidades

1. **Sniffer legado, sem validação para o login atual:**
   - Procura JSON/compressão nas portas 80/443; não implementa a decodificação do login analisado.
   - O modo alternativo sem Scapy somente aguarda, sem capturar dados.
   - Não deve ser tratado como extração validada de inventário ou partidas GvG. Para inventário, use o novo extrator acima.

2. **Importação Universal Direta (Fribbels / Zarroc JSON):**
   - Caso prefira ou já tenha exportações do Fribbels E7 Optimizer (`fribbels.json` ou similar), basta clicar em **"📁 Importar Arquivo JSON"** para carregar centenas de itens instantaneamente no site.

3. **Painel Visual Gamer em Tempo Real:**
   - Contador de equipamentos e batalhas sincronizadas.
   - Monitor de status do servidor e do sniffer.
   - Console de log com carimbo de data/hora de cada evento capturado.
   - Botão de atalho direto para abrir a Central de Ferramentas no navegador.
