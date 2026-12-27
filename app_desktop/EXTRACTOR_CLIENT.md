# Extrator EpicSevenBuilds — cliente

Este app captura respostas do Epic Seven via Npcap e envia cópias ao backend
configurado para gerar um JSON. Não inclui decodificador, tabelas, imagens,
credenciais ou arquivos do jogo. Não lê o executável nem o data.pack.
A decodificação acontece no servidor do site. O decodificador do servidor não
faz parte do repositório público.

O cliente roda no Windows de 64 bits como `.exe` autônomo, sem Python nem a
pasta do site, e usa o Npcap já instalado no computador para capturar. A
interface é feita em Python com Tkinter.

O destino e a chave de acesso vêm de uma configuração privada (`acesso.json`);
o cliente não traz chave nem endereço embutidos. Durante a captura, o jogador
reabre o Epic Seven e entra no saguão: o envio ao backend é automático, e o
JSON devolvido pode ser guardado com **Salvar cópia do JSON**. Se as peças do
Repositório do jogo não vierem no login, o app pede para abrir essa tela e segue
capturando; **Verificar e gerar** salva sem elas, e o arquivo diz isso.

**Verificar e gerar** solicita outra verificação, respeitando o intervalo de
envio. O login incompleto não encerra a captura. Falhas temporárias de conexão
tentam novamente. **Cancelar** impede novos envios e a publicação do resultado;
um envio já realizado não pode ser desfeito. A captura tem limite de 10 minutos.

O servidor poderá ler dados e identificadores presentes nas respostas de login.
A rota do backend não salva um arquivo de captura; o servidor HTTP pode usar
arquivos temporários no processamento. O JSON devolvido fica em
`%LOCALAPPDATA%/EpicSevenBuilds/Extrator/cache/extractor_runs/`. O
`acesso.json` guarda a chave em texto puro. Sem esse arquivo, a configuração
fica no mesmo diretório de dados, em `cache/extractor_client.json`.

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
por links/junções. Pastas com `EpicSeven.exe` ou `data.pack`, ou apontadas como
pasta do jogo por variável de ambiente, também são bloqueadas.
Esse bloqueio é conservador, não um isolamento imposto pelo Windows: o
extrator não deve ficar dentro da pasta do jogo ou do launcher.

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
