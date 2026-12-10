# ⚔️ EpicSevenBuilds — Desktop Companion

Ferramentas locais para o **EpicSevenBuilds**.

## Extrator de conta

O extrator tem duas partes:

- **Cliente** (esta pasta, público): captura as respostas do jogo com o Npcap
  e envia uma cópia ao backend do site. Não lê arquivos do jogo. Uso,
  proteções e limites estão em [EXTRACTOR_CLIENT.md](EXTRACTOR_CLIENT.md).
- **Decodificador** (no servidor do site): transforma a captura no JSON da
  conta. O decodificador do extrator não faz parte do repositório público.
  Sem ele, a rota do extrator responde `decoder_unavailable` e o resto do
  site funciona igual.

### Usar pelo código-fonte

Abra **Extrair Conta E7.cmd**, na raiz do projeto. Configure o destino e a sua
chave em **Servidor** antes da primeira captura. Inicie a captura, reabra o
Epic Seven até o saguão e aguarde a geração automática do JSON, com
personagens, equipamentos, artefatos, exclusivos, imprints, materiais e moedas.
A janela também abre exportações finais já prontas. Os resultados ficam em
`cache/extractor_runs/`.

### Pacote para testadores

Na raiz do projeto, no Windows:

```cmd
py -3 app_desktop/build_extractor_client.py --exe
```

O ZIP sai em `cache/extractor_client_package/EpicSevenBuilds-Extrator.zip`.
Sem `--exe`, o script gera só o pacote de código-fonte do cliente. O `.exe`
não exige Python nem os arquivos do site; o testador só precisa do Npcap
instalado. Um `acesso.json` individual ao lado do executável configura o
acesso automaticamente.

### Acesso de cada testador

No servidor, na raiz do projeto:

```cmd
py -3 -m e7.e7_extractor_service provision --server-url https://epicseven.takinhaflix.com --name <nome> --output <pasta>\acesso.json
py -3 -m e7.e7_extractor_service revoke --name <nome>
```

O `acesso.json` gerado tem a chave em texto puro: entregue só à pessoa certa e
não coloque no pacote público.

### Companion legado

As seções seguintes descrevem o companion legado (`main.py`). O `build.bat`
desta pasta compila essa interface antiga, não o extrator.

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

---

## 🛠️ Como Executar ou Compilar

### Opção A: Executar em Modo Desenvolvimento (Python)
```cmd
cd app_desktop
py -3 main.py
```

### Opção B: Gerar o Executável Standalone (`.exe`)
Basta dar dois cliques no arquivo `build.bat` desta pasta, ou rodar:
```cmd
cd app_desktop
build.bat
```
O executável final será gerado na pasta `app_desktop\dist\E7-Companion.exe`.
Qualquer usuário no Windows 10 ou 11 pode rodar esse `.exe` sem precisar de Python instalado!
