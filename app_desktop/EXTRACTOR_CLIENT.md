# Extrator EpicSevenBuilds — cliente

Este app captura respostas do Epic Seven via Npcap e envia cópias ao backend
configurado para gerar um JSON. Não inclui decodificador, tabelas, imagens,
credenciais ou arquivos do jogo. Não lê o executável nem o data.pack.
A decodificação acontece no servidor do site. O decodificador do servidor não
faz parte do repositório público.

O pacote Windows contém um `.exe` autônomo: não exige Python nem a pasta do
site. Requisitos: Windows de 64 bits, Npcap instalado e conexão com a internet.

1. Extraia o ZIP para uma pasta em que seu usuário possa gravar arquivos.
2. Abra `EpicSevenBuilds-Extrator.exe`.
3. Nos pacotes individuais de teste, mantenha `acesso.json` ao lado do `.exe`:
   o acesso já vem configurado. Não é necessário digitar chave ou endereço.
   No pacote público, sem esse arquivo, use **Servidor** para importar uma
   configuração privada fornecida pelo administrador.
4. Confira o destino exibido. Clique em **Iniciar captura**, reabra o Epic Seven
   e entre no saguão. O envio é automático durante a captura.
5. Aguarde o JSON e use **Salvar cópia do JSON**.

**Verificar e gerar** solicita outra verificação, respeitando o intervalo de
envio. O login incompleto não encerra a captura. Falhas temporárias de conexão
tentam novamente. **Cancelar** impede novos envios e a publicação do resultado;
um envio já realizado não pode ser desfeito. A captura tem limite de 10 minutos.

O servidor poderá ler dados e identificadores presentes nas respostas de login.
A rota do backend não salva um arquivo de captura; o servidor HTTP pode usar
arquivos temporários no processamento. O JSON devolvido fica em
`%LOCALAPPDATA%/EpicSevenBuilds/Extrator/cache/extractor_runs/`. Use **Abrir pasta**
para encontrá-lo. Proteja `acesso.json` e não repasse seu ZIP individual.
Sem esse arquivo, a configuração fica no mesmo diretório de dados, em
`cache/extractor_client.json`.

A chave serve somente para decodificação e não dá acesso ao painel administrativo
ou ao inventário de outro usuário. Chaves podem expirar ou ser revogadas pelo
administrador. O app recusa redirecionamentos e HTTP externo; HTTP é aceito
somente no endereço local para testes.

**Decodificar no servidor não garante menor risco de banimento.** O uso da
captura continua sujeito às regras do jogo.

## Proteções de leitura e gravação

O cliente só conserva respostas recebidas nas portas TCP 3333/5222, com modo
promíscuo desativado. Não envia pacotes ao jogo, não abre seu processo, não
altera memória, não injeta DLLs e não automatiza ações. O envio ao backend é
uma conexão separada, por HTTPS, com certificado verificado e sem redirects.
O filtro é por portas, não identifica qual processo originou a conexão.

O Npcap é carregado da pasta de sistema real do Windows; dependências não
são procuradas na pasta de onde o extrator foi aberto. O extrator não instala
drivers, não altera firewall/antivírus nem configura inicialização automática.
O Npcap previamente instalado tem seu próprio driver e manutenção.

As gravações são limitadas a JSON. Pastas reconhecidas de Epic Seven, STOVE,
Smilegate e sistema são bloqueadas, incluindo subpastas e caminhos resolvidos
por links/junções. Pastas com `EpicSeven.exe` ou `data.pack`, ou configuradas
pelas variáveis `EPIC7_GAME_EXE`/`EPIC7_EXTRACTOR_GAME_EXE`, também são bloqueadas.
Esse bloqueio é conservador, não um isolamento imposto pelo Windows.
Não instale o extrator dentro da pasta do jogo ou launcher.

“Salvar cópia” valida a exportação e só substitui um JSON de conta compatível;
não sobrescreve executáveis, packs nem configurações JSON de outros aplicativos.
Capturas têm limites de 16 MB, 65.536 pacotes e 4.096 fluxos; a leitura de JSON
é limitada a 48 MB. Esses limites evitam crescimento ilimitado, mas o app
continua consumindo CPU, memória, disco e rede enquanto funciona.

Nenhuma revisão de código ou varredura antivírus pode garantir risco zero.
Se você exige ausência de risco de punição pelo uso de captura, não use o
extrator junto do jogo sem autorização explícita da Smilegate. Você pode
continuar usando a opção de abrir um JSON já existente.

**Abrir JSON pronto** abre uma exportação final já existente. Este cliente não
converte respostas brutas nem oferece uma alternativa de decodificação local.

O pacote de código-fonte, separado do pacote `.exe`, ainda usa
`Extrair Conta E7.cmd` e requer Python 3.10+ com Tkinter. Os dois pacotes saem
de `py -3 app_desktop/build_extractor_client.py`, rodado na raiz do projeto
(com `--exe` para o executável, que precisa de Windows).
